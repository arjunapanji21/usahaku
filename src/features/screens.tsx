import { rupiah, type Dashboard } from "../lib/api";
import type { Screen, Theme } from "../lib/navigation";
import { Icon, type IconName } from "../components/icons";
import { EmptyState, Kpi, SectionTitle } from "../components/ui";

/** Feature screens. Sprint 1 = visual parity + honest empty states;
 *  each screen gets its real data/logic in its own sprint (PROJECT_PLAN.md). */

export function Beranda({ dash, onPlus }: { dash: Dashboard | null; onPlus: () => void }) {
  const v = (n?: number) => (dash && n !== undefined ? rupiah(n) : "Rp0");
  return (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        <Kpi label="Saldo Kas" value={v(dash?.saldo_rupiah)} note="Dari ledger kas" />
        <Kpi label="Untung Bersih" value={v(dash?.laba_bersih_rupiah)} note="Jual − HPP − operasional" />
        <Kpi label="Piutang Bon" value={v(dash?.piutang_rupiah)} note="Belum masuk saldo" />
        <Kpi label="Hutang Supplier" value={v(dash?.hutang_rupiah)} note="Belum mengurangi saldo" />
      </div>
      <section className="card px-3.5 py-3">
        <div className="flex items-center justify-between">
          <SectionTitle>Tren Penjualan 7 Hari</SectionTitle>
          <span className="badge border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400">belum dibangun</span>
        </div>
        <div className="mt-3 flex h-[72px] items-end gap-2" aria-hidden>
          {[18, 30, 24, 42, 36, 54, 48].map((h, i) => (
            <div key={i} className="flex-1 rounded-t-md bg-emerald-600/15 dark:bg-emerald-400/15" style={{ height: `${h}px` }} />
          ))}
        </div>
        <p className="mt-2 text-[12px] text-slate-500 dark:text-zinc-400">
          Grafik muncul setelah ada penjualan tercatat di Kasir.
        </p>
      </section>
      <section>
        <SectionTitle>Aktivitas Terakhir</SectionTitle>
        <div className="card mt-2 px-4 py-5 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
            <Icon name="receipt" size={22} />
          </div>
          <p className="mt-2.5 text-[14px] font-semibold">Belum ada transaksi</p>
          <p className="mx-auto mt-1 max-w-[280px] text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
            Belanja, produksi, dan penjualan yang kamu catat akan tampil di sini.
          </p>
          <button onClick={onPlus} className="btn-primary mx-auto mt-3 flex w-full max-w-[280px] items-center justify-center text-[14px]">
            Catat Transaksi Pertama
          </button>
        </div>
      </section>
    </>
  );
}

const PLACEHOLDERS: Partial<Record<Screen, { icon: IconName; title: string; body: string }>> = {
  stok: { icon: "package", title: "Stok Bahan, Kemasan & Menu", body: "Daftar bahan, kemasan, dan menu siap jual beserta stok dan harga jualnya akan tampil di sini." },
  kasir: { icon: "cart", title: "Kasir", body: "Pilih menu, atur keranjang, lalu bayar tunai, QRIS, campuran, atau bon." },
  "foto-struk": { icon: "camera", title: "Foto Struk Belanja", body: "Foto struk belanja, periksa hasil bacaannya, stok bertambah otomatis setelah disimpan." },
  "belanja-manual": { icon: "clipboard", title: "Belanja Manual", body: "Catat belanja bahan dan kemasan tanpa struk; stok dan harga rata-rata terbarui." },
  produksi: { icon: "factory", title: "Produksi & HPP", body: "Input bahan yang dipakai, stok berkurang dan HPP per pcs terhitung otomatis." },
};

export function PlaceholderScreen({ screen }: { screen: Screen }) {
  const p = PLACEHOLDERS[screen];
  if (!p) return null;
  return <EmptyState icon={p.icon} title={p.title} body={p.body} />;
}

export function Kas() {
  const btn = "flex h-[68px] items-center justify-center gap-2 whitespace-nowrap rounded-2xl px-3 text-[15px] font-bold text-white shadow-md transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2";
  return (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        <button className={`${btn} bg-rose-600 focus-visible:outline-rose-600`}>
          <Icon name="trending" size={20} className="shrink-0 rotate-180" />Catat Biaya
        </button>
        <button className={`${btn} bg-emerald-600 focus-visible:outline-emerald-600`}>
          <Icon name="trending" size={20} className="shrink-0" />Catat Pendapatan
        </button>
      </div>
      <EmptyState icon="wallet" title="Riwayat Kas"
        body="Biaya operasional (termasuk gas & listrik), pendapatan lain, prive, modal, tutup kas, piutang bon, dan hutang supplier akan tampil di sini." />
    </>
  );
}

/** Locked order (DESIGN.md §2): Toko, Laporan Keuangan no.2, Printer, QRIS, rest. */
export const SETTINGS: { label: string; icon: IconName; hint?: string }[] = [
  { label: "Pengaturan Toko", icon: "store", hint: "Nama, logo struk" },
  { label: "Laporan Keuangan", icon: "chart", hint: "Laba, arus kas, export" },
  { label: "Printer Thermal", icon: "printer", hint: "Bluetooth 58/80mm" },
  { label: "Pembayaran QRIS", icon: "qr", hint: "QRIS dinamis" },
  { label: "Backup & Pindah Data", icon: "backup", hint: "Terenkripsi PIN" },
  { label: "Penyimpanan", icon: "storage" },
  { label: "Bantuan & Diagnostik", icon: "help" },
  { label: "Tema", icon: "moon", hint: "Sistem / Terang / Gelap" },
  { label: "Keamanan", icon: "shield", hint: "PIN & pemulihan" },
  { label: "Kunci Aplikasi", icon: "lock" },
];

export function Pengaturan({ onOpen }: { onOpen: (label: string) => void }) {
  return (
    <nav aria-label="Pengaturan" className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800">
      {SETTINGS.map((s) => (
        <button key={s.label} onClick={() => onOpen(s.label)}
          className="flex min-h-[52px] w-full items-center gap-3 px-3.5 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
            <Icon name={s.icon} size={19} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] leading-5 font-medium">{s.label}</span>
            {s.hint && <span className="block truncate text-[12px] leading-4 text-slate-500 dark:text-zinc-400">{s.hint}</span>}
          </span>
          <Icon name="chevronRight" size={18} className="shrink-0 text-slate-400 dark:text-zinc-500" />
        </button>
      ))}
    </nav>
  );
}

export function TemaDetail({ theme, onTheme }: { theme: Theme; onTheme: (t: Theme) => void }) {
  return (
    <section className="card space-y-2 px-3.5 py-3.5">
      <SectionTitle>Tema</SectionTitle>
      {(["sistem", "terang", "gelap"] as Theme[]).map((t) => (
        <button key={t} onClick={() => onTheme(t)} aria-pressed={theme === t}
          className={`${theme === t ? "btn-primary" : "btn-outline"} flex w-full items-center justify-between text-[14px] capitalize`}>
          {t}{t === "sistem" ? " (default)" : ""}
          {theme === t && <span aria-hidden>✓</span>}
        </button>
      ))}
    </section>
  );
}

export function SettingPlaceholder({ label }: { label: string }) {
  const s = SETTINGS.find((x) => x.label === label);
  return <EmptyState icon={s?.icon ?? "settings"} title={label}
    body="Pengaturan ini dibangun pada sprint-nya sesuai project plan; urutan menu sudah mengikuti prototype." />;
}
