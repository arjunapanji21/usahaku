import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { api, errMsg, isNative, type Profile } from "./lib/api";
import { apiS8, type AuthStatus } from "./lib/api-s8";
import {
  BuatPinFlow, DATA_RESTORED_EVENT, LOCK_APP_EVENT, LockScreen, useAutoLock,
  requestLockApp,
} from "./features/kunci";
import { isTab, type Screen, type Tab, type Theme } from "./lib/navigation";
import { BottomNav, Header, PlusSheet } from "./components/shell";
import { ErrorBox, Loading } from "./components/ui";
import { ErrorBoundary } from "./components/error-boundary";
import { GLOBAL_ERROR_EVENT } from "./lib/global-errors";
import {
  checkDeviceClock, clockWarningDismissed, dismissClockWarning,
  type ClockWarning,
} from "./lib/clock-check";
import { Onboarding, Splash } from "./features/onboarding";
import { Beranda } from "./features/beranda";
import { Stok, type ShoppingPrefill } from "./features/stok";
import { Pengaturan, PengaturanToko, SettingPlaceholder, TemaDetail } from "./features/pengaturan";
import { loadNotifications, type NotifTarget } from "./features/gelombang2";

/* S12 code-split: layar berat/jarang dimuat saat dibuka, bukan di chunk awal.
 * Beranda/Stok/Pengaturan (tab harian) + onboarding/kunci (jalur boot) tetap
 * eager. Library OCR/barcode/QRIS di dalam layar-layar ini tetap dynamic
 * import, jadi chunk-nya terpisah lagi dari chunk layarnya. */
const Belanja = lazy(() => import("./features/belanja").then((m) => ({ default: m.Belanja })));
const Produksi = lazy(() => import("./features/produksi").then((m) => ({ default: m.Produksi })));
const Kasir = lazy(() => import("./features/kasir").then((m) => ({ default: m.Kasir })));
const Kas = lazy(() => import("./features/kas").then((m) => ({ default: m.Kas })));
const FotoStruk = lazy(() => import("./features/foto-struk").then((m) => ({ default: m.FotoStruk })));
const NotifikasiScreen = lazy(() => import("./features/notifikasi").then((m) => ({ default: m.NotifikasiScreen })));
const DaftarBelanjaScreen = lazy(() => import("./features/daftar-belanja").then((m) => ({ default: m.DaftarBelanjaScreen })));
const SaranHargaScreen = lazy(() => import("./features/saran-harga").then((m) => ({ default: m.SaranHargaScreen })));
const ImportCsvScreen = lazy(() => import("./features/import-csv").then((m) => ({ default: m.ImportCsvScreen })));
const Laporan = lazy(() => import("./features/laporan").then((m) => ({ default: m.Laporan })));
const QrisSettingsScreen = lazy(() => import("./features/qris").then((m) => ({ default: m.QrisSettingsScreen })));
const PrinterScreen = lazy(() => import("./features/printer").then((m) => ({ default: m.PrinterScreen })));
const KeamananScreen = lazy(() => import("./features/keamanan").then((m) => ({ default: m.KeamananScreen })));
const BackupScreen = lazy(() => import("./features/backup").then((m) => ({ default: m.BackupScreen })));
const PenyimpananScreen = lazy(() => import("./features/penyimpanan").then((m) => ({ default: m.PenyimpananScreen })));
const BantuanDiagnostikScreen = lazy(() => import("./features/penyimpanan").then((m) => ({ default: m.BantuanDiagnostikScreen })));

/** Badge lonceng: di App (bukan fitur notifikasi) agar layar notifikasi
 *  bisa lazy tanpa menarik chunk-nya ke muatan awal. */
function useUnreadCount(dataVersion: number, refreshKey: number): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let live = true;
    loadNotifications()
      .then((list) => { if (live) setCount(list.filter((n) => !n.read).length); })
      .catch(() => { /* badge diam saja bila gagal */ });
    return () => { live = false; };
  }, [dataVersion, refreshKey]);
  return count;
}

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
  // S8 lock gate: pinSetup = profil ada, PIN belum dibuat (pertama kali);
  // locked = PIN ada dan aplikasi belum dibuka sesi ini.
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [locked, setLocked] = useState(false);
  const [pinSetup, setPinSetup] = useState(false);
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState("");
  const [dataVersion, setDataVersion] = useState(0);
  const [belanjaTab, setBelanjaTab] = useState<"catat" | "riwayat">("catat");
  const [prefill, setPrefill] = useState<{ lines: ShoppingPrefill[]; nonce: number } | null>(null);
  // S11 overlay screens (navigation.ts di luar kepemilikan batch ini):
  // notifikasi/daftar belanja/saran harga/import CSV di atas layar tab.
  const [overlay, setOverlay] = useState<
    "notifikasi" | "daftar-belanja" | "saran-harga" | "import-csv" | null>(null);
  const [notifRefresh, setNotifRefresh] = useState(0);
  const [clockWarning, setClockWarning] = useState<ClockWarning | null>(null);
  const bootStart = useRef(Date.now());

  const showToast = useCallback((m: string) => setToast(m), []);
  const bump = useCallback(() => setDataVersion((v) => v + 1), []);
  const go = useCallback((s: Screen) => {
    setScreen(s); setPlusOpen(false); setOverlay(null);
  }, []);
  const unreadCount = useUnreadCount(dataVersion, notifRefresh);
  const goNotifTarget = useCallback((target: NotifTarget) => {
    setOverlay(null);
    if (target === "daftar-belanja") setOverlay("daftar-belanja");
    else if (target === "saran-harga") setOverlay("saran-harga");
    else if (target === "backup") {
      setSettingDetail("Backup & Pindah Data");
      go("pengaturan-detail");
    } else go(target);
  }, [go]);

  useEffect(() => { document.documentElement.classList.toggle("native", isNative); }, []);

  // Error global (window/unhandledrejection) -> toast jujur; log diagnostik
  // dicatat di lib/global-errors.
  useEffect(() => {
    const onGlobalError = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail) showToast(detail);
    };
    window.addEventListener(GLOBAL_ERROR_EVENT, onGlobalError);
    return () => window.removeEventListener(GLOBAL_ERROR_EVENT, onGlobalError);
  }, [showToast]);

  // Peringatan jam perangkat tidak wajar, sekali per tanda masalah (S12).
  useEffect(() => {
    if (!booted || !profile?.exists || locked || pinSetup) return;
    let live = true;
    api.dashboard.get()
      .then((d) => {
        if (!live) return;
        const warning = checkDeviceClock(new Date(), d.recent[0]?.created_at ?? null);
        if (warning && !clockWarningDismissed(warning.signature)) {
          setClockWarning(warning);
        }
      })
      .catch(() => {
        if (!live) return;
        const warning = checkDeviceClock(new Date(), null);
        if (warning && !clockWarningDismissed(warning.signature)) {
          setClockWarning(warning);
        }
      });
    return () => { live = false; };
  }, [booted, profile, locked, pinSetup]);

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

  const refreshAuth = useCallback(() => {
    apiS8.auth.status().then(setAuth).catch(() => { /* gate keeps last known */ });
  }, []);

  const boot = useCallback(() => {
    setBootError("");
    Promise.all([
      api.profile.get(),
      api.settings.get("theme").catch(() => null),
      apiS8.auth.status().catch(() => null),
    ]).then(([p, savedTheme, authStatus]) => {
      if (savedTheme === "sistem" || savedTheme === "terang" || savedTheme === "gelap") {
        setTheme(savedTheme);
      }
      // Brief splash so the brand registers; never blocks longer than load.
      const wait = Math.max(0, 650 - (Date.now() - bootStart.current));
      setTimeout(() => {
        setProfile(p);
        setAuth(authStatus);
        if (p.exists && !authStatus) {
          // Fail closed: never show business data when the lock state
          // cannot be read.
          setBootError("Pengaturan keamanan tidak terbaca, aplikasi tidak dibuka demi keamanan data.");
        } else if (p.exists && authStatus) {
          setLocked(authStatus.pin_set);
          setPinSetup(!authStatus.pin_set);
        }
        setBooted(true);
      }, wait);
    }).catch((e) => {
      setBootError(errMsg(e));
      setBooted(true);
    });
  }, []);
  useEffect(boot, [boot]);

  // Kunci Aplikasi (Pengaturan, via requestLockApp) + restore selesai
  // (muat ulang profil/auth, lalu kunci lagi dengan PIN dari backup).
  useEffect(() => {
    const onLock = () => { if (profile?.exists && auth?.pin_set) setLocked(true); };
    const onRestored = () => {
      Promise.all([api.profile.get(), apiS8.auth.status().catch(() => null)])
        .then(([p, authStatus]) => {
          setProfile(p);
          setAuth(authStatus);
          setScreen("beranda");
          setLocked(!!p.exists && !!authStatus?.pin_set);
          setPinSetup(!!p.exists && !!authStatus && !authStatus.pin_set);
          bump();
        })
        .catch((e) => setBootError(errMsg(e)));
    };
    window.addEventListener(LOCK_APP_EVENT, onLock);
    window.addEventListener(DATA_RESTORED_EVENT, onRestored);
    return () => {
      window.removeEventListener(LOCK_APP_EVENT, onLock);
      window.removeEventListener(DATA_RESTORED_EVENT, onRestored);
    };
  }, [profile, auth, bump]);

  // Auto-lock from Keamanan setting; refresh auth on screen change so a
  // changed auto-lock/fingerprint setting applies without restart.
  useAutoLock(auth?.auto_lock_minutes ?? 0,
    !!profile?.exists && !locked && !pinSetup, () => setLocked(true));
  useEffect(() => { if (booted && profile?.exists) refreshAuth(); },
    [screen, booted, profile, refreshAuth]);

  const handleOnboardingDone = useCallback((p: Profile, restored = false) => {
    setProfile(p);
    setScreen("beranda");
    bump();
    apiS8.auth.status().then((authStatus) => {
      setAuth(authStatus);
      // Restored backup carries its own PIN -> lock. Fresh profile ->
      // PIN setup step before Beranda.
      setLocked(authStatus.pin_set);
      setPinSetup(!authStatus.pin_set);
      if (restored && !authStatus.pin_set) setPinSetup(true);
    }).catch((e) => setBootError(errMsg(e)));
  }, [bump]);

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
        <Onboarding onToast={showToast} onDone={handleOnboardingDone} />
        {toast && <Toast text={toast} />}
      </>
    );
  }
  if (pinSetup) {
    return (
      <div className="pt-safe pb-safe mx-auto flex h-full max-w-md flex-col overflow-y-auto">
        {!isNative && (
          <p className="px-4 pt-3 text-center text-[12px] font-medium text-amber-700 dark:text-amber-400">
            Pratinjau browser — PIN contoh tersimpan di browser ini
          </p>
        )}
        <div className="flex min-h-0 flex-1 flex-col pt-6">
          <BuatPinFlow showHelpToggle
            submitPin={(pin, confirm) => apiS8.auth.setPin(pin, confirm)}
            onDone={() => {
              setPinSetup(false);
              setLocked(false);
              setScreen("beranda");
              refreshAuth();
              bump();
              showToast("PIN aktif — aplikasi terkunci dengan PIN ini");
            }} />
        </div>
        {toast && <Toast text={toast} />}
      </div>
    );
  }
  if (locked && auth) {
    return (
      <>
        <LockScreen storeName={profile.store_name} ownerName={profile.owner_name}
          status={auth} onToast={showToast}
          onUnlocked={() => { setLocked(false); refreshAuth(); bump(); }} />
        {toast && <Toast text={toast} />}
      </>
    );
  }

  const tab: Tab = isTab(screen) ? screen
    : screen === "pengaturan-detail" ? "pengaturan" : "beranda";
  const subtitle = isNative ? profile.store_name : `${profile.store_name} · pratinjau browser`;

  return (
    <div className="mx-auto flex h-full max-w-md flex-col">
      <Header subtitle={subtitle} unreadCount={unreadCount}
        onBell={() => setOverlay("notifikasi")} />
      {clockWarning && (
        <div role="alert" className="mx-3 mt-2.5 flex items-start gap-2 rounded-[14px] border border-amber-500/30 bg-amber-500/10 px-3 py-2">
          <p className="min-w-0 flex-1 text-[13px] leading-[18px] text-amber-800 dark:text-amber-300">
            {clockWarning.message}
          </p>
          <button onClick={() => {
              dismissClockWarning(clockWarning.signature);
              setClockWarning(null);
            }}
            className="min-h-11 shrink-0 rounded-lg px-2 text-[13px] font-bold text-amber-800 underline underline-offset-2 dark:text-amber-300">
            Mengerti
          </button>
        </div>
      )}
      <main className="flex-1 space-y-2.5 overflow-y-auto px-3 pt-2.5 pb-24">
        <ErrorBoundary resetKey={`${screen}|${overlay ?? ""}|${settingDetail}`}>
        <Suspense fallback={<Loading label="Memuat layar…" />}>
        {overlay === "notifikasi" && (
          <NotifikasiScreen dataVersion={dataVersion}
            onBack={() => { setOverlay(null); setNotifRefresh((n) => n + 1); }}
            onGo={(t) => { setNotifRefresh((n) => n + 1); goNotifTarget(t); }} />
        )}
        {overlay === "daftar-belanja" && (
          <DaftarBelanjaScreen dataVersion={dataVersion} onToast={showToast}
            onBack={() => setOverlay(null)}
            onMakePurchase={(lines) => {
              setPrefill({ lines, nonce: Date.now() });
              setBelanjaTab("catat");
              go("belanja-manual");
            }} />
        )}
        {overlay === "saran-harga" && (
          <SaranHargaScreen dataVersion={dataVersion} onChanged={bump}
            onToast={showToast} onBack={() => setOverlay(null)} />
        )}
        {overlay === "import-csv" && (
          <ImportCsvScreen onBack={() => setOverlay(null)}
            onChanged={bump} onToast={showToast} />
        )}
        {!overlay && screen === "beranda" && (
          <Beranda dataVersion={dataVersion} onChanged={bump} onToast={showToast}
            onGoStok={() => go("stok")}
            onGoBelanja={() => { setBelanjaTab("catat"); go("belanja-manual"); }}
            onGoDaftarBelanja={() => setOverlay("daftar-belanja")}
            onGoSaran={() => setOverlay("saran-harga")} />
        )}
        {!overlay && screen === "stok" && (
          <Stok dataVersion={dataVersion} onChanged={bump} onToast={showToast}
            onMakePurchase={(lines) => {
              setPrefill({ lines, nonce: Date.now() });
              setBelanjaTab("catat");
              go("belanja-manual");
            }}
            onGoRiwayat={() => { setBelanjaTab("riwayat"); go("belanja-manual"); }}
            onGoDaftarBelanja={() => setOverlay("daftar-belanja")}
            onGoImport={() => setOverlay("import-csv")}
            onGoSaran={() => setOverlay("saran-harga")} />
        )}
        {!overlay && screen === "belanja-manual" && (
          <Belanja dataVersion={dataVersion} prefill={prefill} initialTab={belanjaTab}
            onChanged={bump} onToast={showToast} onBack={() => go("beranda")} />
        )}
        {!overlay && screen === "kasir" && (
          <Kasir dataVersion={dataVersion} storeName={profile.store_name}
            onChanged={bump} onToast={showToast} onBack={() => go("beranda")}
            onSetupQris={() => { setSettingDetail("Pembayaran QRIS"); go("pengaturan-detail"); }} />
        )}
        {!overlay && screen === "produksi" && (
          <Produksi dataVersion={dataVersion} onChanged={bump} onToast={showToast}
            onBack={() => go("beranda")} onGoKas={() => go("kas")} />
        )}
        {!overlay && screen === "kas" && (
          <Kas dataVersion={dataVersion} storeName={profile.store_name}
            onChanged={bump} onToast={showToast} />
        )}
        {!overlay && screen === "pengaturan" && (
          <Pengaturan onOpen={(label) => {
            if (label === "Kunci Aplikasi") { requestLockApp(); return; }
            setSettingDetail(label); go("pengaturan-detail");
          }} />
        )}
        {!overlay && screen === "pengaturan-detail" && (
          settingDetail === "Pengaturan Toko" ? (
            <PengaturanToko profile={profile} onBack={() => go("pengaturan")}
              onProfile={setProfile} onToast={showToast}
              onReset={() => {
                setProfile(null);
                setAuth(null);
                setLocked(false);
                setPinSetup(false);
                setScreen("beranda");
                bump();
              }} />
          ) : settingDetail === "Tema" ? (
            <TemaDetail theme={theme} onTheme={changeTheme} onBack={() => go("pengaturan")} />
          ) : settingDetail === "Laporan Keuangan" ? (
            <Laporan onBack={() => go("pengaturan")} onToast={showToast} />
          ) : settingDetail === "Pembayaran QRIS" ? (
            <QrisSettingsScreen onBack={() => go("pengaturan")} onToast={showToast} />
          ) : settingDetail === "Printer Thermal" ? (
            <PrinterScreen onBack={() => go("pengaturan")} onToast={showToast} />
          ) : settingDetail === "Keamanan" ? (
            <KeamananScreen onBack={() => go("pengaturan")} onToast={showToast} />
          ) : settingDetail === "Backup & Pindah Data" ? (
            <BackupScreen onBack={() => go("pengaturan")} onToast={showToast} />
          ) : settingDetail === "Penyimpanan" ? (
            <PenyimpananScreen onBack={() => go("pengaturan")} onToast={showToast} />
          ) : settingDetail === "Bantuan & Diagnostik" ? (
            <BantuanDiagnostikScreen onBack={() => go("pengaturan")} onToast={showToast} />
          ) : (
            <SettingPlaceholder label={settingDetail} onBack={() => go("pengaturan")} />
          )
        )}
        {!overlay && screen === "foto-struk" && (
          <FotoStruk dataVersion={dataVersion} onChanged={bump} onToast={showToast}
            onBack={() => go("beranda")}
            onManualPrefill={(lines) => {
              setPrefill({ lines, nonce: Date.now() });
              setBelanjaTab("catat");
              go("belanja-manual");
            }} />
        )}
        </Suspense>
        </ErrorBoundary>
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
    <div role="status" className="fixed inset-x-0 bottom-20 z-50 mx-auto w-fit max-w-[90%] rounded-full bg-zinc-900 px-3.5 py-2 text-center text-[13px] font-medium text-white shadow-lg dark:bg-zinc-100 dark:text-zinc-900">
      {text}
    </div>
  );
}
