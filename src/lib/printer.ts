import { fmtQty, rupiah } from "./format";
import type { PrintJob, Receipt } from "./api-s79";

/** S9 printer helpers (frontend side): paper geometry, logo image ->
 *  grayscale bytes for set_store_logo, 1-bit preview rendering, and the
 *  monospace receipt preview that mirrors the core ESC/POS layout.
 *  The Bluetooth transport is the local Tauri plugin
 *  (plugins/tauri-plugin-printer) reached via api79.printerBridge;
 *  the ESC/POS bytes themselves (text + 1-bit logo raster GS v 0)
 *  are built by the Rust core and fetched per queue job. */

export type PaperWidth = 58 | 80;
export const paperDots = (mm: PaperWidth) => (mm === 80 ? 576 : 384);
export const paperChars = (mm: number) => (mm === 80 ? 48 : 32);

/* ---------------- logo: image -> grayscale ---------------- */

export interface GrayImage { width: number; height: number; grayBase64: string }

const bytesToBase64 = (bytes: Uint8Array): string => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
};

export const base64ToBytes = (b64: string): Uint8Array =>
  Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** Convert an uploaded logo to grayscale (1 byte/pixel), scaled to at
 *  most 576 dots wide (80mm) — core scales down further for 58mm.
 *  Transparency is flattened on white, like thermal paper. */
export async function imageToGray(file: Blob): Promise<GrayImage> {
  let bmp: ImageBitmap | HTMLImageElement;
  if ("createImageBitmap" in window) {
    bmp = await createImageBitmap(file).catch(() => { throw new Error("gambar logo tidak terbaca"); });
  } else {
    const url = URL.createObjectURL(file);
    bmp = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("gambar logo tidak terbaca"));
      img.src = url;
    });
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const sw = "naturalWidth" in bmp ? bmp.naturalWidth : bmp.width;
  const sh = "naturalHeight" in bmp ? bmp.naturalHeight : bmp.height;
  if (!sw || !sh) throw new Error("gambar logo tidak terbaca");
  const scale = Math.min(576 / sw, 512 / sh, 2);
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("gambar logo tidak terbaca");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bmp, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
  }
  return { width, height, grayBase64: bytesToBase64(gray) };
}

/** 1-bit preview exactly as the printer will burn it: pixel <128 black.
 *  Returns a PNG data URL (nearest-neighbour upscale for small logos). */
export function grayPreviewDataUrl(
  width: number, height: number, grayBase64: string, maxWidth = 288,
): string {
  const gray = base64ToBytes(grayBase64);
  const src = document.createElement("canvas");
  src.width = width; src.height = height;
  const sctx = src.getContext("2d");
  if (!sctx) return "";
  const img = sctx.createImageData(width, height);
  for (let p = 0; p < width * height; p++) {
    const v = (gray[p] ?? 255) < 128 ? 0 : 255;
    img.data[p * 4] = img.data[p * 4 + 1] = img.data[p * 4 + 2] = v;
    img.data[p * 4 + 3] = 255;
  }
  sctx.putImageData(img, 0, 0);
  const scale = Math.min(1, maxWidth / width);
  if (scale === 1) return src.toDataURL("image/png");
  const out = document.createElement("canvas");
  out.width = Math.round(width * scale);
  out.height = Math.max(1, Math.round(height * scale));
  const octx = out.getContext("2d");
  if (!octx) return src.toDataURL("image/png");
  octx.imageSmoothingEnabled = false;
  octx.fillStyle = "#ffffff";
  octx.fillRect(0, 0, out.width, out.height);
  octx.drawImage(src, 0, 0, out.width, out.height);
  return out.toDataURL("image/png");
}

/* ---------------- receipt preview (mirrors core ESC/POS) ---------------- */

const PAYMENT_LABELS: Record<string, string> = {
  tunai: "Tunai", qris: "QRIS", bon: "Bon", dp: "DP terbayar",
};

const center = (s: string, w: number) =>
  s.length >= w ? s.slice(0, w) : " ".repeat(Math.floor((w - s.length) / 2)) + s;

function row(label: string, value: string, w: number): string {
  const gap = w - label.length - value.length;
  if (gap < 1) return `${label.slice(0, Math.max(0, w - value.length - 1))} ${value}`;
  return label + " ".repeat(gap) + value;
}

const money = (n: number) => rupiah(n).replace(/^Rp/, "");

/** Monospace lines for the on-screen paper preview. Same content order
 *  as core receipt_escpos: store, reprint mark, date, customer, items,
 *  subtotal/discount, TOTAL, payments, cash/change, thanks. */
export function receiptLines(receipt: Receipt): string[] {
  const w = paperChars(receipt.paper_width_mm);
  const lines: string[] = [];
  lines.push(center(receipt.store_name.toUpperCase(), w));
  if (receipt.owner_name) lines.push(center(receipt.owner_name, w));
  if (receipt.is_reprint) lines.push(center("** CETAK ULANG **", w));
  lines.push(center(receipt.created_at.replace("T", " ").slice(0, 16), w));
  if (receipt.transaction_id != null) {
    lines.push(center(`#${receipt.transaction_id}`, w));
  }
  if (receipt.customer_name) lines.push(`Pelanggan: ${receipt.customer_name}`.slice(0, w));
  lines.push("-".repeat(w));
  for (const l of receipt.lines) {
    lines.push(l.name.slice(0, w));
    lines.push(row(
      `  ${fmtQty(l.qty_milli)} x ${money(l.unit_price_rupiah)}`,
      money(l.amount_rupiah), w));
  }
  lines.push("-".repeat(w));
  if (receipt.discount_rupiah > 0) {
    lines.push(row("Subtotal", money(receipt.subtotal_rupiah), w));
    lines.push(row("Diskon", `-${money(receipt.discount_rupiah)}`, w));
  }
  lines.push(row("TOTAL", money(receipt.total_rupiah), w));
  for (const p of receipt.payments) {
    lines.push(row(PAYMENT_LABELS[p.method] ?? p.method, money(p.amount_rupiah), w));
  }
  if (receipt.cash_received_rupiah > 0) {
    lines.push(row("Uang diterima", money(receipt.cash_received_rupiah), w));
  }
  if (receipt.change_rupiah > 0) {
    lines.push(row("Kembalian", money(receipt.change_rupiah), w));
  }
  lines.push("-".repeat(w));
  lines.push(center("Terima kasih sudah belanja", w));
  return lines;
}

export const jobStatusLabel = (job: PrintJob): string =>
  job.status === "pending" ? "Menunggu cetak"
    : job.status === "printed" ? "Sudah tercetak" : "Gagal cetak";
