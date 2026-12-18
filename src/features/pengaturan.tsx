import { lazy, Suspense, useEffect, useState } from "react";
import { api, errMsg, isNative, type Profile } from "../lib/api";
import { rupiah } from "../lib/format";
import type { Theme } from "../lib/navigation";
import { Icon, type IconName } from "../components/icons";
import {
  BackRow, EmptyState, Field, SectionTitle, Segmented, Sheet, SoftBadge,
} from "../components/ui";
import { BUSINESS_TYPES } from "./onboarding";
/* Logo struk (printer) lazy: chunk printer tidak ikut muatan awal hanya
 * karena Pengaturan Toko menampilkannya (S12 code-split). */
const LogoSection = lazy(() => import("./printer").then((m) => ({ default: m.LogoSection })));

/** Pengaturan: menu order locked (DESIGN.md §2). Semua item nyata (S12);
 *  label tak dikenal menampilkan keadaan tidak ditemukan, bukan janji fitur. */

export const SETTINGS: { label: string; icon: IconName; hint?: string }[] = [
  { label: "Pengaturan Toko", icon: "store", hint: "Nama, logo struk" },
  { label: "Laporan Keuangan", icon: "chart", hint: "Laba, arus kas, export" },
  { label: "Printer Thermal", icon: "printer", hint: "Bluetooth 58/80mm" },
  { label: "Pembayaran QRIS", icon: "qr", hint: "QRIS dinamis" },
  { label: "Backup & Pindah Data", icon: "backup", hint: "Terenkripsi PIN" },
  { label: "Penyimpanan", icon: "storage", hint: "Foto struk & kompresi" },
  { label: "Bantuan & Diagnostik", icon: "help", hint: "Versi, perangkat, log" },
  { label: "Tema", icon: "moon", hint: "Sistem / Terang / Gelap" },
  { label: "Keamanan", icon: "shield", hint: "PIN & pemulihan" },
  { label: "Kunci Aplikasi", icon: "lock" },
];

export function Pengaturan({ onOpen }: { onOpen: (label: string) => void }) {
  return (
    <nav aria-label="Pengaturan" className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800">
      {SETTINGS.map((s) => (
        <button key={s.label} onClick={() => onOpen(s.label)}
          className="flex h-[52px] w-full items-center gap-2.5 px-3 py-0 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
            <Icon name={s.icon} size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] leading-[18px] font-medium">{s.label}</span>
            {s.hint && <span className="block truncate text-[11.5px] leading-[14px] text-slate-500 dark:text-zinc-400">{s.hint}</span>}
          </span>
          <Icon name="chevronRight" size={17} className="shrink-0 text-slate-500 dark:text-zinc-400" />
        </button>
      ))}
    </nav>
  );
}

export function PengaturanToko({ profile, onBack, onProfile, onReset, onToast }: {
  profile: Profile;
  onBack: () => void;
  onProfile: (p: Profile) => void;
  onReset: () => void;
  onToast: (m: string) => void;
}) {
  const [owner, setOwner] = useState(profile.owner_name);
  const [store, setStore] = useState(profile.store_name);
  const [businessType, setBusinessType] = useState(
    BUSINESS_TYPES.includes(profile.business_type) ? profile.business_type : BUSINESS_TYPES[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resetOpen, setResetOpen] = useState(false);

  const save = async () => {
    if (!owner.trim()) return setError("Nama pemilik wajib diisi");
    if (!store.trim()) return setError("Nama toko wajib diisi");
    setBusy(true); setError("");
    try {
      // Kas awal is the opening ledger entry; editing the profile keeps it.
      const p = await api.profile.set(
        owner.trim(), store.trim(), businessType, profile.opening_cash_rupiah);
      onProfile(p);
      onToast("Profil toko diperbarui");
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <BackRow title="Pengaturan Toko" onBack={onBack} />
      <form className="card space-y-3 px-3 py-3"
        onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Nama pemilik">
          <input className="input" value={owner} autoComplete="name"
            onChange={(e) => setOwner(e.target.value)} />
        </Field>
        <Field label="Nama toko">
          <input className="input" value={store} onChange={(e) => setStore(e.target.value)} />
        </Field>
        <Field label="Jenis usaha">
          <span className="relative block">
            <select className="input" value={businessType}
              onChange={(e) => setBusinessType(e.target.value)}>
              {BUSINESS_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <Icon name="chevronDown" size={18}
              className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-slate-500 dark:text-zinc-400" />
          </span>
        </Field>
        <div className="num flex items-baseline justify-between text-[13px]">
          <span className="text-slate-500 dark:text-zinc-400">Kas awal tercatat</span>
          <span className="font-semibold">{rupiah(profile.opening_cash_rupiah)}</span>
        </div>
        <p className="-mt-2 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
          Kas awal adalah entri pembuka ledger, jadi tidak diedit dari sini.
        </p>
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button type="submit" disabled={busy}
          className="btn-primary flex w-full items-center justify-center text-[14px]">
          {busy ? "Menyimpan…" : "Simpan Profil"}
        </button>
      </form>

      {/* S9: logo monokrom kepala struk (upload + pratinjau 1-bit + toggle) */}
      <Suspense fallback={null}><LogoSection storeName={store} onToast={onToast} /></Suspense>

      <BonLimitModeSection onToast={onToast} />

      <section className="card px-3 py-3">
        <div className="flex items-center justify-between gap-2">
          <SectionTitle>Keamanan</SectionTitle>
          <SoftBadge tone="emerald">PIN aktif</SoftBadge>
        </div>
        <p className="mt-1.5 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
          Aplikasi terkunci PIN 6 digit. Ubah PIN, kode pemulihan, dan Bantuan
          Pemulihan ada di Pengaturan &gt; Keamanan. Sidik jari bisa
          diaktifkan di sana bila HP mendukung — PIN selalu jalan.
        </p>
      </section>

      <section className="card px-3 py-3">
        <SectionTitle>Data</SectionTitle>
        <p className="mt-1.5 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
          {isNative
            ? "Semua data tersimpan offline di HP ini."
            : "Pratinjau browser: data tersimpan di browser ini."}{" "}
          Hapus semua data untuk mengosongkan aplikasi, misalnya setelah mencoba
          data contoh.
        </p>
        <button onClick={() => setResetOpen(true)}
          className="mt-2.5 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 px-3.5 text-[14px] font-semibold text-rose-600 transition active:scale-[0.98] dark:text-rose-400">
          <Icon name="trash" size={18} /> Hapus Semua Data
        </button>
      </section>

      {resetOpen && (
        <ResetSheet onClose={() => setResetOpen(false)} onReset={onReset} onToast={onToast} />
      )}
    </>
  );
}

/** Two-step destructive reset: explain, then type HAPUS to enable. */
function ResetSheet({ onClose, onReset, onToast }: {
  onClose: () => void; onReset: () => void; onToast: (m: string) => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const doReset = async () => {
    setBusy(true); setError("");
    try {
      await api.settings.resetAllData();
      onToast("Semua data dihapus — mulai dari profil baru");
      onReset();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <Sheet title="Hapus Semua Data" onClose={onClose}>
      <div className="space-y-3.5">
        <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
          Profil toko, semua item, stok, dan riwayat transaksi akan dihapus
          permanen dari {isNative ? "HP ini" : "browser ini"}. Tindakan ini
          tidak bisa dibatalkan.
        </p>
        {step === 1 ? (
          <div className="flex gap-2.5">
            <button onClick={onClose} className="btn-outline flex-1 text-[14px]">Batal</button>
            <button onClick={() => setStep(2)} className="btn-danger flex-[2] text-[14px]">
              Lanjut, Saya Paham
            </button>
          </div>
        ) : (
          <>
            <Field label="Ketik HAPUS untuk mengonfirmasi">
              <input className="input" autoFocus value={typed} autoCapitalize="characters"
                onChange={(e) => setTyped(e.target.value)} placeholder="HAPUS" />
            </Field>
            {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
            <div className="flex gap-2.5">
              <button onClick={onClose} disabled={busy} className="btn-outline flex-1 text-[14px]">Batal</button>
              <button onClick={doReset} disabled={busy || typed.trim().toUpperCase() !== "HAPUS"}
                className="btn-danger flex-[2] text-[14px]">
                {busy ? "Menghapus…" : "Hapus Permanen"}
              </button>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}

export function TemaDetail({ theme, onTheme, onBack }: {
  theme: Theme; onTheme: (t: Theme) => void; onBack: () => void;
}) {
  return (
    <>
      <BackRow title="Tema" onBack={onBack} />
      <section className="card space-y-2 px-3 py-3">
        {(["sistem", "terang", "gelap"] as Theme[]).map((t) => (
          <button key={t} onClick={() => onTheme(t)} aria-pressed={theme === t}
            className={`${theme === t ? "btn-primary" : "btn-outline"} flex w-full items-center justify-between text-[14px] capitalize`}>
            {t}{t === "sistem" ? " (default)" : ""}
            {theme === t && <Icon name="check" size={18} />}
          </button>
        ))}
      </section>
    </>
  );
}

export function SettingPlaceholder({ label, onBack }: { label: string; onBack: () => void }) {
  const s = SETTINGS.find((x) => x.label === label);
  return (
    <>
      <BackRow title={label} onBack={onBack} />
      <EmptyState icon={s?.icon ?? "settings"} title="Pengaturan tidak ditemukan"
        body="Menu pengaturan ini tidak ada. Kembali ke daftar Pengaturan untuk memilih menu yang tersedia."
        cta="Kembali ke Pengaturan" onCta={onBack} />
    </>
  );
}

/** Mode batas bon (S11): blokir = bon di atas batas ditolak core;
 *  peringatan = boleh lanjut dengan alasan override tercatat. */
function BonLimitModeSection({ onToast }: { onToast: (m: string) => void }) {
  const [mode, setMode] = useState<"blokir" | "peringatan">("blokir");
  useEffect(() => {
    api.bon.limitMode()
      .then((m) => setMode(m === "peringatan" ? "peringatan" : "blokir"))
      .catch(() => { /* tampilkan default blokir */ });
  }, []);
  return (
    <section className="card space-y-2.5 px-3 py-3">
      <div>
        <SectionTitle>Batas Bon Pelanggan</SectionTitle>
        <p className="mt-1 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
          Saat bon baru melewati batas pelanggan: <strong>Blokir</strong> menolak
          penjualan bon; <strong>Peringatan</strong> mengizinkan dengan alasan
          yang tercatat. Batas per pelanggan diatur di Kas → Bon.
        </p>
      </div>
      <Segmented label="Mode batas bon" value={mode}
        onChange={async (v) => {
          setMode(v);
          try {
            await api.bon.setLimitMode(v);
            onToast(v === "blokir"
              ? "Bon di atas batas akan diblokir"
              : "Bon di atas batas cukup peringatan + alasan");
          } catch (e) { onToast(errMsg(e)); }
        }}
        options={[
          { id: "blokir", label: "Blokir" },
          { id: "peringatan", label: "Peringatan" },
        ]} />
    </section>
  );
}
