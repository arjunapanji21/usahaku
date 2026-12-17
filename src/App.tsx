import { useCallback, useEffect, useRef, useState } from "react";
import { api, errMsg, isNative, type Profile } from "./lib/api";
import { isTab, type Screen, type Tab, type Theme } from "./lib/navigation";
import { BottomNav, Header, PlusSheet } from "./components/shell";
import { ErrorBox } from "./components/ui";
import { Onboarding, Splash } from "./features/onboarding";
import { Beranda } from "./features/beranda";
import { Stok, type ShoppingPrefill } from "./features/stok";
import { Belanja } from "./features/belanja";
import { Kas, PlaceholderScreen } from "./features/lainnya";
import { Pengaturan, PengaturanToko, SettingPlaceholder, TemaDetail } from "./features/pengaturan";

/** App orchestration only: boot/profile gate, screen/theme state, shell
 *  composition. Screens live in features/, primitives in components/,
 *  data via the lib/api adapter (UI never talks to Tauri directly).
 *  `dataVersion` bumps after every mutation so Beranda/Stok refresh. */
export default function App() {
  const [screen, setScreen] = useState<Screen>("beranda");
  const [plusOpen, setPlusOpen] = useState(false);
  const [settingDetail, setSettingDetail] = useState("");
  const [toast, setToast] = useState("");
  const [theme, setTheme] = useState<Theme>(
    () => (localStorage.getItem("usahaku-theme") as Theme) || "sistem");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState("");
  const [dataVersion, setDataVersion] = useState(0);
  const [belanjaTab, setBelanjaTab] = useState<"catat" | "riwayat">("catat");
  const [prefill, setPrefill] = useState<{ lines: ShoppingPrefill[]; nonce: number } | null>(null);
  const bootStart = useRef(Date.now());

  const showToast = useCallback((m: string) => setToast(m), []);
  const bump = useCallback(() => setDataVersion((v) => v + 1), []);
  const go = useCallback((s: Screen) => { setScreen(s); setPlusOpen(false); }, []);

  useEffect(() => { document.documentElement.classList.toggle("native", isNative); }, []);

  // Theme: localStorage for instant paint, native settings as the durable
  // copy, meta theme-color follows the effective theme for the status bar.
  useEffect(() => {
    localStorage.setItem("usahaku-theme", theme);
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "gelap" || (theme === "sistem" && mq.matches);
      document.documentElement.classList.toggle("dark", dark);
      document.querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", dark ? "#09090b" : "#ffffff");
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);

  const changeTheme = useCallback((t: Theme) => {
    setTheme(t);
    api.settings.set("theme", t).catch(() => { /* localStorage already saved */ });
  }, []);

  const boot = useCallback(() => {
    setBootError("");
    Promise.all([
      api.profile.get(),
      api.settings.get("theme").catch(() => null),
    ]).then(([p, savedTheme]) => {
      if (savedTheme === "sistem" || savedTheme === "terang" || savedTheme === "gelap") {
        setTheme(savedTheme);
      }
      // Brief splash so the brand registers; never blocks longer than load.
      const wait = Math.max(0, 650 - (Date.now() - bootStart.current));
      setTimeout(() => { setProfile(p); setBooted(true); }, wait);
    }).catch((e) => {
      setBootError(errMsg(e));
      setBooted(true);
    });
  }, []);
  useEffect(boot, [boot]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  if (!booted) return <Splash />;
  if (bootError) {
    return (
      <div className="pt-safe mx-auto flex h-full max-w-md flex-col justify-center px-4">
        <ErrorBox message={`Data usaha tidak terbaca: ${bootError}`}
          onRetry={() => { setBooted(false); bootStart.current = Date.now(); boot(); }} />
      </div>
    );
  }
  if (!profile?.exists) {
    return (
      <>
        <Onboarding onToast={showToast}
          onDone={(p) => { setProfile(p); setScreen("beranda"); bump(); }} />
        {toast && <Toast text={toast} />}
      </>
    );
  }

  const tab: Tab = isTab(screen) ? screen
    : screen === "pengaturan-detail" ? "pengaturan" : "beranda";
  const subtitle = isNative ? profile.store_name : `${profile.store_name} · pratinjau browser`;

  return (
    <div className="mx-auto flex h-full max-w-md flex-col">
      <Header subtitle={subtitle}
        onBell={() => showToast("Notifikasi dibangun di sprint berikutnya")} />
      <main className="flex-1 space-y-3 overflow-y-auto px-3.5 pt-3 pb-28">
        {screen === "beranda" && (
          <Beranda dataVersion={dataVersion} onChanged={bump} onToast={showToast}
            onGoStok={() => go("stok")}
            onGoBelanja={() => { setBelanjaTab("catat"); go("belanja-manual"); }} />
        )}
        {screen === "stok" && (
          <Stok dataVersion={dataVersion} onChanged={bump} onToast={showToast}
            onMakePurchase={(lines) => {
              setPrefill({ lines, nonce: Date.now() });
              setBelanjaTab("catat");
              go("belanja-manual");
            }}
            onGoRiwayat={() => { setBelanjaTab("riwayat"); go("belanja-manual"); }} />
        )}
        {screen === "belanja-manual" && (
          <Belanja dataVersion={dataVersion} prefill={prefill} initialTab={belanjaTab}
            onChanged={bump} onToast={showToast} onBack={() => go("beranda")} />
        )}
        {screen === "kas" && <Kas onToast={showToast} />}
        {screen === "pengaturan" && (
          <Pengaturan onOpen={(label) => { setSettingDetail(label); go("pengaturan-detail"); }} />
        )}
        {screen === "pengaturan-detail" && (
          settingDetail === "Pengaturan Toko" ? (
            <PengaturanToko profile={profile} onBack={() => go("pengaturan")}
              onProfile={setProfile} onToast={showToast}
              onReset={() => {
                setProfile(null);
                setScreen("beranda");
                bump();
              }} />
          ) : settingDetail === "Tema" ? (
            <TemaDetail theme={theme} onTheme={changeTheme} onBack={() => go("pengaturan")} />
          ) : (
            <SettingPlaceholder label={settingDetail} onBack={() => go("pengaturan")} />
          )
        )}
        {(["kasir", "foto-struk", "produksi"] as Screen[]).includes(screen) && (
          <PlaceholderScreen screen={screen} onBack={() => go("beranda")} />
        )}
      </main>
      {toast && <Toast text={toast} />}
      {plusOpen && (
        <PlusSheet onClose={() => setPlusOpen(false)}
          onGo={(s) => { if (s === "belanja-manual") setBelanjaTab("catat"); go(s); }} />
      )}
      <BottomNav tab={tab} onGo={go} onPlus={() => setPlusOpen(true)} />
    </div>
  );
}

function Toast({ text }: { text: string }) {
  return (
    <div role="status" className="fixed inset-x-0 bottom-24 z-50 mx-auto w-fit max-w-[90%] rounded-full bg-zinc-900 px-4 py-2.5 text-center text-[13px] font-medium text-white shadow-lg dark:bg-zinc-100 dark:text-zinc-900">
      {text}
    </div>
  );
}
