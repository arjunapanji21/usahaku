import { invoke } from "@tauri-apps/api/core";
import { isNative } from "./api";

/** S8 adapter: PIN + pemulihan + backup terenkripsi.
 *  Second invoke() site beside lib/api.ts (same rule: screens never call
 *  Tauri directly, they use `apiS8.*`). Command/DTO shapes follow the
 *  backend contract in /tmp/usahaku-s789-api.md: invoke args camelCase,
 *  returned fields snake_case, errors are ready-to-show Indonesian.
 *
 *  Browser preview: localStorage mock labelled "pratinjau" by the UI.
 *  It mirrors the core rules (weak PIN rejected, 5 wrong = 30s lockout
 *  doubling to 15 min, recovery code single-show, backup PIN required)
 *  but is NOT real encryption and restore does not replace preview data. */

export interface AuthStatus {
  pin_set: boolean;
  recovery_code_set: boolean;
  fingerprint_enabled: boolean;
  recovery_help_enabled: boolean;
  auto_lock_minutes: number; // 0 = nonaktif
  failed_attempts: number;
  attempts_remaining: number;
  locked_until_epoch: number | null;
  lockout_seconds_remaining: number;
  device_id: string;
}
export interface VerifyPinResult {
  ok: boolean;
  attempts_remaining: number;
  locked_until_epoch: number | null;
  lockout_seconds_remaining: number;
}
export interface RecoveryCodeResult { recovery_code: string }
export interface RecoveryRequestFile { filename: string; content: string }
export interface BackupExport {
  filename: string; base64: string; size_bytes: number; saved_path: string;
}
export interface RestoreInfo {
  schema_version: number;
  created_at_epoch: number;
  store_name: string;
  owner_name: string;
  item_count: number;
  transaction_count: number;
  integrity_ok: boolean;
}
export interface BackupHistoryItem {
  id: number; path: string; schema_version: number; size_bytes: number;
  restore_tested_at: string | null; created_at: string;
}
export interface BackupStatus {
  last_backup_at: string | null;
  reminder_days: number;
  due: boolean;
  backups: BackupHistoryItem[];
}

/** Client-side weak-PIN pre-check so the keypad can explain immediately;
 *  the core re-checks and remains the authority. */
export function weakPinReason(pin: string): string | null {
  if (!/^\d{6}$/.test(pin)) return "PIN harus 6 digit angka";
  if (/^(\d)\1{5}$/.test(pin)) return "PIN terlalu mudah ditebak: angka yang sama berulang. Pilih angka lain.";
  const d = [...pin].map(Number);
  const asc = d.every((n, i) => i === 0 || n === d[i - 1] + 1);
  const desc = d.every((n, i) => i === 0 || n === d[i - 1] - 1);
  if (asc || desc) return "PIN terlalu mudah ditebak: angka berurutan. Pilih angka yang tidak berurutan.";
  if (/^(\d{2})\1{2}$/.test(pin) || /^(\d{3})\1$/.test(pin) || /^(\d)\1(\d)\2(\d)\3$/.test(pin))
    return "PIN terlalu mudah ditebak: pola berulang. Pilih angka lain.";
  if (["123456", "654321", "112233", "121212", "123123", "111222", "000000", "123321"].includes(pin))
    return "PIN terlalu mudah ditebak: pola umum. Pilih angka lain.";
  return null;
}

/* ------------------------------------------------------------------ */
/* Browser-preview mock                                                */
/* ------------------------------------------------------------------ */

const MOCK_KEY = "usahaku-mock-s8-v1";
const MAIN_MOCK_KEY = "usahaku-mock-v1"; // lib/api.ts preview state

interface MockS8 {
  pin: string | null;
  recoveryCode: string | null;
  fingerprint: boolean;
  recoveryHelp: boolean;
  autoLockMinutes: number;
  failed: number;
  lockedUntil: number | null; // epoch ms
  lockoutLevel: number;
  recoveryRequestId: string | null;
  reminderDays: number;
  backups: BackupHistoryItem[];
  nextBackupId: number;
}
const freshMock = (): MockS8 => ({
  pin: null, recoveryCode: null, fingerprint: false, recoveryHelp: true,
  autoLockMinutes: 5, failed: 0, lockedUntil: null, lockoutLevel: 0,
  recoveryRequestId: null, reminderDays: 7, backups: [], nextBackupId: 1,
});

function mainMockProfile(): { owner_name: string; store_name: string } | null {
  try {
    const raw = localStorage.getItem(MAIN_MOCK_KEY);
    const s = raw ? JSON.parse(raw) : null;
    return s?.profile ?? null;
  } catch { return null; }
}
function mainMockCounts(): { items: number; txs: number } {
  try {
    const raw = localStorage.getItem(MAIN_MOCK_KEY);
    const s = raw ? JSON.parse(raw) : null;
    return { items: s?.items?.length ?? 0, txs: s?.txs?.length ?? 0 };
  } catch { return { items: 0, txs: 0 }; }
}

function loadMock(): MockS8 {
  try {
    const raw = localStorage.getItem(MOCK_KEY);
    const s: MockS8 = raw ? { ...freshMock(), ...JSON.parse(raw) } : freshMock();
    // Preview parity with "Hapus Semua Data": no profile = no PIN either.
    if (!mainMockProfile() && s.pin) return freshMock();
    return s;
  } catch { return freshMock(); }
}
function saveMock(s: MockS8) { localStorage.setItem(MOCK_KEY, JSON.stringify(s)); }

const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L
function genRecoveryCode(): string {
  const part = () => Array.from({ length: 4 },
    () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join("");
  return `${part()}-${part()}-${part()}`;
}
const normCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "");

function mockStatus(s: MockS8): AuthStatus {
  const now = Date.now();
  const remain = s.lockedUntil && s.lockedUntil > now
    ? Math.ceil((s.lockedUntil - now) / 1000) : 0;
  return {
    pin_set: !!s.pin,
    recovery_code_set: !!s.recoveryCode,
    fingerprint_enabled: s.fingerprint,
    recovery_help_enabled: s.recoveryHelp,
    auto_lock_minutes: s.autoLockMinutes,
    failed_attempts: s.failed,
    attempts_remaining: Math.max(0, 5 - s.failed),
    locked_until_epoch: remain > 0 && s.lockedUntil ? Math.floor(s.lockedUntil / 1000) : null,
    lockout_seconds_remaining: remain,
    device_id: "pratinjau-browser",
  };
}

function checkNewPin(pin: string, confirmPin: string) {
  const weak = weakPinReason(pin);
  if (weak) throw new Error(weak);
  if (pin !== confirmPin) throw new Error("Konfirmasi PIN tidak sama. Ulangi PIN baru yang sama persis.");
}

/** Demo reset token accepted by the preview mock only (labelled in UI). */
export const MOCK_RESET_TOKEN_HINT = "USHAKU-RESET-DEMO";

const mock = {
  status: () => mockStatus(loadMock()),
  setPin(pin: string, confirmPin: string): RecoveryCodeResult {
    const s = loadMock();
    if (s.pin) throw new Error("PIN sudah dibuat. Ubah PIN lewat Pengaturan → Keamanan.");
    checkNewPin(pin, confirmPin);
    s.pin = pin; s.recoveryCode = genRecoveryCode(); s.failed = 0;
    saveMock(s);
    return { recovery_code: s.recoveryCode };
  },
  verifyPin(pin: string): VerifyPinResult {
    const s = loadMock();
    const st = mockStatus(s);
    if (!s.pin) throw new Error("PIN belum dibuat");
    if (st.lockout_seconds_remaining > 0) {
      return { ok: false, attempts_remaining: 0,
        locked_until_epoch: st.locked_until_epoch,
        lockout_seconds_remaining: st.lockout_seconds_remaining };
    }
    if (pin === s.pin) {
      s.failed = 0; s.lockedUntil = null; s.lockoutLevel = 0; saveMock(s);
      return { ok: true, attempts_remaining: 5, locked_until_epoch: null, lockout_seconds_remaining: 0 };
    }
    s.failed += 1;
    if (s.failed >= 5) {
      const secs = Math.min(30 * 2 ** s.lockoutLevel, 900);
      s.lockoutLevel += 1;
      s.lockedUntil = Date.now() + secs * 1000;
      s.failed = 0;
      saveMock(s);
      return { ok: false, attempts_remaining: 0,
        locked_until_epoch: Math.floor(s.lockedUntil / 1000),
        lockout_seconds_remaining: secs };
    }
    saveMock(s);
    return { ok: false, attempts_remaining: 5 - s.failed,
      locked_until_epoch: null, lockout_seconds_remaining: 0 };
  },
  changePin(oldPin: string, newPin: string, confirmPin: string) {
    const s = loadMock();
    if (!s.pin || oldPin !== s.pin) throw new Error("PIN lama salah");
    checkNewPin(newPin, confirmPin);
    s.pin = newPin; saveMock(s);
    return null;
  },
  regenerate(pin: string): RecoveryCodeResult {
    const s = loadMock();
    if (!s.pin || pin !== s.pin) throw new Error("PIN salah");
    s.recoveryCode = genRecoveryCode(); saveMock(s);
    return { recovery_code: s.recoveryCode };
  },
  resetWithCode(code: string, newPin: string, confirmPin: string): RecoveryCodeResult {
    const s = loadMock();
    if (!s.recoveryCode || normCode(code) !== normCode(s.recoveryCode))
      throw new Error("Kode pemulihan salah. Periksa lagi tulisan kodenya.");
    checkNewPin(newPin, confirmPin);
    s.pin = newPin; s.recoveryCode = genRecoveryCode();
    s.failed = 0; s.lockedUntil = null; s.lockoutLevel = 0; saveMock(s);
    return { recovery_code: s.recoveryCode };
  },
  createRecoveryRequest(): RecoveryRequestFile {
    const s = loadMock();
    if (!s.recoveryHelp)
      throw new Error("Bantuan Pemulihan dimatikan di Pengaturan → Keamanan, jadi file permintaan tidak bisa dibuat.");
    s.recoveryRequestId = `REQ-${Date.now().toString(36).toUpperCase()}`;
    saveMock(s);
    const content = [
      "USHAKU-RECOVERY-REQUEST (pratinjau browser)",
      `request_id: ${s.recoveryRequestId}`,
      "device_id: pratinjau-browser",
      "File ini tidak berisi data usaha.",
    ].join("\n");
    return { filename: `permintaan-pemulihan-${s.recoveryRequestId}.usahaku-recovery`, content };
  },
  resetWithToken(tokenContent: string, newPin: string, confirmPin: string): RecoveryCodeResult {
    const s = loadMock();
    if (!tokenContent.includes(MOCK_RESET_TOKEN_HINT))
      throw new Error("Token reset tidak dikenali. Pastikan file/teks token dari admin yang dimasukkan.");
    checkNewPin(newPin, confirmPin);
    s.pin = newPin; s.recoveryCode = genRecoveryCode();
    s.failed = 0; s.lockedUntil = null; s.lockoutLevel = 0; saveMock(s);
    return { recovery_code: s.recoveryCode };
  },
  exportBackup(pin: string): BackupExport {
    if (!/^\d{6,}$/.test(pin)) throw new Error("PIN backup wajib minimal 6 digit angka.");
    const weak = pin.length === 6 ? weakPinReason(pin) : null;
    if (weak) throw new Error(`PIN backup ditolak. ${weak}`);
    const s = loadMock();
    const profile = mainMockProfile();
    const counts = mainMockCounts();
    const payload = {
      usahaku_backup_pratinjau: true, schema_version: 1,
      created_at_epoch: Math.floor(Date.now() / 1000),
      pin_check: btoa(`pin:${pin}`),
      store_name: profile?.store_name ?? "", owner_name: profile?.owner_name ?? "",
      item_count: counts.items, transaction_count: counts.txs,
    };
    const base64 = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = `usahaku-backup-${stamp}.usahaku`;
    const size = Math.floor(base64.length * 3 / 4);
    s.backups.unshift({
      id: s.nextBackupId++, path: `pratinjau/${filename}`, schema_version: 1,
      size_bytes: size, restore_tested_at: null,
      created_at: new Date().toISOString(),
    });
    saveMock(s);
    return { filename, base64, size_bytes: size, saved_path: "" };
  },
  readBackup(base64: string, pin: string): RestoreInfo {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(decodeURIComponent(escape(atob(base64.replace(/\s/g, "")))));
    } catch {
      throw new Error("File backup rusak atau bukan file .usahaku yang benar.");
    }
    if (!payload.usahaku_backup_pratinjau)
      throw new Error("File ini bukan backup UsahaKu pratinjau. Di aplikasi HP, file .usahaku asli yang dipakai.");
    if (payload.pin_check !== btoa(`pin:${pin}`))
      throw new Error("PIN backup salah. Data aktif tidak berubah.");
    return {
      schema_version: Number(payload.schema_version ?? 1),
      created_at_epoch: Number(payload.created_at_epoch ?? 0),
      store_name: String(payload.store_name ?? ""),
      owner_name: String(payload.owner_name ?? ""),
      item_count: Number(payload.item_count ?? 0),
      transaction_count: Number(payload.transaction_count ?? 0),
      integrity_ok: true,
    };
  },
  backupStatus(): BackupStatus {
    const s = loadMock();
    const last = s.backups[0]?.created_at ?? null;
    const due = s.reminderDays > 0 && (!last
      || Date.now() - new Date(last).getTime() > s.reminderDays * 86_400_000);
    return { last_backup_at: last, reminder_days: s.reminderDays, due, backups: s.backups };
  },
};

const mockCall = <T,>(f: () => T): Promise<T> => Promise.resolve().then(f);

export const apiS8 = {
  auth: {
    status: (): Promise<AuthStatus> =>
      isNative ? invoke<AuthStatus>("auth_status") : mockCall(() => mock.status()),
    setPin: (pin: string, confirmPin: string): Promise<RecoveryCodeResult> =>
      isNative ? invoke("set_pin", { pin, confirmPin }) : mockCall(() => mock.setPin(pin, confirmPin)),
    verifyPin: (pin: string): Promise<VerifyPinResult> =>
      isNative ? invoke("verify_pin", { pin }) : mockCall(() => mock.verifyPin(pin)),
    changePin: (oldPin: string, newPin: string, confirmPin: string): Promise<null> =>
      isNative ? invoke("change_pin", { oldPin, newPin, confirmPin })
        : mockCall(() => mock.changePin(oldPin, newPin, confirmPin)),
    regenerateRecoveryCode: (pin: string): Promise<RecoveryCodeResult> =>
      isNative ? invoke("regenerate_recovery_code", { pin }) : mockCall(() => mock.regenerate(pin)),
    resetPinWithRecoveryCode: (code: string, newPin: string, confirmPin: string): Promise<RecoveryCodeResult> =>
      isNative ? invoke("reset_pin_with_recovery_code", { code, newPin, confirmPin })
        : mockCall(() => mock.resetWithCode(code, newPin, confirmPin)),
    setAutoLockMinutes: (minutes: number): Promise<unknown> =>
      isNative ? invoke("set_auto_lock_minutes", { minutes })
        : mockCall(() => { const s = loadMock(); s.autoLockMinutes = minutes; saveMock(s); return null; }),
    setFingerprintEnabled: (enabled: boolean): Promise<unknown> =>
      isNative ? invoke("set_fingerprint_enabled", { enabled })
        : mockCall(() => { const s = loadMock(); s.fingerprint = enabled; saveMock(s); return null; }),
    setRecoveryHelpEnabled: (enabled: boolean): Promise<unknown> =>
      isNative ? invoke("set_recovery_help_enabled", { enabled })
        : mockCall(() => { const s = loadMock(); s.recoveryHelp = enabled; saveMock(s); return null; }),
    createRecoveryRequest: (): Promise<RecoveryRequestFile> =>
      isNative ? invoke("create_recovery_request") : mockCall(() => mock.createRecoveryRequest()),
    resetPinWithResetToken: (tokenContent: string, newPin: string, confirmPin: string): Promise<RecoveryCodeResult> =>
      isNative ? invoke("reset_pin_with_reset_token", { tokenContent, newPin, confirmPin })
        : mockCall(() => mock.resetWithToken(tokenContent, newPin, confirmPin)),
  },
  backup: {
    exportBackup: (pin: string): Promise<BackupExport> =>
      isNative ? invoke("export_backup", { pin }) : mockCall(() => mock.exportBackup(pin)),
    testRestore: (base64: string, pin: string): Promise<RestoreInfo> =>
      isNative ? invoke("test_restore_backup", { base64, pin })
        : mockCall(() => mock.readBackup(base64, pin)),
    restore: (base64: string, pin: string): Promise<RestoreInfo> =>
      isNative ? invoke("restore_backup", { base64, pin })
        : mockCall(() => mock.readBackup(base64, pin)),
    status: (): Promise<BackupStatus> =>
      isNative ? invoke("backup_status") : mockCall(() => mock.backupStatus()),
    setReminderDays: (days: number): Promise<unknown> =>
      isNative ? invoke("set_backup_reminder_days", { days })
        : mockCall(() => { const s = loadMock(); s.reminderDays = days; saveMock(s); return null; }),
    markRestoreTested: (backupId: number): Promise<unknown> =>
      isNative ? invoke("mark_backup_restore_tested", { backupId })
        : mockCall(() => {
            const s = loadMock();
            const b = s.backups.find((x) => x.id === backupId);
            if (b) b.restore_tested_at = new Date().toISOString();
            saveMock(s); return null;
          }),
  },
};

/* ------------------------------------------------------------------ */
/* File download / share / read helpers (browser + WebView fallback).  */
/* Native share sheet via Web Share API when the WebView exposes it;   */
/* otherwise a plain download. No data leaves the device by itself.    */
/* ------------------------------------------------------------------ */

function triggerDownload(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function base64ToBlob(base64: string, type = "application/octet-stream"): Blob {
  const bin = atob(base64.replace(/\s/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** Share via OS sheet when possible; falls back to download.
 *  Returns how the file left: "share" | "download". */
export async function shareOrDownloadFile(
  filename: string, blob: Blob, title: string,
): Promise<"share" | "download"> {
  const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
  const nav = navigator as Navigator & {
    canShare?: (d: { files: File[] }) => boolean;
    share?: (d: { files: File[]; title: string }) => Promise<void>;
  };
  if (nav.canShare?.({ files: [file] }) && nav.share) {
    try { await nav.share({ files: [file], title }); return "share"; }
    catch (e) {
      if (e instanceof Error && e.name === "AbortError") throw e;
      // fall through to download
    }
  }
  triggerDownload(filename, blob);
  return "download";
}

export const downloadTextFile = (filename: string, content: string) =>
  shareOrDownloadFile(filename, new Blob([content], { type: "text/plain" }), filename);

export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result ?? "");
      resolve(s.includes(",") ? s.slice(s.indexOf(",") + 1) : s);
    };
    r.onerror = () => reject(new Error("File tidak terbaca. Coba pilih file lagi."));
    r.readAsDataURL(file);
  });
}

export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ""));
    r.onerror = () => reject(new Error("File tidak terbaca. Coba pilih file lagi."));
    r.readAsText(file);
  });
}

export const fmtBytes = (n: number) =>
  n < 1024 ? `${n} B`
    : n < 1024 * 1024 ? `${(n / 1024).toLocaleString("id-ID", { maximumFractionDigits: 1 })} KB`
    : `${(n / (1024 * 1024)).toLocaleString("id-ID", { maximumFractionDigits: 1 })} MB`;
