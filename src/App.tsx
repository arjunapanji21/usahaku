import { useEffect, useState } from "react";
import { getDashboard, isNative, rupiah, type Dashboard } from "./lib/api";

type Tab = "beranda" | "stok" | "kas" | "pengaturan";
type Screen = Tab | "kasir" | "foto-struk" | "belanja-manual" | "produksi" | "pengaturan-detail";
type Theme = "sistem" | "terang" | "gelap";

const PLUS_ACTIONS: { id: Screen; label: string; hint: string }[] = [
  { id: "kasir", label: "Kasir", hint: "Jual menu, bayar tunai/QRIS/bon" },
  { id: "foto-struk", label: "Foto Struk Belanja", hint: "Foto struk, stok bertambah" },
  { id: "belanja-manual", label: "Belanja Manual", hint: "Catat belanja tanpa struk" },
  { id: "produksi", label: "Produksi", hint: "Bahan terpakai, HPP otomatis" },
];

/** Locked order (DESIGN.md §2): Toko, Laporan, Printer, QRIS, then the rest. */
const SETTINGS = [
  "Pengaturan Toko", "Laporan Keuangan", "Printer Thermal", "Pembayaran QRIS",
  "Backup & Pindah Data", "Penyimpanan", "Bantuan & Diagnostik", "Tema",
  "Keamanan", "Kunci Aplikasi",
];

function Placeholder({ title }: { title: string }) {
  return (
    <div className="card text-center">
      <p className="font-semibold">{title}</p>
      <p className="mt-1 text-sm text-slate-500 dark:text-zinc-400">
        Scaffold — layar ini belum diimplementasikan. Struktur mengikuti prototype
        gelombang 2 yang disetujui.
      </p>
      <span className="badge mt-3 border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400">
        belum dibangun
      </span>
    </div>
  );
}

function Kpi({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="card">
      <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">{label}</p>
      <p className="num mt-2 text-2xl font-bold tracking-tight">{value}</p>
      <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">{note}</p>
    </div>
  );
}

export default function App() {
  const [screen, setScreen] = useState<Screen>("beranda");
  const [plusOpen, setPlusOpen] = useState(false);
  const [settingDetail, setSettingDetail] = useState("");
  const [theme, setTheme] = useState<Theme>(
    () => (localStorage.getItem("usahaku-theme") as Theme) || "sistem");
  const [dash, setDash] = useState<Dashboard | null>(null);

  useEffect(() => {
    localStorage.setItem("usahaku-theme", theme);
    const dark = theme === "gelap" ||
      (theme === "sistem" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  }, [theme]);
  useEffect(() => { getDashboard().then(setDash).catch(() => setDash(null)); }, []);

  const tab: Tab = (["beranda", "stok", "kas", "pengaturan"] as Tab[]).includes(screen as Tab)
    ? (screen as Tab) : "beranda";
  const go = (s: Screen) => { setScreen(s); setPlusOpen(false); };

  return (
    <div className="mx-auto flex h-full max-w-md flex-col">
      <header className="flex min-h-14 items-center justify-between border-b border-slate-200 px-4 dark:border-zinc-800">
        <div>
          <p className="font-bold">UsahaKu</p>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            {isNative ? "Warung Bu Sari (contoh)" : "Pratinjau browser — data native belum terhubung"}
          </p>
        </div>
        <button className="btn-outline min-h-11 px-3" aria-label="Notifikasi">Lonceng</button>
      </header>

      <main className="flex-1 space-y-4 overflow-y-auto p-4 pb-24">
        {screen === "beranda" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Kpi label="Saldo Kas" value={dash ? rupiah(dash.saldo_rupiah) : "—"}
                   note="Dari ledger kas" />
              <Kpi label="Untung Bersih" value={dash ? rupiah(dash.laba_bersih_rupiah) : "—"}
                   note="Penjualan − HPP − operasional" />
              <Kpi label="Piutang Bon" value={dash ? rupiah(dash.piutang_rupiah) : "—"}
                   note="Belum masuk saldo" />
              <Kpi label="Hutang Supplier" value={dash ? rupiah(dash.hutang_rupiah) : "—"}
                   note="Belum mengurangi saldo" />
            </div>
            <Placeholder title="Tren Penjualan 7 Hari & Aktivitas Terakhir" />
          </>
        )}
        {screen === "stok" && <Placeholder title="Stok Bahan, Kemasan & Menu Siap Jual" />}
        {screen === "kas" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <button className="min-h-[68px] rounded-2xl bg-rose-600 px-4 text-left font-bold text-white shadow-md transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600">
                Catat Biaya
              </button>
              <button className="min-h-[68px] rounded-2xl bg-emerald-600 px-4 text-left font-bold text-white shadow-md transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600">
                Catat Pendapatan
              </button>
            </div>
            <Placeholder title="Riwayat Kas, Tutup Kas, Piutang & Hutang" />
          </>
        )}
        {screen === "pengaturan" && (
          <nav className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800" aria-label="Pengaturan">
            {SETTINGS.map((label) => (
              <button key={label}
                className="flex min-h-14 w-full items-center justify-between px-4 text-left font-medium active:bg-slate-50 dark:active:bg-zinc-800"
                onClick={() => { setSettingDetail(label); go("pengaturan-detail"); }}>
                {label}<span aria-hidden>›</span>
              </button>
            ))}
          </nav>
        )}
        {screen === "pengaturan-detail" && (
          settingDetail === "Tema" ? (
            <div className="card space-y-3">
              <p className="font-semibold">Tema</p>
              {(["sistem", "terang", "gelap"] as Theme[]).map((t) => (
                <button key={t} onClick={() => setTheme(t)}
                  className={theme === t ? "btn-primary w-full capitalize" : "btn-outline w-full capitalize"}>
                  {t}{t === "sistem" ? " (default)" : ""}
                </button>
              ))}
            </div>
          ) : <Placeholder title={settingDetail} />
        )}
        {(["kasir", "foto-struk", "belanja-manual", "produksi"] as Screen[]).includes(screen) && (
          <Placeholder title={PLUS_ACTIONS.find((a) => a.id === screen)?.label ?? screen} />
        )}
      </main>

      {plusOpen && (
        <div className="fixed inset-0 z-20 bg-black/40" onClick={() => setPlusOpen(false)}>
          <div className="absolute inset-x-0 bottom-0 mx-auto max-w-md rounded-t-3xl bg-white p-4 pb-8 dark:bg-zinc-900"
               onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Aksi cepat">
            <p className="mb-3 font-bold">Mau catat apa?</p>
            <div className="space-y-2">
              {PLUS_ACTIONS.map((a) => (
                <button key={a.id} onClick={() => go(a.id)}
                  className={a.id === "kasir" ? "btn-primary w-full text-left" : "btn-outline w-full text-left"}>
                  {a.label}
                  <span className="block text-xs font-normal opacity-80">{a.hint}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <nav className="fixed inset-x-0 bottom-0 z-10 mx-auto grid max-w-md grid-cols-5 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] dark:border-zinc-800 dark:bg-zinc-900"
           aria-label="Navigasi utama">
        {([["beranda", "Beranda"], ["stok", "Stok"]] as [Tab, string][]).map(([id, label]) => (
          <button key={id} onClick={() => go(id)} aria-current={tab === id}
            className={`min-h-14 text-sm font-semibold ${tab === id ? "text-emerald-600" : "text-slate-500 dark:text-zinc-400"}`}>
            {label}
          </button>
        ))}
        <button onClick={() => setPlusOpen(true)} aria-label="Tambah transaksi"
          className="mx-auto -mt-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-3xl font-bold text-white shadow-lg transition active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600">
          +
        </button>
        {([["kas", "Kas"], ["pengaturan", "Pengaturan"]] as [Tab, string][]).map(([id, label]) => (
          <button key={id} onClick={() => go(id)} aria-current={tab === id}
            className={`min-h-14 text-sm font-semibold ${tab === id ? "text-emerald-600" : "text-slate-500 dark:text-zinc-400"}`}>
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
