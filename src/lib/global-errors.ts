import { api } from "./api";

/** Penanganan error global (S12): error tak tertangkap & promise rejection
 *  dicatat ke log diagnostik lokal (Pengaturan > Bantuan & Diagnostik, tanpa
 *  data usaha, tidak dikirim ke mana pun) dan pengguna diberi toast jujur —
 *  bukan layar diam/putih. Toast di-throttle agar error beruntun tidak
 *  membanjiri layar; log di-dedupe per pesan selama 60 detik. */

export const GLOBAL_ERROR_EVENT = "usahaku:global-error";

let installed = false;
let lastToastAt = 0;
const lastLoggedAt = new Map<string, number>();

function report(source: string, message: string): void {
  const clean = message.replace(/\s+/g, " ").trim().slice(0, 300)
    || "Error tanpa pesan";
  const now = Date.now();
  if (now - (lastLoggedAt.get(clean) ?? 0) > 60_000) {
    lastLoggedAt.set(clean, now);
    // Fire-and-forget: kegagalan mencatat log tidak boleh menimbulkan error baru.
    api.diagnostics.log(source, clean).catch(() => { /* abaikan */ });
  }
  if (now - lastToastAt > 10_000) {
    lastToastAt = now;
    window.dispatchEvent(new CustomEvent(GLOBAL_ERROR_EVENT, {
      detail: "Ada gangguan di aplikasi — catatan teknisnya tersimpan di "
        + "Pengaturan > Bantuan & Diagnostik. Data yang sudah tersimpan aman.",
    }));
  }
}

export function installGlobalErrorHandlers(): void {
  if (installed) return;
  installed = true;
  window.addEventListener("error", (e) => {
    // Abaikan error pemuatan aset (img/script) tanpa pesan JS.
    if (!e.message && !e.error) return;
    report("window.onerror", e.message || String(e.error));
  });
  window.addEventListener("unhandledrejection", (e) => {
    const reason: unknown = e.reason;
    report("unhandledrejection",
      reason instanceof Error ? `${reason.name}: ${reason.message}`
        : String(reason));
  });
}

/** Dipakai ErrorBoundary: catat render error yang sama jalurnya. */
export function reportRenderError(error: Error): void {
  report("error-boundary", `${error.name}: ${error.message}`);
}
