import { useState } from "react";
import { api, errMsg, isNative, type Profile } from "../lib/api";
import { rupiah } from "../lib/format";
import type { Theme } from "../lib/navigation";
import { Icon, type IconName } from "../components/icons";
import { BackRow, EmptyState, Field, SectionTitle, Sheet, SoftBadge } from "../components/ui";
import { BUSINESS_TYPES } from "./onboarding";

/** Pengaturan: menu order locked (DESIGN.md §2). Pengaturan Toko and Tema
 *  are real (S2/S3); the rest stay honest placeholders for their sprints. */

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
      <form className="card space-y-3.5 px-4 py-4"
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
              className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
          </span>
        </Field>
        <div className="num flex items-baseline justify-between text-[13px]">
          <span className="text-slate-500 dark:text-zinc-400">Kas awal tercatat</span>
          <span className="font-semibold">{rupiah(profile.opening_cash_rupiah)}</span>
        </div>
        <p className="-mt-2 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
          Kas awal adalah entri pembuka ledger, jadi tidak diedit dari sini.
          Logo toko untuk struk menyusul bersama Printer Thermal.
        </p>
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button type="submit" disabled={busy}
          className="btn-primary flex w-full items-center justify-center text-[15px]">
          {busy ? "Menyimpan…" : "Simpan Profil"}
        </button>
      </form>

      <section className="card px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <SectionTitle>Keamanan</SectionTitle>
          <SoftBadge tone="amber">PIN menyusul</SoftBadge>
        </div>
        <p className="mt-1.5 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
          PIN 6 digit, sidik jari, dan kode pemulihan dibangun di sprint keamanan.
          Saat ini profil belum terkunci — siapa pun yang membuka aplikasi di HP
          ini bisa melihat catatan usaha.
        </p>
      </section>

      <section className="card px-4 py-3.5">
        <SectionTitle>Data</SectionTitle>
        <p className="mt-1.5 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
          {isNative
            ? "Semua data tersimpan offline di HP ini."
            : "Pratinjau browser: data tersimpan di browser ini."}{" "}
          Hapus semua data untuk mengosongkan aplikasi, misalnya setelah mencoba
          data contoh.
        </p>
        <button onClick={() => setResetOpen(true)}
          className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 px-4 text-[14px] font-semibold text-rose-600 transition active:scale-[0.98] dark:text-rose-400">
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
      <section className="card space-y-2 px-3.5 py-3.5">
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
      <EmptyState notBuilt icon={s?.icon ?? "settings"} title={label}
        body="Pengaturan ini dibangun pada sprint-nya sesuai project plan; urutan menu sudah mengikuti prototype." />
    </>
  );
}
