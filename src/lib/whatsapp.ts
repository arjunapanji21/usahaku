import { openUrl } from "@tauri-apps/plugin-opener";
import { isNative } from "./api";

/** WhatsApp sungguhan via wa.me (worker B) — plugin resmi Tauri v2
 *  @tauri-apps/plugin-opener ^2.7.3 + crate tauri-plugin-opener 2.7.
 *  Di WebView Android, <a href="https://wa.me/..."> tidak membuka aplikasi
 *  WhatsApp (navigasi WebView/tab kosong), jadi URL dibuka lewat opener
 *  (intent VIEW) yang diarahkan OS ke WhatsApp bila terpasang.
 *  Capability opener dibatasi hanya https://wa.me/* (lihat
 *  src-tauri/capabilities/default.json).
 *
 *  Aplikasi tidak pernah mengirim pesan diam-diam: WhatsApp terbuka dengan
 *  teks terisi, pengguna yang menekan kirim. Bila membuka gagal / nomor
 *  tidak ada / nomor tidak valid, teks disalin ke clipboard sebagai
 *  fallback dan pemanggil menampilkan toast jujur. */

/** Normalisasi nomor ke format internasional wa.me (digit saja).
 *  "0812-3456-7890" -> "6281234567890"; "+62 812…" -> "62812…";
 *  "812…" (tanpa 0) -> "62812…"; "0062…" -> "62…".
 *  Nomor internasional non-Indonesia yang masuk akal dipertahankan.
 *  Return null bila kosong/terlalu pendek/terlalu panjang (>15 digit E.164). */
export function normalizeWaNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`;
  else if (/^8\d{8,12}$/.test(digits)) digits = `62${digits}`;
  if (digits.length < 10 || digits.length > 15) return null;
  // Nomor Indonesia harus 62 + nomor seluler (8…); 62 + awalan lain
  // (mis. telepon rumah 6221…) tidak punya WhatsApp.
  if (digits.startsWith("62") && digits[2] !== "8") return null;
  return digits;
}

/** URL wa.me: dengan nomor = chat ke nomor itu; tanpa nomor = pemilih
 *  penerima WhatsApp (bagikan). Teks selalu ter-encode. */
export function buildWaUrl(number: string | null, text: string): string {
  const q = `?text=${encodeURIComponent(text)}`;
  return number ? `https://wa.me/${number}${q}` : `https://wa.me/${q}`;
}

export type WhatsAppOpenResult =
  | { ok: true; url: string }
  | { ok: false; reason: string; copied: boolean };

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Buka WhatsApp dengan teks terisi.
 *  - number terisi tapi tidak valid -> tidak membuka apa pun, salin teks.
 *  - number null/undefined -> bagikan (pemilih penerima), kecuali
 *    requireNumber=true (pengingat bon harus ke pelanggan tertentu):
 *    salin teks + alasan "nomor belum ada".
 *  - opener/window.open gagal -> salin teks sebagai fallback. */
export async function openWhatsApp(opts: {
  number?: string | null;
  text: string;
  requireNumber?: boolean;
}): Promise<WhatsAppOpenResult> {
  const hasRawNumber = !!opts.number?.trim();
  const number = normalizeWaNumber(opts.number);
  if (hasRawNumber && !number) {
    return {
      ok: false, copied: await copyText(opts.text),
      reason: "Nomor WhatsApp tidak valid (periksa digitnya, contoh 0812…).",
    };
  }
  if (opts.requireNumber && !number) {
    return {
      ok: false, copied: await copyText(opts.text),
      reason: "Nomor WhatsApp belum ada.",
    };
  }
  const url = buildWaUrl(number, opts.text);
  try {
    if (isNative) {
      await openUrl(url);
    } else {
      const win = window.open(url, "_blank", "noopener,noreferrer");
      if (!win) throw new Error("popup blocked");
    }
    return { ok: true, url };
  } catch {
    return {
      ok: false, copied: await copyText(opts.text),
      reason: "WhatsApp tidak bisa dibuka dari perangkat ini.",
    };
  }
}

/** Toast jujur untuk hasil openWhatsApp (dipakai kas + daftar belanja). */
export function whatsAppToast(r: WhatsAppOpenResult, okMessage: string): string {
  if (r.ok) return okMessage;
  return r.copied
    ? `${r.reason} Teks sudah disalin — tempel di WhatsApp.`
    : `${r.reason} Salin teks pratinjau manual lalu tempel di WhatsApp.`;
}
