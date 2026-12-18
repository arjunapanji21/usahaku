import { authenticate, checkStatus, BiometryType } from "@tauri-apps/plugin-biometric";
import { isNative } from "./api";

/** Bridge sidik jari/biometrik (worker B) — plugin resmi Tauri v2
 *  @tauri-apps/plugin-biometric ^2.5.0 + crate tauri-plugin-biometric 2.5.
 *
 *  Keamanan: HANYA authenticate() sebagai gerbang buka kunci di memori.
 *  Tidak ada kredensial/PIN yang disimpan, dienkripsi, atau diteruskan ke
 *  plugin (biometricCipher sengaja tidak diizinkan di capabilities).
 *  PIN aplikasi selalu jadi fallback; kegagalan biometrik tidak pernah
 *  mengunci pengguna keluar. allowDeviceCredential=false supaya PIN/ pola
 *  kunci layar HP tidak menggantikan PIN aplikasi (yang punya lockout
 *  sendiri di core). */

export interface BiometricAvailability {
  available: boolean;
  /** Label ramah: "Sidik jari" | "Wajah" | "Iris" | "Biometrik". */
  label: string;
  /** Alasan jujur berbahasa Indonesia bila tidak tersedia. */
  reason?: string;
}

const labelFor = (t: BiometryType): string =>
  t === BiometryType.TouchID ? "Sidik jari"
    : t === BiometryType.FaceID ? "Wajah"
      : t === BiometryType.Iris ? "Iris"
        : "Biometrik";

const UNAVAILABLE_REASON: Record<string, string> = {
  biometryNotEnrolled:
    "Belum ada sidik jari terdaftar di HP ini. Daftarkan dulu di Pengaturan HP, lalu aktifkan di sini.",
  biometryNotAvailable:
    "HP ini tidak punya pembaca sidik jari, atau sedang tidak bisa dipakai. Masuk tetap dengan PIN.",
  passcodeNotSet:
    "Kunci layar HP belum dibuat. Buat PIN/pola kunci layar di Pengaturan HP dulu.",
  biometryLockout:
    "Sidik jari terkunci sementara oleh HP (terlalu banyak percobaan). Masuk dengan PIN dulu.",
};

/** Cek hardware + enrollment. Tidak pernah melempar: kegagalan apa pun
 *  (pratinjau browser, plugin tidak ada, platform tak mendukung) kembali
 *  sebagai available=false dengan alasan jujur. */
export async function checkBiometric(): Promise<BiometricAvailability> {
  if (!isNative) {
    return {
      available: false, label: "Sidik jari",
      reason: "Pratinjau browser — sidik jari hanya bisa di aplikasi HP. Di sini masuk dengan PIN.",
    };
  }
  try {
    const s = await checkStatus();
    if (s.isAvailable) return { available: true, label: labelFor(s.biometryType) };
    return {
      available: false, label: labelFor(s.biometryType),
      reason: (s.errorCode && UNAVAILABLE_REASON[s.errorCode])
        ?? "Sidik jari tidak tersedia di HP ini saat ini. Masuk tetap dengan PIN.",
    };
  } catch {
    return {
      available: false, label: "Sidik jari",
      reason: "Pembaca sidik jari tidak bisa diperiksa di perangkat ini. Masuk tetap dengan PIN.",
    };
  }
}

const AUTH_ERROR: Record<string, string> = {
  userCancel: "Sidik jari dibatalkan — masuk dengan PIN.",
  systemCancel: "Sidik jari dibatalkan sistem — masuk dengan PIN.",
  appCancel: "Sidik jari dibatalkan — masuk dengan PIN.",
  userFallback: "Masuk dengan PIN.",
  authenticationFailed: "Sidik jari tidak dikenali — coba lagi atau masuk dengan PIN.",
  biometryLockout:
    "Sidik jari terkunci sementara oleh HP (terlalu banyak percobaan). Masuk dengan PIN dulu.",
  biometryNotEnrolled:
    "Belum ada sidik jari terdaftar di HP ini. Masuk dengan PIN, lalu daftarkan di Pengaturan HP.",
  biometryNotAvailable: "Sidik jari tidak tersedia di HP ini. Masuk dengan PIN.",
  passcodeNotSet: "Kunci layar HP belum dibuat. Masuk dengan PIN aplikasi.",
  invalidContext: "Sidik jari tidak bisa dimulai. Masuk dengan PIN.",
  notInteractive: "Sidik jari tidak bisa dimulai saat ini. Masuk dengan PIN.",
};

/** Minta autentikasi biometrik OS. Resolve = pengguna terverifikasi OS;
 *  reject = Error berbahasa Indonesia siap tampil (PIN tetap jalan). */
export async function authenticateBiometric(
  reason = "Buka kunci UsahaKu",
): Promise<void> {
  if (!isNative) {
    throw new Error("Sidik jari hanya bisa di aplikasi HP — masuk dengan PIN.");
  }
  try {
    await authenticate(reason, {
      title: "Buka UsahaKu",
      subtitle: "Sentuh sensor sidik jari untuk membuka aplikasi",
      cancelTitle: "Pakai PIN",
      confirmationRequired: false,
      allowDeviceCredential: false,
    });
  } catch (e) {
    const code = (e as { code?: string } | null)?.code;
    throw new Error(
      (code && AUTH_ERROR[code])
        ?? "Sidik jari gagal — coba lagi atau masuk dengan PIN.",
    );
  }
}
