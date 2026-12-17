import { useEffect, useState } from "react";
import { getDashboard, isNative, type Dashboard } from "./lib/api";
import { isTab, type Screen, type Tab, type Theme } from "./lib/navigation";
import { BottomNav, Header, PlusSheet } from "./components/shell";
import { Beranda, Kas, Pengaturan, PlaceholderScreen, SettingPlaceholder, TemaDetail } from "./features/screens";

/** App orchestration only: screen/theme state + shell composition.
 *  Screens live in features/, primitives in components/, data via lib/api
 *  adapter (dependency inversion: UI never calls Tauri invoke directly). */
export default function App() {
  const [screen, setScreen] = useState<Screen>("beranda");
  const [plusOpen, setPlusOpen] = useState(false);
  const [settingDetail, setSettingDetail] = useState("");
  const [toast, setToast] = useState("");
  const [theme, setTheme] = useState<Theme>(
    () => (localStorage.getItem("usahaku-theme") as Theme) || "sistem");
  const [dash, setDash] = useState<Dashboard | null>(null);

  useEffect(() => { document.documentElement.classList.toggle("native", isNative); }, []);
  useEffect(() => {
    localStorage.setItem("usahaku-theme", theme);
    const dark = theme === "gelap" ||
      (theme === "sistem" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  }, [theme]);
  useEffect(() => { getDashboard().then(setDash).catch(() => setDash(null)); }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const tab: Tab = isTab(screen) ? screen : "beranda";
  const go = (s: Screen) => { setScreen(s); setPlusOpen(false); };

  return (
    <div className="mx-auto flex h-full max-w-md flex-col">
      <Header
        subtitle={isNative ? "Warung Bu Sari (contoh)" : "Pratinjau browser — data native belum terhubung"}
        onBell={() => setToast("Notifikasi dibangun di sprint berikutnya")} />
      <main className="flex-1 space-y-3 overflow-y-auto px-3.5 pt-3 pb-28">
        {screen === "beranda" && <Beranda dash={dash} onPlus={() => setPlusOpen(true)} />}
        {screen === "kas" && <Kas />}
        {screen === "pengaturan" && (
          <Pengaturan onOpen={(label) => { setSettingDetail(label); go("pengaturan-detail"); }} />
        )}
        {screen === "pengaturan-detail" && (
          settingDetail === "Tema"
            ? <TemaDetail theme={theme} onTheme={setTheme} />
            : <SettingPlaceholder label={settingDetail} />
        )}
        {(["stok", "kasir", "foto-struk", "belanja-manual", "produksi"] as Screen[]).includes(screen) && (
          <PlaceholderScreen screen={screen} />
        )}
      </main>
      {toast && (
        <div role="status" className="fixed inset-x-0 bottom-24 z-30 mx-auto w-fit max-w-[90%] rounded-full bg-zinc-900 px-4 py-2 text-[13px] font-medium text-white shadow-lg dark:bg-zinc-100 dark:text-zinc-900">
          {toast}
        </div>
      )}
      {plusOpen && <PlusSheet onGo={go} onClose={() => setPlusOpen(false)} />}
      <BottomNav tab={tab} onGo={go} onPlus={() => setPlusOpen(true)} />
    </div>
  );
}
