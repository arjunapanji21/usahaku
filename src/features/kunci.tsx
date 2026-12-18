import { useCallback, useEffect, useRef, useState } from "react";
import { errMsg, isNative } from "../lib/api";
import {
  apiS8, downloadTextFile, weakPinReason, MOCK_RESET_TOKEN_HINT,
  readFileAsText, type AuthStatus,
} from "../lib/api-s8";
import { Icon } from "../components/icons";
import { SoftBadge, Toggle, WarnBox } from "../components/ui";
import {
  authenticateBiometric, checkBiometric, type BiometricAvailability,
} from "../lib/biometric";

/** S8 lock gate UI: buat PIN pertama, layar PIN, lupa PIN (kode pemulihan
 *  / Bantuan Pemulihan), kode pemulihan sekali tampil, auto-lock timer.
 *  DESIGN.md §4: layar kunci hanya PIN/sidik jari/Lupa PIN — tidak ada
 *  import/export di sini. Sidik jari via plugin resmi tauri-plugin-
 *  biometric (lib/biometric.ts): tombol hanya tampil bila toggle Keamanan
 *  aktif DAN hardware tersedia; PIN selalu jalan sebagai fallback dan
 *  tidak ada kredensial yang disimpan untuk biometrik. */

/** Pengaturan → Kunci Aplikasi (wired by parent) calls this; App listens. */
export const LOCK_APP_EVENT = "usahaku:lock-app";
export const requestLockApp = () => window.dispatchEvent(new Event(LOCK_APP_EVENT));
/** Backup restore sukses: App memuat ulang profil+auth lalu mengunci lagi. */
export const DATA_RESTORED_EVENT = "usahaku:data-restored";
export const notifyDataRestored = () => window.dispatchEvent(new Event(DATA_RESTORED_EVENT));

export const storeInitials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "U";

/** Auto-lock: idle timer + waktu di latar belakang (visibilitychange).
 *  minutes 0 = tidak pernah kunci otomatis. */
export function useAutoLock(minutes: number, active: boolean, onLock: () => void) {
  const lockRef = useRef(onLock);
  lockRef.current = onLock;
  useEffect(() => {
    if (!active || minutes <= 0) return;
    const limit = minutes * 60_000;
    let last = Date.now();
    let hiddenAt: number | null = null;
    const bump = () => { last = Date.now(); };
    const check = () => {
      const idleSince = hiddenAt ?? last;
      if (Date.now() - idleSince >= limit) lockRef.current();
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else { check(); hiddenAt = null; last = Date.now(); }
    };
    const events = ["pointerdown", "keydown", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    document.addEventListener("visibilitychange", onVis);
    const t = setInterval(check, 5_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      document.removeEventListener("visibilitychange", onVis);
      clearInterval(t);
    };
  }, [minutes, active]);
}

/* ------------------------------------------------------------------ */
/* PIN pad primitives                                                  */
/* ------------------------------------------------------------------ */

export function PinDots({ filled, error }: { filled: number; error?: boolean }) {
  return (
    <div className="flex items-center justify-center gap-3" role="img"
      aria-label={`${filled} dari 6 digit PIN terisi`}>
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} aria-hidden
          className={`h-3.5 w-3.5 rounded-full border-2 transition-all ${
            i < filled
              ? error ? "border-rose-500 bg-rose-500" : "border-emerald-600 bg-emerald-600 scale-110"
              : "border-slate-300 bg-transparent dark:border-zinc-600"}`} />
      ))}
    </div>
  );
}

export function PinKeypad({ onDigit, onBackspace, disabled }: {
  onDigit: (d: string) => void; onBackspace: () => void; disabled?: boolean;
}) {
  const btn = "flex h-16 items-center justify-center rounded-2xl border border-slate-200 bg-white text-[24px] font-semibold tabular-nums shadow-sm transition active:scale-[0.96] active:bg-emerald-600/10 disabled:opacity-40 dark:border-zinc-800 dark:bg-zinc-900";
  return (
    <div className="mx-auto grid w-full max-w-[300px] grid-cols-3 gap-2.5" role="group" aria-label="Keypad PIN">
      {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
        <button key={d} disabled={disabled} onClick={() => onDigit(d)} className={btn}
          aria-label={`Angka ${d}`}>{d}</button>
      ))}
      <span aria-hidden />
      <button disabled={disabled} onClick={() => onDigit("0")} className={btn} aria-label="Angka 0">0</button>
      <button disabled={disabled} onClick={onBackspace} aria-label="Hapus digit terakhir"
        className={`${btn} text-slate-500 dark:text-zinc-400`}>
        <Icon name="arrowLeft" size={24} />
      </button>
    </div>
  );
}

/** One PIN entry screen: header slot, title, dots, message, keypad, footer.
 *  Digits live here; parent bumps resetNonce to clear after a result. */
export function PinPadScreen({ header, title, subtitle, error, info, disabled,
  resetNonce = 0, onComplete, footer }: {
  header?: React.ReactNode;
  title: string; subtitle?: string;
  error?: string; info?: string; disabled?: boolean;
  resetNonce?: number;
  onComplete: (pin: string) => void;
  footer?: React.ReactNode;
}) {
  const [digits, setDigits] = useState("");
  const digitsRef = useRef("");
  const doneRef = useRef(false);
  useEffect(() => {
    digitsRef.current = ""; setDigits(""); doneRef.current = false;
  }, [resetNonce]);

  // No side effects inside state updaters: StrictMode may double-invoke
  // them, which would submit the PIN twice.
  const press = useCallback((d: string) => {
    if (disabled || doneRef.current || digitsRef.current.length >= 6) return;
    const next = digitsRef.current + d;
    digitsRef.current = next;
    setDigits(next);
    if (next.length === 6) {
      doneRef.current = true;
      setTimeout(() => onComplete(next), 140);
    }
  }, [disabled, onComplete]);
  const back = useCallback(() => {
    if (disabled || doneRef.current) return;
    digitsRef.current = digitsRef.current.slice(0, -1);
    setDigits(digitsRef.current);
  }, [disabled]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") back();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press, back]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {header}
      <div className="px-4 text-center">
        <h1 className="text-[20px] leading-6 font-bold tracking-tight">{title}</h1>
        {subtitle && (
          <p className="mx-auto mt-1 max-w-[300px] text-[13px] leading-5 text-slate-500 dark:text-zinc-400">{subtitle}</p>
        )}
      </div>
      <div className="pt-5 pb-2"><PinDots filled={digits.length} error={!!error} /></div>
      <div className="flex min-h-11 flex-col items-center justify-start gap-0.5 px-4 text-center" aria-live="polite">
        {error && <p role="alert" className="text-[13px] leading-5 font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        {info && <p className="num text-[13px] leading-5 font-medium text-amber-700 dark:text-amber-400">{info}</p>}
      </div>
      <div className="px-4">
        <PinKeypad onDigit={press} onBackspace={back} disabled={disabled} />
      </div>
      {footer && <div className="mt-auto px-4 pt-4">{footer}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Kode pemulihan sekali tampil                                        */
/* ------------------------------------------------------------------ */

export function RecoveryCodeView({ code, title = "Simpan Kode Pemulihan",
  showHelpToggle = false, onDone, doneLabel = "Masuk ke Beranda" }: {
  code: string; title?: string; showHelpToggle?: boolean;
  onDone: () => void; doneLabel?: string;
}) {
  const [saved, setSaved] = useState(false);
  const [help, setHelp] = useState(true); // default ON (DESIGN.md §4)
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  const toggleHelp = async (v: boolean) => {
    setHelp(v); setError("");
    try { await apiS8.auth.setRecoveryHelpEnabled(v); }
    catch (e) { setHelp(!v); setError(errMsg(e)); }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setCopied(true); }
    catch { setError("Tidak bisa menyalin otomatis — catat kodenya manual."); }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4">
      <div className="flex flex-col items-center pt-8 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-3xl bg-emerald-600 text-white shadow-lg shadow-emerald-600/30">
          <Icon name="shield" size={30} />
        </span>
        <h1 className="mt-3 text-[20px] leading-6 font-bold tracking-tight">{title}</h1>
        <p className="mt-1 max-w-[310px] text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
          Kode ini jalan masuk kalau PIN lupa. <strong className="text-slate-700 dark:text-zinc-200">
          Hanya tampil sekali ini</strong> — setelah layar ini ditutup, kode tidak bisa dilihat lagi,
          termasuk oleh pembuat aplikasi.
        </p>
      </div>

      <section className="card mt-5 px-4 py-4 text-center" aria-label="Kode pemulihan">
        <p className="font-mono text-[26px] font-bold tracking-[0.08em] break-all select-all">{code}</p>
        <div className="mt-3 flex gap-2.5">
          <button onClick={copy} className="btn-outline flex flex-1 items-center justify-center gap-2 text-[14px]">
            <Icon name="copy" size={17} /> {copied ? "Tersalin" : "Salin Kode"}
          </button>
          <button onClick={() => void downloadTextFile("kode-pemulihan-usahaku.txt",
              `Kode Pemulihan UsahaKu\n${code}\nSimpan di tempat aman. Kode ini hanya tampil sekali di aplikasi.\n`)
              .catch(() => setError("File kode tidak bisa dibuat di perangkat ini."))}
            className="btn-outline flex flex-1 items-center justify-center gap-2 text-[14px]">
            <Icon name="backup" size={17} /> Simpan File
          </button>
        </div>
        <p className="mt-2.5 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
          Catat di kertas atau simpan di tempat aman di luar HP ini.
          Jangan kirim kode ini ke siapa pun.
        </p>
      </section>

      {showHelpToggle && (
        <section className="card mt-3 px-4 py-2">
          <Toggle checked={help} onChange={(v) => void toggleHelp(v)}
            label="Bantuan Pemulihan"
            hint="Kalau PIN dan kode pemulihan sama-sama hilang, admin bisa membantu membuka lewat file permintaan. Tanpa data usaha. Bisa dimatikan kapan saja di Keamanan." />
        </section>
      )}

      <label className="mt-4 flex min-h-11 cursor-pointer items-start gap-3 px-1">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)}
          className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-600" />
        <span className="text-[14px] leading-5 font-medium">
          Kode pemulihan sudah saya simpan di tempat aman
        </span>
      </label>
      {error && <p role="alert" className="px-1 pt-1 text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}

      <div className="mt-auto pt-4 pb-2">
        <button disabled={!saved} onClick={onDone}
          className="btn-primary flex w-full items-center justify-center text-[15px]">
          {doneLabel}
        </button>
        {!saved && (
          <p className="pt-2 text-center text-[12px] text-slate-500 dark:text-zinc-400">
            Centang dulu kotak di atas untuk lanjut.
          </p>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Buat PIN baru: buat -> konfirmasi -> kode pemulihan                 */
/* ------------------------------------------------------------------ */

export function BuatPinFlow({ title = "Buat PIN 6 Digit", subtitle,
  submitPin, showHelpToggle = false, onDone, onCancel, doneLabel }: {
  title?: string; subtitle?: string;
  submitPin: (pin: string, confirmPin: string) => Promise<{ recovery_code: string }>;
  showHelpToggle?: boolean;
  onDone: () => void; onCancel?: () => void; doneLabel?: string;
}) {
  const [step, setStep] = useState<"buat" | "konfirmasi" | "kode">("buat");
  const [first, setFirst] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);

  const onFirst = (pin: string) => {
    const weak = weakPinReason(pin);
    if (weak) { setError(weak); setNonce((n) => n + 1); return; }
    setFirst(pin); setError(""); setStep("konfirmasi"); setNonce((n) => n + 1);
  };
  const onConfirm = async (pin: string) => {
    if (pin !== first) {
      setError("Konfirmasi tidak sama dengan PIN pertama. Ketik ulang PIN yang sama persis.");
      setNonce((n) => n + 1);
      return;
    }
    setBusy(true); setError("");
    try {
      const r = await submitPin(first, pin);
      setCode(r.recovery_code);
      setStep("kode");
    } catch (e) {
      setError(errMsg(e));
      setStep("buat"); setFirst("");
      setNonce((n) => n + 1);
    } finally { setBusy(false); }
  };

  if (step === "kode") {
    return <RecoveryCodeView code={code} showHelpToggle={showHelpToggle}
      onDone={onDone} doneLabel={doneLabel} />;
  }
  return (
    <PinPadScreen
      key={step}
      title={step === "buat" ? title : "Konfirmasi PIN"}
      subtitle={step === "buat"
        ? subtitle ?? "PIN ini mengunci aplikasi dan melindungi file backup. Hindari angka berurutan atau berulang."
        : "Ketik PIN yang sama sekali lagi."}
      error={error} disabled={busy} resetNonce={nonce}
      onComplete={(pin) => { if (step === "buat") onFirst(pin); else void onConfirm(pin); }}
      footer={onCancel && (
        <button onClick={onCancel} disabled={busy}
          className="btn-outline flex w-full items-center justify-center text-[14px]">Batal</button>
      )}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Layar kunci                                                         */
/* ------------------------------------------------------------------ */

type LockMode = "pin" | "lupa" | "kode" | "bantuan" | "pin-baru";

export function LockScreen({ storeName, ownerName, status, onUnlocked, onToast }: {
  storeName: string; ownerName: string; status: AuthStatus;
  onUnlocked: () => void; onToast: (m: string) => void;
}) {
  const [mode, setMode] = useState<LockMode>("pin");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(
    status.failed_attempts > 0 ? status.attempts_remaining : null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(status.locked_until_epoch);
  const [now, setNow] = useState(Date.now());
  const [helpEnabled, setHelpEnabled] = useState(status.recovery_help_enabled);
  const [fingerprintEnabled, setFingerprintEnabled] = useState(status.fingerprint_enabled);
  const [bio, setBio] = useState<BiometricAvailability | null>(null);
  const [bioBusy, setBioBusy] = useState(false);
  const bioPromptedRef = useRef(false);
  const [resetSubmit, setResetSubmit] = useState<
    ((pin: string, confirm: string) => Promise<{ recovery_code: string }>) | null>(null);

  const lockoutLeft = lockedUntil ? Math.max(0, lockedUntil - Math.floor(now / 1000)) : 0;
  useEffect(() => {
    if (!lockedUntil) return;
    setNow(Date.now()); // first countdown render must not use mount time
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [lockedUntil]);
  useEffect(() => {
    if (lockedUntil && lockoutLeft === 0) {
      setLockedUntil(null); setAttemptsLeft(null); setError("");
      setInfo("Bisa coba PIN lagi sekarang.");
    }
  }, [lockedUntil, lockoutLeft]);

  // Fresh status on mount: lockout/attempts survive restart (core-side).
  useEffect(() => {
    apiS8.auth.status().then((s) => {
      setLockedUntil(s.locked_until_epoch);
      setHelpEnabled(s.recovery_help_enabled);
      setFingerprintEnabled(s.fingerprint_enabled);
      if (s.failed_attempts > 0) setAttemptsLeft(s.attempts_remaining);
    }).catch(() => { /* status prop already shown */ });
  }, []);

  // Sidik jari: cek hardware hanya bila toggle Keamanan aktif.
  useEffect(() => {
    if (!fingerprintEnabled) { setBio(null); return; }
    let live = true;
    void checkBiometric().then((b) => { if (live) setBio(b); });
    return () => { live = false; };
  }, [fingerprintEnabled]);

  const unlockWithBiometric = useCallback(async () => {
    if (bioBusy) return;
    setBioBusy(true); setError("");
    try {
      await authenticateBiometric("Buka kunci UsahaKu");
      onUnlocked();
    } catch (e) {
      // Gagal/batal: tetap di layar PIN, alasan jujur, PIN selalu jalan.
      setInfo(errMsg(e));
    } finally {
      setBioBusy(false);
    }
  }, [bioBusy, onUnlocked]);

  // Prompt otomatis sekali saat layar kunci tampil (bukan saat lockout
  // PIN — saat lockout tombol tetap ada untuk ditekan manual, karena
  // biometrik punya batas percobaan sendiri dari OS).
  useEffect(() => {
    if (mode !== "pin" || bioPromptedRef.current) return;
    if (!fingerprintEnabled || !bio?.available || lockoutLeft > 0) return;
    bioPromptedRef.current = true;
    void unlockWithBiometric();
  }, [mode, fingerprintEnabled, bio, lockoutLeft, unlockWithBiometric]);

  const verify = async (pin: string) => {
    setBusy(true); setError(""); setInfo("");
    try {
      const r = await apiS8.auth.verifyPin(pin);
      if (r.ok) { onUnlocked(); return; }
      setNonce((n) => n + 1);
      if (r.lockout_seconds_remaining > 0) {
        setLockedUntil(r.locked_until_epoch
          ?? Math.floor(Date.now() / 1000) + r.lockout_seconds_remaining);
        setAttemptsLeft(null);
        setError("PIN salah 5 kali. Aplikasi dikunci sementara.");
      } else {
        setAttemptsLeft(r.attempts_remaining);
        setError(`PIN salah. Sisa percobaan: ${r.attempts_remaining} kali lagi sebelum dikunci sementara.`);
      }
    } catch (e) {
      setError(errMsg(e)); setNonce((n) => n + 1);
    } finally { setBusy(false); }
  };

  const shell = (children: React.ReactNode) => (
    <div className="pt-safe pb-safe mx-auto flex h-full max-w-md flex-col overflow-y-auto">
      {!isNative && (
        <div className="flex justify-center pt-3">
          <SoftBadge tone="amber">Pratinjau browser — PIN contoh tersimpan di browser ini</SoftBadge>
        </div>
      )}
      {children}
    </div>
  );

  if (mode === "pin-baru" && resetSubmit) {
    return shell(
      <div className="flex min-h-0 flex-1 flex-col pt-6">
        <BuatPinFlow title="Buat PIN Baru" submitPin={resetSubmit}
          subtitle="PIN lama diganti. Kode pemulihan baru akan tampil sekali setelah ini."
          doneLabel="Masuk ke Beranda"
          onCancel={() => { setMode("lupa"); setResetSubmit(null); }}
          onDone={() => { onToast("PIN baru aktif"); onUnlocked(); }} />
      </div>,
    );
  }
  if (mode === "lupa") {
    return shell(
      <LupaPinChoices helpEnabled={helpEnabled}
        onBack={() => setMode("pin")}
        onKode={() => setMode("kode")}
        onBantuan={() => setMode("bantuan")} />,
    );
  }
  if (mode === "kode") {
    return shell(
      <KodePemulihanForm onBack={() => setMode("lupa")}
        onCode={(code) => {
          setResetSubmit(() => (pin: string, confirm: string) =>
            apiS8.auth.resetPinWithRecoveryCode(code, pin, confirm));
          setMode("pin-baru");
        }} />,
    );
  }
  if (mode === "bantuan") {
    return shell(
      <BantuanPemulihanForm onBack={() => setMode("lupa")} onToast={onToast}
        onToken={(token) => {
          setResetSubmit(() => (pin: string, confirm: string) =>
            apiS8.auth.resetPinWithResetToken(token, pin, confirm));
          setMode("pin-baru");
        }} />,
    );
  }

  const mm = Math.floor(lockoutLeft / 60);
  const ss = String(lockoutLeft % 60).padStart(2, "0");
  return shell(
    <div className="flex min-h-0 flex-1 flex-col pt-6">
      <PinPadScreen
        header={(
          <div className="flex flex-col items-center pb-4 text-center">
            <span aria-hidden className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-600 text-[22px] font-bold text-white shadow-lg shadow-emerald-600/30">
              {storeInitials(storeName)}
            </span>
            <p className="mt-2.5 max-w-[300px] truncate text-[16px] font-bold">{storeName}</p>
            {ownerName && (
              <p className="text-[13px] text-slate-500 dark:text-zinc-400">{ownerName}</p>
            )}
          </div>
        )}
        title="Masukkan PIN"
        error={error}
        info={lockoutLeft > 0
          ? `Terkunci sementara — coba lagi dalam ${mm}:${ss}`
          : info || (attemptsLeft !== null && !error
              ? `Sisa percobaan: ${attemptsLeft} kali` : "")}
        disabled={busy || lockoutLeft > 0}
        resetNonce={nonce}
        onComplete={(pin) => void verify(pin)}
        footer={(
          <div className="space-y-2.5 pb-2">
            {fingerprintEnabled && bio?.available && (
              <button onClick={() => void unlockWithBiometric()} disabled={bioBusy || busy}
                className="btn-outline flex w-full items-center justify-center gap-2 text-[14px] disabled:opacity-50">
                <Icon name="shield" size={18} />
                {bioBusy ? "Menunggu sidik jari…" : `Buka dengan ${bio.label}`}
              </button>
            )}
            {fingerprintEnabled && bio && !bio.available && (
              <p className="px-1 text-center text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                Sidik jari sedang tidak bisa dipakai di HP ini — masuk dengan PIN.
              </p>
            )}
            <button onClick={() => { setMode("lupa"); setError(""); setInfo(""); }}
              className="flex min-h-11 w-full items-center justify-center text-[14px] font-semibold text-emerald-700 dark:text-emerald-400">
              Lupa PIN?
            </button>
          </div>
        )}
      />
    </div>,
  );
}

function LupaPinChoices({ helpEnabled, onBack, onKode, onBantuan }: {
  helpEnabled: boolean; onBack: () => void; onKode: () => void; onBantuan: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col px-4 pt-6">
      <h1 className="text-[20px] leading-6 font-bold tracking-tight">Lupa PIN</h1>
      <p className="mt-1 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
        Data usaha tetap aman. Pilih jalan masuk kembali:
      </p>
      <div className="mt-4 space-y-3">
        <button onClick={onKode}
          className="card flex w-full items-center gap-3 px-4 py-4 text-left transition active:scale-[0.99]">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
            <Icon name="shield" size={22} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">Pakai Kode Pemulihan</span>
            <span className="block text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
              Kode yang kamu simpan saat pertama membuat PIN.
            </span>
          </span>
          <Icon name="chevronRight" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
        </button>
        <button onClick={onBantuan} disabled={!helpEnabled}
          className="card flex w-full items-center gap-3 px-4 py-4 text-left transition active:scale-[0.99] disabled:opacity-50">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
            <Icon name="message" size={22} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">Minta Bantuan Admin</span>
            <span className="block text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
              {helpEnabled
                ? "Buat file permintaan, kirim ke admin, terima token reset."
                : "Bantuan Pemulihan dimatikan di Pengaturan → Keamanan."}
            </span>
          </span>
          <Icon name="chevronRight" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
        </button>
      </div>
      <div className="mt-auto pt-4 pb-2">
        <button onClick={onBack} className="btn-outline flex w-full items-center justify-center text-[14px]">
          Kembali ke PIN
        </button>
      </div>
    </div>
  );
}

function KodePemulihanForm({ onBack, onCode }: {
  onBack: () => void; onCode: (code: string) => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  return (
    <div className="flex min-h-0 flex-1 flex-col px-4 pt-6">
      <h1 className="text-[20px] leading-6 font-bold tracking-tight">Kode Pemulihan</h1>
      <p className="mt-1 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
        Ketik kode yang kamu simpan. Huruf kecil dan tanpa tanda strip juga diterima.
        Setelah ini kamu membuat PIN baru dan menerima kode pemulihan baru.
      </p>
      <form className="card mt-4 space-y-3.5 px-4 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.replace(/[^A-Za-z0-9]/g, "").length < 8)
            return setError("Kode pemulihan belum lengkap. Periksa lagi catatannya.");
          onCode(code.trim());
        }}>
        <label className="block">
          <span className="mb-1 block text-[13px] font-semibold">Kode pemulihan</span>
          <input className="input font-mono tracking-wider uppercase" autoFocus
            value={code} onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="XXXX-XXXX-XXXX" autoComplete="off" autoCapitalize="characters" />
        </label>
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button type="submit" className="btn-primary flex w-full items-center justify-center text-[15px]">
          Lanjut Buat PIN Baru
        </button>
      </form>
      <div className="mt-auto pt-4 pb-2">
        <button onClick={onBack} className="btn-outline flex w-full items-center justify-center text-[14px]">
          Kembali
        </button>
      </div>
    </div>
  );
}

function BantuanPemulihanForm({ onBack, onToken, onToast }: {
  onBack: () => void; onToken: (token: string) => void; onToast: (m: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [requestName, setRequestName] = useState("");
  const [token, setToken] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const buatFile = async () => {
    setBusy(true); setError("");
    try {
      const f = await apiS8.auth.createRecoveryRequest();
      const how = await downloadTextFile(f.filename, f.content);
      setRequestName(f.filename);
      onToast(how === "share" ? "File permintaan siap dikirim" : "File permintaan terunduh");
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError")) setError(errMsg(e));
    } finally { setBusy(false); }
  };
  const pickToken = async (file: File | undefined) => {
    if (!file) return;
    try { setToken(await readFileAsText(file)); setError(""); }
    catch (e) { setError(errMsg(e)); }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col px-4 pt-6">
      <h1 className="text-[20px] leading-6 font-bold tracking-tight">Minta Bantuan Admin</h1>
      <ol className="mt-3 space-y-3 text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
        <li className="card px-4 py-3.5">
          <p className="text-[14px] font-semibold text-slate-900 dark:text-zinc-50">1. Buat file permintaan</p>
          <p className="mt-0.5">File <span className="font-mono">.usahaku-recovery</span> tidak berisi
            data usaha — hanya penanda perangkat ini.</p>
          <button onClick={() => void buatFile()} disabled={busy}
            className="btn-primary mt-2.5 flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="backup" size={18} />
            {busy ? "Membuat…" : requestName ? "Buat Ulang File Permintaan" : "Buat & Simpan File Permintaan"}
          </button>
          {requestName && (
            <p className="num mt-2 break-all text-[12px] text-emerald-700 dark:text-emerald-400">{requestName}</p>
          )}
        </li>
        <li className="card px-4 py-3.5">
          <p className="text-[14px] font-semibold text-slate-900 dark:text-zinc-50">2. Kirim ke admin lewat WhatsApp</p>
          <p className="mt-0.5">Kirim file itu ke admin UsahaKu lewat WhatsApp dan sebutkan nama
            toko serta nama pemilik. Admin memeriksa identitas, lalu mengirim balik file token
            <span className="font-mono"> .usahaku-reset</span> yang hanya berlaku untuk HP ini,
            sekali pakai, kedaluwarsa 24 jam.</p>
        </li>
        <li className="card px-4 py-3.5">
          <p className="text-[14px] font-semibold text-slate-900 dark:text-zinc-50">3. Masukkan token dari admin</p>
          <input ref={fileRef} type="file" accept=".usahaku-reset,.txt,text/plain" className="hidden"
            onChange={(e) => void pickToken(e.target.files?.[0])} />
          <button onClick={() => fileRef.current?.click()}
            className="btn-outline mt-2.5 flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="clipboard" size={18} /> Pilih File .usahaku-reset
          </button>
          <label className="mt-3 block">
            <span className="mb-1 block text-[13px] font-semibold">atau tempel isi token</span>
            <textarea className="input min-h-20 py-2.5 font-mono text-[13px]" value={token}
              onChange={(e) => setToken(e.target.value)} placeholder="Tempel teks token di sini" />
          </label>
          {!isNative && (
            <div className="mt-2.5">
              <WarnBox>Pratinjau browser: token asli dari admin tidak ada. Pakai token contoh
                untuk mencoba alurnya.</WarnBox>
              <button onClick={() => setToken(MOCK_RESET_TOKEN_HINT)}
                className="mt-2 flex min-h-11 w-full items-center justify-center text-[13px] font-semibold text-emerald-700 dark:text-emerald-400">
                Isi token contoh pratinjau
              </button>
            </div>
          )}
        </li>
      </ol>
      {error && <p role="alert" className="pt-3 text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="mt-auto space-y-2.5 pt-4 pb-2">
        <button disabled={!token.trim()}
          onClick={() => onToken(token.trim())}
          className="btn-primary flex w-full items-center justify-center text-[15px]">
          Lanjut Buat PIN Baru
        </button>
        <button onClick={onBack} className="btn-outline flex w-full items-center justify-center text-[14px]">
          Kembali
        </button>
      </div>
    </div>
  );
}
