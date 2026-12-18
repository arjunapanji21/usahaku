import { useCallback, useEffect, useState } from "react";
import { errMsg, isNative } from "../lib/api";
import { apiS8, weakPinReason, type AuthStatus } from "../lib/api-s8";
import {
  authenticateBiometric, checkBiometric, type BiometricAvailability,
} from "../lib/biometric";
import { Icon } from "../components/icons";
import {
  BackRow, ErrorBox, Loading, SectionTitle, Sheet, SoftBadge, Toggle,
} from "../components/ui";
import { BuatPinFlow, PinPadScreen, RecoveryCodeView, requestLockApp } from "./kunci";

/** Pengaturan → Keamanan (DESIGN.md §4). Exported for parent to route:
 *  <KeamananScreen onBack onToast onLockNow? /> — onLockNow defaults to
 *  requestLockApp() event that App's lock gate listens to. */

const AUTO_LOCK_OPTIONS: { minutes: number; label: string }[] = [
  { minutes: 1, label: "1 menit" },
  { minutes: 5, label: "5 menit" },
  { minutes: 15, label: "15 menit" },
  { minutes: 30, label: "30 menit" },
  { minutes: 0, label: "Tidak dikunci otomatis" },
];

export function KeamananScreen({ onBack, onToast, onLockNow }: {
  onBack: () => void; onToast: (m: string) => void; onLockNow?: () => void;
}) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState<null | "ubah-pin" | "kode-baru" | "buat-pin">(null);
  // Ketersediaan hardware sidik jari (null = sedang diperiksa).
  const [bio, setBio] = useState<BiometricAvailability | null>(null);
  const [bioBusy, setBioBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void checkBiometric().then((b) => { if (live) setBio(b); });
    return () => { live = false; };
  }, []);

  const load = useCallback(() => {
    setError("");
    apiS8.auth.status().then(setStatus).catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(load, [load]);

  /** Toggle sidik jari: mengaktifkan hanya bila hardware tersedia DAN
   *  satu prompt biometrik berhasil (bukti enrollment jalan). Gagal =
   *  toggle tidak berubah, alasan jujur via toast. PIN selalu fallback. */
  const toggleFingerprint = async (v: boolean) => {
    if (bioBusy) return;
    if (!v) {
      await patch(() => apiS8.auth.setFingerprintEnabled(false), "Sidik jari dimatikan");
      return;
    }
    setBioBusy(true);
    try {
      const avail = await checkBiometric();
      setBio(avail);
      if (!avail.available) {
        onToast(avail.reason ?? "Sidik jari tidak tersedia di HP ini. Masuk tetap dengan PIN.");
        load();
        return;
      }
      await authenticateBiometric("Aktifkan sidik jari untuk membuka UsahaKu");
      await apiS8.auth.setFingerprintEnabled(true);
      onToast("Sidik jari aktif — layar kunci bisa dibuka dengan sidik jari, PIN tetap bisa dipakai");
      load();
    } catch (e) {
      onToast(errMsg(e));
      load();
    } finally {
      setBioBusy(false);
    }
  };

  const patch = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); onToast(ok); load(); }
    catch (e) { onToast(errMsg(e)); load(); }
  };

  return (
    <>
      <BackRow title="Keamanan" onBack={onBack} />
      {!isNative && (
        <div><SoftBadge tone="amber">Pratinjau browser — PIN contoh di browser ini</SoftBadge></div>
      )}
      {error && !status && <ErrorBox message={error} onRetry={load} />}
      {!status && !error && <Loading label="Memuat pengaturan keamanan…" />}

      {status && !status.pin_set && (
        <section className="card px-4 py-4">
          <SectionTitle>PIN Belum Dibuat</SectionTitle>
          <p className="mt-1.5 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
            Tanpa PIN, siapa pun yang membuka aplikasi di HP ini bisa melihat
            catatan usaha. Buat PIN 6 digit sekarang.
          </p>
          <button onClick={() => setSheet("buat-pin")}
            className="btn-primary mt-3 flex w-full items-center justify-center gap-2 text-[15px]">
            <Icon name="lock" size={18} /> Buat PIN
          </button>
        </section>
      )}

      {status?.pin_set && (
        <>
          <section className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800">
            <button onClick={() => setSheet("ubah-pin")}
              className="flex min-h-[52px] w-full items-center gap-3 px-3.5 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
              <RowIcon name="lock" />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] leading-5 font-medium">Ubah PIN</span>
                <span className="block text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                  Perlu PIN lama
                </span>
              </span>
              <Icon name="chevronRight" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
            </button>
            <button onClick={() => setSheet("kode-baru")}
              className="flex min-h-[52px] w-full items-center gap-3 px-3.5 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
              <RowIcon name="shield" />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] leading-5 font-medium">Buat Ulang Kode Pemulihan</span>
                <span className="block text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                  {status.recovery_code_set
                    ? "Kode lama langsung tidak berlaku"
                    : "Belum ada kode pemulihan tersimpan"}
                </span>
              </span>
              <Icon name="chevronRight" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
            </button>
          </section>

          <section className="card px-4 py-2">
            <Toggle checked={status.fingerprint_enabled}
              onChange={(v) => void toggleFingerprint(v)}
              label={bio && bio.label !== "Sidik jari" ? `Biometrik (${bio.label})` : "Sidik Jari"}
              hint={bioBusy
                ? "Memeriksa sidik jari… sentuh sensor bila diminta HP."
                : bio === null
                  ? "Memeriksa pembaca sidik jari HP ini…"
                  : bio.available
                    ? "Buka layar kunci dengan sidik jari HP ini. PIN tetap bisa dipakai kapan saja, dan tidak ada PIN yang disimpan untuk sidik jari."
                    : status.fingerprint_enabled
                      ? `Sedang tidak bisa dipakai: ${bio.reason ?? "tidak tersedia di HP ini."} Masuk dengan PIN, atau matikan pilihan ini.`
                      : (bio.reason ?? "Tidak tersedia di HP ini. Masuk tetap dengan PIN.")} />
            <div className="border-t border-slate-100 dark:border-zinc-800">
              <Toggle checked={status.recovery_help_enabled}
                onChange={(v) => void patch(() => apiS8.auth.setRecoveryHelpEnabled(v),
                  v ? "Bantuan Pemulihan aktif" : "Bantuan Pemulihan dimatikan")}
                label="Bantuan Pemulihan"
                hint="Kalau PIN dan kode pemulihan hilang, admin bisa membantu membuka lewat file permintaan tanpa data usaha. Matikan hanya kalau kamu yakin kode pemulihan tersimpan aman." />
            </div>
          </section>

          <section className="card px-4 py-3.5">
            <SectionTitle>Kunci Otomatis</SectionTitle>
            <p className="mt-1 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
              Aplikasi mengunci sendiri setelah tidak dipakai selama:
            </p>
            <div className="mt-2.5 space-y-2" role="radiogroup" aria-label="Kunci otomatis">
              {AUTO_LOCK_OPTIONS.map((o) => (
                <button key={o.minutes} role="radio"
                  aria-checked={status.auto_lock_minutes === o.minutes}
                  onClick={() => void patch(() => apiS8.auth.setAutoLockMinutes(o.minutes),
                    o.minutes === 0 ? "Kunci otomatis dimatikan" : `Kunci otomatis ${o.label}`)}
                  className={`${status.auto_lock_minutes === o.minutes ? "btn-primary" : "btn-outline"} flex w-full items-center justify-between text-[14px]`}>
                  {o.label}
                  {status.auto_lock_minutes === o.minutes && <Icon name="check" size={18} />}
                </button>
              ))}
            </div>
          </section>

          <section className="card px-4 py-3.5">
            <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
              PIN adalah kunci aplikasi dan pelindung file backup. PIN bukan
              enkripsi penuh database di versi ini — jaga HP dan kode pemulihanmu.
            </p>
            <button onClick={() => (onLockNow ?? requestLockApp)()}
              className="btn-outline mt-3 flex w-full items-center justify-center gap-2 text-[14px]">
              <Icon name="lock" size={18} /> Kunci Aplikasi Sekarang
            </button>
          </section>
        </>
      )}

      {sheet === "ubah-pin" && (
        <Sheet title="Ubah PIN" onClose={() => setSheet(null)}>
          <UbahPinFlow onDone={() => { setSheet(null); onToast("PIN berhasil diubah"); load(); }} />
        </Sheet>
      )}
      {sheet === "kode-baru" && (
        <Sheet title="Buat Ulang Kode Pemulihan" onClose={() => setSheet(null)}>
          <KodeBaruFlow onDone={() => { setSheet(null); onToast("Kode pemulihan baru aktif"); load(); }} />
        </Sheet>
      )}
      {sheet === "buat-pin" && (
        <Sheet title="Buat PIN" onClose={() => setSheet(null)}>
          <div className="flex min-h-[520px] flex-col">
            <BuatPinFlow showHelpToggle
              submitPin={(pin, confirm) => apiS8.auth.setPin(pin, confirm)}
              onCancel={() => setSheet(null)}
              onDone={() => { setSheet(null); onToast("PIN aktif"); load(); }} />
          </div>
        </Sheet>
      )}
    </>
  );
}

function RowIcon({ name }: { name: "lock" | "shield" }) {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
      <Icon name={name} size={19} />
    </span>
  );
}

function UbahPinFlow({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<"lama" | "baru" | "konfirmasi">("lama");
  const [oldPin, setOldPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);

  const titles = { lama: "PIN Lama", baru: "PIN Baru", konfirmasi: "Konfirmasi PIN Baru" };
  const onComplete = async (pin: string) => {
    if (step === "lama") { setOldPin(pin); setError(""); setStep("baru"); setNonce((n) => n + 1); return; }
    if (step === "baru") {
      const weak = weakPinReason(pin);
      if (weak) { setError(weak); setNonce((n) => n + 1); return; }
      if (pin === oldPin) {
        setError("PIN baru sama dengan PIN lama. Pilih PIN yang berbeda.");
        setNonce((n) => n + 1); return;
      }
      setNewPin(pin); setError(""); setStep("konfirmasi"); setNonce((n) => n + 1); return;
    }
    if (pin !== newPin) {
      setError("Konfirmasi tidak sama dengan PIN baru. Ketik ulang PIN baru yang sama persis.");
      setNonce((n) => n + 1); return;
    }
    setBusy(true); setError("");
    try { await apiS8.auth.changePin(oldPin, newPin, pin); onDone(); }
    catch (e) {
      setError(errMsg(e)); setStep("lama"); setOldPin(""); setNewPin("");
      setNonce((n) => n + 1);
    } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-[520px] flex-col pt-2">
      <PinPadScreen key={step} title={titles[step]} error={error}
        disabled={busy} resetNonce={nonce}
        subtitle={step === "baru" ? "Hindari angka berurutan atau berulang." : undefined}
        onComplete={(pin) => void onComplete(pin)} />
    </div>
  );
}

function KodeBaruFlow({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);

  if (code) {
    return (
      <div className="flex min-h-[520px] flex-col">
        <RecoveryCodeView code={code} title="Kode Pemulihan Baru"
          doneLabel="Selesai" onDone={onDone} />
      </div>
    );
  }
  return (
    <div className="flex min-h-[520px] flex-col pt-2">
      <PinPadScreen title="Masukkan PIN"
        subtitle="Kode pemulihan lama langsung tidak berlaku setelah kode baru dibuat."
        error={error} disabled={busy} resetNonce={nonce}
        onComplete={(pin) => {
          setBusy(true); setError("");
          apiS8.auth.regenerateRecoveryCode(pin)
            .then((r) => setCode(r.recovery_code))
            .catch((e) => { setError(errMsg(e)); setNonce((n) => n + 1); })
            .finally(() => setBusy(false));
        }} />
    </div>
  );
}
