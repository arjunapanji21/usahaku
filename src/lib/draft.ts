import { useEffect, useRef } from "react";

/** Draf form autosave (S12 crash recovery): form penting yang belum disimpan
 *  (belanja manual, kas biaya/pendapatan, produksi) dipulihkan setelah
 *  aplikasi tertutup/crash/reload, lalu dihapus setelah simpan berhasil.
 *
 *  Penyimpanan: localStorage (WebView Tauri persisten per aplikasi; pola yang
 *  sama dengan tema & mock pratinjau). Isi draf HANYA data form usaha —
 *  tidak pernah PIN/password/token; pemanggil wajib menjaga itu.
 *  Draf lebih tua dari 30 hari dianggap basi dan dibuang saat dibaca. */

const PREFIX = "usahaku-draft-";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

interface DraftEnvelope<T> { v: 1; savedAt: number; data: T }

export function readDraft<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DraftEnvelope<T>>;
    if (parsed.v !== 1 || typeof parsed.savedAt !== "number"
      || Date.now() - parsed.savedAt > MAX_AGE_MS || parsed.data === undefined) {
      localStorage.removeItem(PREFIX + key);
      return null;
    }
    return parsed.data;
  } catch {
    return null; // draf rusak tidak boleh menghalangi form dibuka
  }
}

export function writeDraft<T>(key: string, data: T): void {
  try {
    const envelope: DraftEnvelope<T> = { v: 1, savedAt: Date.now(), data };
    localStorage.setItem(PREFIX + key, JSON.stringify(envelope));
  } catch { /* penyimpanan penuh/ditolak: form tetap jalan tanpa draf */ }
}

export function clearDraft(key: string): void {
  try { localStorage.removeItem(PREFIX + key); } catch { /* abaikan */ }
}

/** Autosave ter-debounce. `isEmpty` true -> draf dihapus (form kosong bukan
 *  draf yang perlu dipulihkan). Lewati render pertama agar nilai awal hasil
 *  pemulihan tidak langsung menimpa/menghapus draf sebelum pengguna mengetik. */
export function useAutosaveDraft<T>(
  key: string, value: T, isEmpty: (value: T) => boolean,
): void {
  const first = useRef(true);
  const emptyRef = useRef(isEmpty);
  emptyRef.current = isEmpty;
  const latest = useRef(value);
  latest.current = value;
  const flush = () => {
    if (emptyRef.current(latest.current)) clearDraft(key);
    else writeDraft(key, latest.current);
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => flushRef.current(), 400);
    return () => clearTimeout(t);
  }, [key, value]);
  // Pindah layar (unmount) / reload / aplikasi ditutup: tulis draf terakhir
  // seketika, jangan menunggu debounce.
  useEffect(() => {
    const onHide = () => flushRef.current();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      flushRef.current();
    };
  }, [key]);
}
