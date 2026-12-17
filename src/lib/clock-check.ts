/** Peringatan jam perangkat (S12): tanggal transaksi, jatuh tempo bon, dan
 *  laporan bergantung jam HP. Jam yang jelas tidak wajar (sebelum 2025,
 *  jauh di masa depan, atau mundur jauh dari transaksi terakhir yang sudah
 *  tercatat) diperingatkan sekali dengan bahasa jujur — aplikasi tidak
 *  mengubah jam dan tidak memblokir transaksi. */

export interface ClockWarning { signature: string; message: string }

const DAY_MS = 24 * 60 * 60 * 1000;
const DISMISSED_KEY = "usahaku-clock-warning-dismissed";

export function checkDeviceClock(
  now: Date, lastTransactionAt: string | null,
): ClockWarning | null {
  const year = now.getFullYear();
  if (year < 2025) {
    return {
      signature: `before-2025-${year}`,
      message: `Jam HP menunjukkan tahun ${year}. Tanggal transaksi bisa `
        + "salah — periksa Pengaturan HP > Tanggal & waktu, aktifkan "
        + "tanggal/waktu otomatis.",
    };
  }
  if (year > 2100) {
    return {
      signature: `after-2100-${year}`,
      message: `Jam HP menunjukkan tahun ${year}, jauh di masa depan. `
        + "Tanggal transaksi bisa salah — periksa Pengaturan HP > "
        + "Tanggal & waktu, aktifkan tanggal/waktu otomatis.",
    };
  }
  if (lastTransactionAt) {
    const last = new Date(lastTransactionAt).getTime();
    // Transaksi terakhir "di masa depan" >2 hari dari jam sekarang berarti
    // jam mundur (atau pernah maju lalu dikoreksi). Selisih kecil diabaikan:
    // beda zona waktu/koreksi NTP normal tidak boleh memicu peringatan.
    if (Number.isFinite(last) && last - now.getTime() > 2 * DAY_MS) {
      return {
        signature: `behind-last-tx-${lastTransactionAt.slice(0, 10)}`,
        message: "Jam HP tampak mundur dari tanggal transaksi terakhir "
          + "yang tercatat. Periksa Pengaturan HP > Tanggal & waktu agar "
          + "tanggal transaksi dan jatuh tempo tetap benar.",
      };
    }
  }
  return null;
}

export function clockWarningDismissed(signature: string): boolean {
  try { return localStorage.getItem(DISMISSED_KEY) === signature; }
  catch { return false; }
}

export function dismissClockWarning(signature: string): void {
  try { localStorage.setItem(DISMISSED_KEY, signature); } catch { /* abaikan */ }
}
