import { useCallback, useEffect, useRef, useState } from "react";
import { errMsg, isNative } from "../lib/api";
import {
  apiS8, base64ToBlob, fmtBytes, readFileAsBase64, shareOrDownloadFile,
  weakPinReason, type BackupStatus, type RestoreInfo,
} from "../lib/api-s8";
import { fmtDateTime } from "../lib/format";
import { Icon } from "../components/icons";
import {
  BackRow, EmptyState, ErrorBox, Field, Loading, SectionTitle, Sheet,
  SoftBadge, WarnBox,
} from "../components/ui";
import { notifyDataRestored } from "./kunci";

/** Pengaturan → Backup & Pindah Data (DESIGN.md §4/§5). Exported for
 *  parent to route: <BackupScreen onBack onToast onRestored? />.
 *  RestoreBackupSheet is also used by onboarding (import sebelum profil);
 *  never from the lock screen. After a successful restore the app must
 *  reload state and lock again — onRestored, or notifyDataRestored(). */

const REMINDER_OPTIONS = [
  { days: 0, label: "Mati" }, { days: 3, label: "3 hari" },
  { days: 7, label: "7 hari" }, { days: 14, label: "14 hari" },
  { days: 30, label: "30 hari" },
];

export function BackupScreen({ onBack, onToast, onRestored }: {
  onBack: () => void; onToast: (m: string) => void;
  onRestored?: (info: RestoreInfo) => void;
}) {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState<null | "buat" | "uji" | "restore">(null);

  const load = useCallback(() => {
    setError("");
    apiS8.backup.status().then(setStatus).catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(load, [load]);

  return (
    <>
      <BackRow title="Backup & Pindah Data" onBack={onBack} />
      {!isNative && (
        <div><SoftBadge tone="amber">Pratinjau browser — file backup contoh, bukan enkripsi asli</SoftBadge></div>
      )}
      {error && !status && <ErrorBox message={error} onRetry={load} />}
      {!status && !error && <Loading label="Memuat status backup…" />}

      {status && (
        <>
          <section className="card px-4 py-3.5">
            <div className="flex items-start justify-between gap-2">
              <SectionTitle>Backup Terakhir</SectionTitle>
              {status.due
                ? <SoftBadge tone="amber">waktunya backup</SoftBadge>
                : <SoftBadge tone="emerald">aman</SoftBadge>}
            </div>
            <p className="num mt-1.5 text-[14px] leading-5">
              {status.last_backup_at
                ? fmtDateTime(status.last_backup_at)
                : "Belum pernah backup"}
            </p>
            <p className="mt-1 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
              File backup terenkripsi PIN: hanya bisa dibuka dengan PIN backup
              yang kamu buat. Simpan file-nya di luar HP ini (Drive, flashdisk,
              kirim ke diri sendiri) supaya tetap ada kalau HP hilang/rusak.
              Foto struk tidak ikut ter-embed di file backup.
            </p>
            <button onClick={() => setSheet("buat")}
              className="btn-primary mt-3 flex w-full items-center justify-center gap-2 text-[15px]">
              <Icon name="backup" size={19} /> Buat Backup Terenkripsi
            </button>
            <div className="mt-3.5">
              <p className="text-[13px] font-semibold">Pengingat backup</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Pengingat backup">
                {REMINDER_OPTIONS.map((o) => (
                  <button key={o.days} role="radio" aria-checked={status.reminder_days === o.days}
                    onClick={() => apiS8.backup.setReminderDays(o.days)
                      .then(() => { onToast(o.days === 0 ? "Pengingat backup dimatikan" : `Pengingat tiap ${o.label}`); load(); })
                      .catch((e) => onToast(errMsg(e)))}
                    className={`min-h-11 rounded-xl px-3.5 text-[13px] font-semibold transition active:scale-[0.97] ${
                      status.reminder_days === o.days
                        ? "bg-emerald-700 text-white shadow-md"
                        : "border border-slate-300 bg-white text-slate-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"}`}>
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="card px-4 py-3.5">
            <SectionTitle>Uji Restore</SectionTitle>
            <p className="mt-1 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
              Periksa file backup bisa dibuka dengan PIN-nya, tanpa mengubah
              data yang sedang aktif. Lakukan sesekali supaya yakin backup sehat.
            </p>
            <button onClick={() => setSheet("uji")}
              className="btn-outline mt-3 flex w-full items-center justify-center gap-2 text-[14px]">
              <Icon name="shield" size={18} /> Uji File Backup
            </button>
          </section>

          <section className="card px-4 py-3.5">
            <SectionTitle>Pulihkan / Pindah Data</SectionTitle>
            <p className="mt-1 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
              Restore mengganti <strong>seluruh</strong> data di HP ini dengan isi
              file backup — untuk pindah HP atau setelah HP direset.
            </p>
            <button onClick={() => setSheet("restore")}
              className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 px-4 text-[14px] font-semibold text-rose-600 transition active:scale-[0.98] dark:text-rose-400">
              <Icon name="undo" size={18} /> Restore dari File Backup
            </button>
          </section>

          <section>
            <div className="px-0.5 pb-2"><SectionTitle>Riwayat Backup</SectionTitle></div>
            {status.backups.length === 0 ? (
              <EmptyState icon="backup" title="Belum ada backup"
                body="Backup pertama belum dibuat. Buat sekarang supaya data usaha punya cadangan di luar HP ini." />
            ) : (
              <div className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800">
                {status.backups.map((b) => (
                  <div key={b.id} className="px-3.5 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="num min-w-0 truncate text-[13px] font-semibold">
                        {b.path.split("/").pop()}
                      </p>
                      {b.restore_tested_at
                        ? <SoftBadge tone="emerald">sudah diuji</SoftBadge>
                        : <SoftBadge tone="slate">belum diuji</SoftBadge>}
                    </div>
                    <p className="num mt-0.5 text-[12px] text-slate-500 dark:text-zinc-400">
                      {fmtDateTime(b.created_at)} · {fmtBytes(b.size_bytes)}
                      {b.restore_tested_at && ` · diuji ${fmtDateTime(b.restore_tested_at)}`}
                    </p>
                    {!b.restore_tested_at && (
                      <button
                        onClick={() => apiS8.backup.markRestoreTested(b.id)
                          .then(() => { onToast("Ditandai sudah diuji"); load(); })
                          .catch((e) => onToast(errMsg(e)))}
                        className="mt-1 flex min-h-11 items-center text-[13px] font-semibold text-emerald-700 dark:text-emerald-400">
                        Tandai sudah saya uji restore
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {sheet === "buat" && (
        <Sheet title="Buat Backup Terenkripsi" onClose={() => setSheet(null)}>
          <BuatBackupFlow onToast={onToast}
            onDone={() => { setSheet(null); load(); }} />
        </Sheet>
      )}
      {sheet === "uji" && (
        <Sheet title="Uji Restore Backup" onClose={() => setSheet(null)}>
          <UjiRestoreFlow />
        </Sheet>
      )}
      {sheet === "restore" && (
        <RestoreBackupSheet mode="pengaturan" onClose={() => setSheet(null)}
          onRestored={(info) => {
            setSheet(null);
            if (onRestored) onRestored(info); else notifyDataRestored();
          }} />
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */

function PinBackupInput({ label, value, onChange, hint }: {
  label: string; value: string; onChange: (v: string) => void; hint?: string;
}) {
  return (
    <Field label={label} hint={hint}>
      <input className="input num tracking-[0.3em]" type="password" inputMode="numeric"
        autoComplete="off" maxLength={12} value={value} placeholder="••••••"
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))} />
    </Field>
  );
}

function validateBackupPin(pin: string): string | null {
  if (!/^\d{6,}$/.test(pin)) return "PIN backup wajib minimal 6 digit angka.";
  if (pin.length === 6) return weakPinReason(pin);
  return null;
}

function BuatBackupFlow({ onToast, onDone }: {
  onToast: (m: string) => void; onDone: () => void;
}) {
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ filename: string; size: number; savedPath: string; how: string } | null>(null);

  const buat = async () => {
    const invalid = validateBackupPin(pin);
    if (invalid) return setError(invalid);
    if (pin !== confirm) return setError("Ulangi PIN backup tidak sama. Ketik PIN yang sama persis dua kali.");
    setBusy(true); setError("");
    try {
      const r = await apiS8.backup.exportBackup(pin);
      let how = "tersimpan di HP";
      try {
        const shared = await shareOrDownloadFile(
          r.filename, base64ToBlob(r.base64), "Backup UsahaKu");
        how = shared === "share" ? "dibagikan lewat menu berbagi" : "terunduh sebagai file";
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") how = "tersimpan di HP (berbagi dibatalkan)";
        else throw e;
      }
      setResult({ filename: r.filename, size: r.size_bytes, savedPath: r.saved_path, how });
      onToast("Backup berhasil dibuat");
    } catch (e) {
      setError(errMsg(e));
    } finally { setBusy(false); }
  };

  if (result) {
    return (
      <div className="space-y-3.5">
        <div className="flex flex-col items-center pt-2 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
            <Icon name="check" size={26} />
          </span>
          <h2 className="mt-2 text-[16px] font-bold">Backup Berhasil</h2>
        </div>
        <section className="card px-4 py-3.5 text-[13px] leading-5">
          <p className="num break-all font-semibold">{result.filename}</p>
          <p className="num mt-1 text-slate-500 dark:text-zinc-400">
            {fmtBytes(result.size)} · {result.how}
          </p>
          {result.savedPath && (
            <p className="num mt-1 break-all text-[12px] text-slate-500 dark:text-zinc-400">
              Salinan di HP: {result.savedPath}
            </p>
          )}
        </section>
        <WarnBox>Simpan file ini di luar HP dan ingat PIN backup-nya. Tanpa PIN
          itu, file backup tidak bisa dibuka siapa pun — termasuk pembuat aplikasi.</WarnBox>
        <button onClick={onDone} className="btn-primary flex w-full items-center justify-center text-[15px]">
          Selesai
        </button>
      </div>
    );
  }

  return (
    <form className="space-y-3.5" onSubmit={(e) => { e.preventDefault(); void buat(); }}>
      <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
        File <span className="font-mono">.usahaku</span> terenkripsi dengan PIN backup.
        Boleh memakai PIN aplikasi yang sama supaya mudah diingat, atau PIN lain
        minimal 6 digit. PIN lemah ditolak.
      </p>
      <PinBackupInput label="PIN backup" value={pin} onChange={setPin}
        hint="Minimal 6 digit angka." />
      <PinBackupInput label="Ulangi PIN backup" value={confirm} onChange={setConfirm} />
      {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <button type="submit" disabled={busy}
        className="btn-primary flex w-full items-center justify-center text-[15px]">
        {busy ? "Membuat backup…" : "Buat & Simpan File Backup"}
      </button>
    </form>
  );
}

/** File + PIN picker shared by uji restore and restore penuh. */
function FilePinForm({ submitLabel, busyLabel, onSubmit }: {
  submitLabel: string; busyLabel: string;
  onSubmit: (base64: string, pin: string, fileName: string) => Promise<void>;
}) {
  const [fileName, setFileName] = useState("");
  const [base64, setBase64] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    if (file.size > 64 * 1024 * 1024) {
      setError("File terlalu besar untuk backup UsahaKu. Periksa lagi file yang dipilih.");
      return;
    }
    try {
      setBase64(await readFileAsBase64(file));
      setFileName(file.name);
    } catch (e) { setError(errMsg(e)); }
  };
  const submit = async () => {
    if (!base64) return setError("Pilih file backup .usahaku dulu.");
    if (!/^\d{6,}$/.test(pin)) return setError("Masukkan PIN backup (minimal 6 digit).");
    setBusy(true); setError("");
    try { await onSubmit(base64, pin, fileName); }
    catch (e) { setError(errMsg(e)); }
    finally { setBusy(false); }
  };

  return (
    <form className="space-y-3.5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <input ref={fileRef} type="file" accept=".usahaku,application/octet-stream"
        className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
      <button type="button" onClick={() => fileRef.current?.click()}
        className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
        <Icon name="clipboard" size={18} />
        {fileName ? "Ganti File Backup" : "Pilih File .usahaku"}
      </button>
      {fileName && <p className="num -mt-1.5 break-all text-[12px] text-slate-500 dark:text-zinc-400">{fileName}</p>}
      <PinBackupInput label="PIN backup" value={pin} onChange={setPin}
        hint="PIN yang dibuat saat file backup ini dibuat." />
      {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <button type="submit" disabled={busy}
        className="btn-primary flex w-full items-center justify-center text-[15px]">
        {busy ? busyLabel : submitLabel}
      </button>
    </form>
  );
}

function RestoreInfoCard({ info }: { info: RestoreInfo }) {
  const rows: [string, string][] = [
    ["Toko", info.store_name || "—"],
    ["Pemilik", info.owner_name || "—"],
    ["Tanggal backup", info.created_at_epoch
      ? fmtDateTime(new Date(info.created_at_epoch * 1000).toISOString()) : "—"],
    ["Item", String(info.item_count)],
    ["Transaksi", String(info.transaction_count)],
    ["Keutuhan file", info.integrity_ok ? "Sehat" : "Tidak utuh"],
  ];
  return (
    <section className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800" aria-label="Isi file backup">
      {rows.map(([k, v]) => (
        <div key={k} className="num flex items-baseline justify-between gap-3 px-3.5 py-2.5 text-[13px]">
          <span className="shrink-0 text-slate-500 dark:text-zinc-400">{k}</span>
          <span className="min-w-0 truncate text-right font-semibold">{v}</span>
        </div>
      ))}
    </section>
  );
}

function UjiRestoreFlow() {
  const [info, setInfo] = useState<RestoreInfo | null>(null);
  if (info) {
    return (
      <div className="space-y-3.5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
            <Icon name="check" size={22} />
          </span>
          <h2 className="text-[16px] font-bold">Backup Sehat & Bisa Dibuka</h2>
        </div>
        <RestoreInfoCard info={info} />
        <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
          Ini hanya pemeriksaan — data yang sedang aktif tidak berubah sama sekali.
        </p>
        <button onClick={() => setInfo(null)} className="btn-outline flex w-full items-center justify-center text-[14px]">
          Uji File Lain
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-3.5">
      <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
        Pilih file backup dan masukkan PIN-nya. Data aktif tidak akan diubah.
      </p>
      <FilePinForm submitLabel="Uji Backup" busyLabel="Memeriksa…"
        onSubmit={async (base64, pin) => setInfo(await apiS8.backup.testRestore(base64, pin))} />
    </div>
  );
}

/** Restore penuh berlapis: pilih file+PIN → info isi backup + peringatan
 *  → checkbox paham (+ ketik GANTI di Pengaturan) → restore → hasil.
 *  mode "onboarding": sebelum profil dibuat, tanpa ketik GANTI. */
export function RestoreBackupSheet({ mode, onClose, onRestored }: {
  mode: "pengaturan" | "onboarding";
  onClose: () => void;
  onRestored: (info: RestoreInfo) => void;
}) {
  const [step, setStep] = useState<"pilih" | "konfirmasi" | "sukses">("pilih");
  const [picked, setPicked] = useState<{ base64: string; pin: string } | null>(null);
  const [info, setInfo] = useState<RestoreInfo | null>(null);
  const [understood, setUnderstood] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const doRestore = async () => {
    if (!picked) return;
    setBusy(true); setError("");
    try {
      const r = await apiS8.backup.restore(picked.base64, picked.pin);
      setInfo(r);
      setStep("sukses");
    } catch (e) {
      setError(`${errMsg(e)} Data yang ada tidak berubah.`);
    } finally { setBusy(false); }
  };

  return (
    <Sheet title="Pulihkan dari Backup" onClose={onClose}>
      {step === "pilih" && (
        <div className="space-y-3.5">
          <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
            {mode === "onboarding"
              ? "Punya file backup dari HP lama? Pulihkan di sini — profil, item, stok, kas, dan riwayat dari backup akan dipakai di HP ini."
              : "Pilih file backup dan masukkan PIN-nya. Isi backup ditampilkan dulu sebelum apa pun diganti."}
          </p>
          <FilePinForm submitLabel="Periksa Isi Backup" busyLabel="Memeriksa…"
            onSubmit={async (base64, pin) => {
              const r = await apiS8.backup.testRestore(base64, pin);
              setPicked({ base64, pin });
              setInfo(r);
              setStep("konfirmasi");
            }} />
        </div>
      )}

      {step === "konfirmasi" && info && (
        <div className="space-y-3.5">
          <RestoreInfoCard info={info} />
          <WarnBox>
            {mode === "onboarding"
              ? "Data dari backup ini akan menjadi data usaha di HP ini, termasuk PIN dari HP lama. Setelah restore, aplikasi terkunci dan kamu masuk dengan PIN lama itu."
              : "Restore mengganti SELURUH data di HP ini — profil, item, stok, kas, riwayat, dan PIN — dengan isi backup. Data sekarang yang belum dibackup akan hilang. Setelah restore, aplikasi terkunci dan kamu masuk dengan PIN dari backup."}
          </WarnBox>
          {!isNative && (
            <p className="text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
              Pratinjau browser: restore contoh tidak benar-benar mengganti data contoh.
            </p>
          )}
          <label className="flex min-h-11 cursor-pointer items-start gap-3">
            <input type="checkbox" checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-rose-600" />
            <span className="text-[14px] leading-5 font-medium">
              {mode === "onboarding"
                ? "Saya paham data backup ini yang akan dipakai"
                : "Saya paham data sekarang akan diganti seluruhnya"}
            </span>
          </label>
          {mode === "pengaturan" && (
            <Field label="Ketik GANTI untuk mengonfirmasi">
              <input className="input" value={typed} autoCapitalize="characters"
                onChange={(e) => setTyped(e.target.value)} placeholder="GANTI" />
            </Field>
          )}
          {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex gap-2.5">
            <button onClick={() => { setStep("pilih"); setError(""); }} disabled={busy}
              className="btn-outline flex-1 text-[14px]">Kembali</button>
            <button onClick={() => void doRestore()}
              disabled={busy || !understood
                || (mode === "pengaturan" && typed.trim().toUpperCase() !== "GANTI")}
              className="btn-danger flex-[2] text-[14px]">
              {busy ? "Memulihkan…" : "Restore Sekarang"}
            </button>
          </div>
        </div>
      )}

      {step === "sukses" && info && (
        <div className="space-y-3.5">
          <div className="flex flex-col items-center pt-2 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
              <Icon name="check" size={26} />
            </span>
            <h2 className="mt-2 text-[16px] font-bold">Restore Berhasil</h2>
            <p className="mt-1 max-w-[300px] text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
              Data {info.store_name} sudah dipulihkan. Aplikasi akan terkunci —
              masuk dengan PIN dari backup tersebut.
            </p>
          </div>
          <RestoreInfoCard info={info} />
          <button onClick={() => onRestored(info)}
            className="btn-primary flex w-full items-center justify-center text-[15px]">
            Kunci & Masuk Ulang
          </button>
        </div>
      )}
    </Sheet>
  );
}
