import { getSettingJson, setSettingJson, diagLog } from "./gelombang2";

/** OCR struk on-device (S10): tesseract.js (LSTM) dengan worker + wasm +
 *  data bahasa ind/eng DIBUNDEL LOKAL di public/ocr/ — tanpa CDN, tanpa
 *  internet saat runtime, foto tidak dikirim ke mana pun.
 *  Ukuran aset lokal ±12,1 MB (worker 0,11 + core simd-lstm 3,90 +
 *  core lstm 3,90 + ind 1,19 + eng 2,95). Worker disalin dari
 *  tesseract.js@7 dengan satu patch: "-relaxedsimd" → "-simd" supaya
 *  varian core yang harus dibundel cukup dua (simd + non-simd).
 *  Regenerasi: lihat public/ocr/README.md.
 *  Bila worker/wasm gagal dimuat (WebView lama), pemanggil jatuh ke
 *  input manual dengan label jujur — bukan jalan buntu. */

export type CompressionLevel = "hemat" | "seimbang" | "jelas";
const COMPRESSION_KEY = "foto_kompresi_v1";
export const loadCompression = () =>
  getSettingJson<CompressionLevel>(COMPRESSION_KEY, "seimbang");
export const saveCompression = (v: CompressionLevel) =>
  setSettingJson(COMPRESSION_KEY, v);

const PRESETS: Record<CompressionLevel, { maxSide: number; quality: number }> = {
  hemat: { maxSide: 1280, quality: 0.62 },
  seimbang: { maxSide: 1800, quality: 0.78 },
  jelas: { maxSide: 2400, quality: 0.9 },
};

export interface CompressedPhoto {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  originalBytes: number;
}

/** Kompres foto di canvas: sisi terpanjang dibatasi, JPEG, grayscale +
 *  kontras ringan membantu OCR struk thermal. */
export async function compressPhoto(
  file: File | Blob, level: CompressionLevel,
): Promise<CompressedPhoto> {
  const bitmap = await createImageBitmap(file);
  const { maxSide, quality } = PRESETS[level];
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas tidak tersedia di perangkat ini");
  ctx.filter = "grayscale(1) contrast(1.15)";
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Kompresi foto gagal"))),
      "image/jpeg", quality));
  return {
    blob, dataUrl: canvas.toDataURL("image/jpeg", quality),
    width, height, originalBytes: file.size,
  };
}

export interface OcrResult { text: string; confidence: number }

/** Jalankan OCR lokal. Progress 0..1 dari logger tesseract. */
export async function runOcr(
  image: Blob, onProgress?: (pct: number, status: string) => void,
): Promise<OcrResult> {
  const t0 = Date.now();
  // Dynamic import: chunk OCR hanya dimuat saat Foto Struk dipakai.
  const { createWorker, OEM, PSM } = await import("tesseract.js");
  const base = import.meta.env.BASE_URL || "/";
  const worker = await createWorker(["ind", "eng"], OEM.LSTM_ONLY, {
    workerPath: `${base}ocr/worker.min.js`,
    corePath: `${base}ocr`,
    langPath: `${base}ocr/lang`,
    cacheMethod: "none",
    gzip: true,
    logger: (m: { status: string; progress: number }) => {
      if (onProgress) onProgress(Math.round((m.progress ?? 0) * 100), m.status);
    },
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    const { data } = await worker.recognize(image);
    diagLog(`ocr ok ${Date.now() - t0}ms conf=${Math.round(data.confidence ?? 0)} chars=${data.text.length}`);
    return { text: data.text, confidence: data.confidence ?? 0 };
  } finally {
    await worker.terminate().catch(() => { /* worker sudah mati */ });
  }
}

/* ------------------- penyimpanan foto lokal (IDB) ------------------- */
/* Foto struk terkompresi disimpan lokal di IndexedDB WebView agar ukuran
 * bisa diukur/dibersihkan di Pengaturan > Penyimpanan. Tidak pernah
 * diunggah. Core boleh mengambil alih lewat api.storage.*. */

export interface StoredPhoto {
  id: string; createdAt: string; bytes: number; dataUrl: string;
  supplier: string;
}

const DB_NAME = "usahaku-photos";
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("photos", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const req = run(db.transaction("photos", mode).objectStore("photos"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).finally(() => db.close());
}

export async function storePhoto(photo: CompressedPhoto, supplier: string): Promise<string> {
  const id = `foto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  await tx("readwrite", (s) => s.put({
    id, createdAt: new Date().toISOString(), bytes: photo.blob.size,
    dataUrl: photo.dataUrl, supplier,
  } satisfies StoredPhoto));
  return id;
}
export const listPhotos = async (): Promise<StoredPhoto[]> => {
  try {
    const rows = await tx<StoredPhoto[]>("readonly", (s) => s.getAll());
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch { return []; }
};
export async function deletePhotosOlderThan(days: number): Promise<number> {
  const cutoff = Date.now() - days * 86_400_000;
  const rows = await listPhotos();
  const old = rows.filter((r) => new Date(r.createdAt).getTime() < cutoff);
  for (const r of old) await tx("readwrite", (s) => s.delete(r.id)).catch(() => null);
  return old.length;
}
export async function deleteAllPhotos(): Promise<number> {
  const rows = await listPhotos();
  await tx("readwrite", (s) => s.clear()).catch(() => null);
  return rows.length;
}
