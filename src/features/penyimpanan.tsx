import { useCallback, useEffect, useState } from "react";
import { api, isNative } from "../lib/api";
import { fmtDateTime } from "../lib/format";
import { Icon } from "../components/icons";
import {
  BackRow, Field, Loading, Segmented, Sheet, SoftBadge, WarnBox,
} from "../components/ui";
import {
  deleteAllPhotos, deletePhotosOlderThan, listPhotos, loadCompression,
  saveCompression, type CompressionLevel, type StoredPhoto,
} from "./ocr";
import {
  coreCleanupPhotos, coreStorageInfo, diagLog, diagLogText,
} from "./gelombang2";
import { downloadText } from "./import-csv";

/** Pengaturan > Penyimpanan + Bantuan & Diagnostik (S11).
 *  Ukuran foto dari penyimpanan lokal nyata; ukuran database hanya
 *  ditampilkan bila core menyediakannya (api.storage.info) — selain itu
 *  label jujur, bukan angka karangan. Log diagnostik tanpa data usaha. */

export const fmtBytes = (n: number) =>
  n < 1024 ? `${n} B`
    : n < 1024 * 1024 ? `${(n / 1024).toFixed(1).replace(".", ",")} KB`
    : `${(n / (1024 * 1024)).toFixed(2).replace(".", ",")} MB`;

export function PenyimpananScreen({ onBack, onToast }: {
  onBack: () => void; onToast: (m: string) => void;
}) {
  const [photos, setPhotos] = useState<StoredPhoto[] | null>(null);
  const [corePhoto, setCorePhoto] = useState<{ count: number; bytes: number } | null>(null);
  const [dbBytes, setDbBytes] = useState<number | null>(null);
  const [dbSource, setDbSource] = useState("");
  const [compression, setCompression] = useState<CompressionLevel>("seimbang");
  const [confirm, setConfirm] = useState<null | { days: number; label: string }>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [list, core, level] = await Promise.all([
      listPhotos(), coreStorageInfo(), loadCompression(),
    ]);
    setPhotos(list);
    if (core) setCorePhoto({ count: core.photoCount, bytes: core.photoBytes });
    setCompression(level);
    if (core) {
      setDbBytes(core.dbBytes);
      setDbSource(core.source);
    } else if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate().catch(() => null);
      if (est?.usage != null) {
        setDbBytes(est.usage);
        setDbSource("perkiraan penyimpanan WebView/browser (termasuk foto & cache)");
      }
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!photos) {
    return <><BackRow title="Penyimpanan" onBack={onBack} /><Loading label="Mengukur penyimpanan…" /></>;
  }
  const localPhotoBytes = photos.reduce((s, p) => s + p.bytes, 0);
  const photoCount = (corePhoto?.count ?? 0) + photos.length;
  const photoBytes = (corePhoto?.bytes ?? 0) + localPhotoBytes;
  const olderThan = (days: number) =>
    photos.filter((p) => Date.now() - new Date(p.createdAt).getTime() > days * 86_400_000).length;

  const cleanup = async (days: number) => {
    setBusy(true);
    try {
      const coreDeleted = await coreCleanupPhotos(days).catch(() => null);
      const localDeleted = days === 0 ? await deleteAllPhotos() : await deletePhotosOlderThan(days);
      diagLog(`storage cleanup days=${days} deleted=${localDeleted}`);
      onToast(`${(coreDeleted ?? 0) + localDeleted} foto struk dibersihkan`);
      setConfirm(null);
      await load();
    } finally { setBusy(false); }
  };

  return (
    <>
      <BackRow title="Penyimpanan" onBack={onBack} />
      <section className="card space-y-2 px-3.5 py-3.5">
        <p className="num flex items-baseline justify-between text-[14px]">
          <span>Foto struk tersimpan</span>
          <span className="font-bold">{photoCount} foto · {fmtBytes(photoBytes)}</span>
        </p>
        <p className="num flex items-baseline justify-between text-[14px]">
          <span>Database & data aplikasi</span>
          <span className="font-bold">
            {dbBytes !== null ? fmtBytes(dbBytes) : "tidak diketahui dari layar ini"}
          </span>
        </p>
        {dbSource && (
          <p className="text-[12px] leading-4 text-slate-500 dark:text-zinc-400">{dbSource}.</p>
        )}
        <p className="text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
          Semua data tersimpan offline di {isNative ? "HP ini" : "browser ini"}.
          Foto struk tidak pernah diunggah.
        </p>
      </section>

      <section className="card space-y-3 px-3.5 py-3.5">
        <Field label="Kompresi foto struk"
          hint="Hemat = file kecil, bacaan bisa kurang jelas. Jelas = file besar, OCR paling akurat. Berlaku untuk foto berikutnya.">
          <Segmented label="Kompresi foto" value={compression}
            onChange={(v) => { setCompression(v); void saveCompression(v); onToast(`Kompresi foto: ${v}`); }}
            options={[
              { id: "hemat", label: "Hemat" },
              { id: "seimbang", label: "Seimbang" },
              { id: "jelas", label: "Jelas" },
            ]} />
        </Field>
      </section>

      {photoCount > 0 && (
        <section className="card space-y-2.5 px-3.5 py-3.5">
          <p className="text-[14px] font-semibold">Bersihkan foto lama</p>
          <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
            Menghapus foto tidak menghapus catatan belanjanya — stok, kas, dan
            riwayat tetap utuh.
          </p>
          {([
            { days: 30, label: "Foto lebih dari 30 hari" },
            { days: 90, label: "Foto lebih dari 90 hari" },
            { days: 0, label: "Semua foto struk" },
          ]).map((o) => {
            const count = o.days === 0 ? photoCount : olderThan(o.days) + (corePhoto?.count ?? 0);
            return (
              <button key={o.days} disabled={count === 0 || busy}
                onClick={() => setConfirm(o)}
                className="btn-outline num flex w-full items-center justify-between text-[14px]">
                <span>{o.label}</span>
                <span className="text-[12px] text-slate-500 dark:text-zinc-400">
                  {o.days === 0 ? `${count} foto` : "periksa & bersihkan"}
                </span>
              </button>
            );
          })}
          <div className="divide-y divide-slate-100 pt-1 dark:divide-zinc-800">
            {photos.slice(0, 5).map((p) => (
              <p key={p.id} className="num flex min-h-11 items-center justify-between gap-3 text-[13px]">
                <span className="truncate">
                  {fmtDateTime(p.createdAt)}{p.supplier ? ` · ${p.supplier}` : ""}
                </span>
                <span className="shrink-0 font-semibold">{fmtBytes(p.bytes)}</span>
              </p>
            ))}
          </div>
        </section>
      )}

      {confirm && (
        <Sheet title="Bersihkan Foto Struk?" onClose={() => setConfirm(null)}>
          <div className="space-y-3.5">
            <WarnBox>
              {confirm.label} akan dihapus permanen dari perangkat ini.
              Catatan belanja, stok, dan kas <strong>tidak</strong> ikut terhapus.
            </WarnBox>
            <div className="flex gap-2.5">
              <button onClick={() => setConfirm(null)} disabled={busy}
                className="btn-outline flex-1 text-[14px]">Batal</button>
              <button onClick={() => void cleanup(confirm.days)} disabled={busy}
                className="btn-danger flex-[2] text-[14px]">
                {busy ? "Membersihkan…" : "Ya, Bersihkan"}
              </button>
            </div>
          </div>
        </Sheet>
      )}
    </>
  );
}

const APP_VERSION = "0.1.0";

export function BantuanDiagnostikScreen({ onBack, onToast }: {
  onBack: () => void; onToast: (m: string) => void;
}) {
  const [coreInfo, setCoreInfo] = useState<{
    version: string; schema: number; logCount: number; exportText: string;
  } | null>(null);
  useEffect(() => {
    Promise.all([api.diagnostics.info(), api.diagnostics.exportLog()])
      .then(([info, file]) => setCoreInfo({
        version: info.app_version, schema: info.schema_version,
        logCount: info.log_count, exportText: file.content,
      }))
      .catch(() => { /* fallback lokal */ });
  }, []);
  const log = diagLogText();
  const info: [string, string][] = [
    ["Versi aplikasi", coreInfo?.version ?? APP_VERSION],
    ...(coreInfo ? [["Versi skema database", String(coreInfo.schema)] as [string, string],
      ["Log error core", `${coreInfo.logCount} catatan`] as [string, string]] : []),
    ["Mode", isNative ? "Aplikasi Android (Tauri)" : "Pratinjau browser"],
    ["Perangkat", navigator.platform || "tidak diketahui"],
    ["Bahasa perangkat", navigator.language],
    ["Layar", `${window.screen.width}×${window.screen.height}`],
    ["Kamera", typeof navigator.mediaDevices?.getUserMedia === "function" ? "tersedia" : "tidak tersedia"],
    ["BarcodeDetector", "BarcodeDetector" in window ? "bawaan perangkat" : "fallback ZXing lokal"],
    ["OCR struk", "tesseract.js lokal (ind+eng), offline"],
  ];
  const report = coreInfo ? [
    coreInfo.exportText,
    "",
    `Perangkat: ${navigator.platform || "-"} · Layar ${window.screen.width}×${window.screen.height}`,
    `User agent: ${navigator.userAgent}`,
    "",
    "Catatan peristiwa UI lokal:",
    log,
  ].join("\n") : [
    "UsahaKu — laporan diagnostik (tanpa data usaha)",
    `Dibuat: ${new Date().toISOString()}`,
    ...info.map(([k, v]) => `${k}: ${v}`),
    `User agent: ${navigator.userAgent}`,
    "",
    "Catatan peristiwa UI:",
    log,
  ].join("\n");

  return (
    <>
      <BackRow title="Bantuan & Diagnostik" onBack={onBack} />
      <section className="card space-y-3 px-3.5 py-3.5">
        <p className="text-[14px] font-semibold">Cara pakai singkat</p>
        <ul className="list-disc space-y-1.5 pl-5 text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
          <li><strong>Belanja</strong> menambah stok; gas/listrik dicatat di Kas sebagai biaya operasional.</li>
          <li><strong>Produksi</strong> memotong bahan dan menghitung HPP per porsi.</li>
          <li><strong>Foto Struk</strong> membaca struk di HP ini — selalu periksa hasil bacaan sebelum simpan.</li>
          <li><strong>Bon</strong> tidak mengubah saldo sampai dibayar; pengingat WhatsApp kamu kirim sendiri.</li>
          <li>Backup berkala di Pengaturan → Backup & Pindah Data, simpan PIN dan kode pemulihan di tempat aman.</li>
        </ul>
      </section>
      <section className="card space-y-2 px-3.5 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[14px] font-semibold">Info perangkat</p>
          <SoftBadge tone="emerald">tanpa data usaha</SoftBadge>
        </div>
        <dl className="space-y-1.5 text-[13px]">
          {info.map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3">
              <dt className="shrink-0 text-slate-500 dark:text-zinc-400">{k}</dt>
              <dd className="num truncate text-right font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="card space-y-3 px-3.5 py-3.5">
        <p className="text-[14px] font-semibold">Log diagnostik</p>
        <pre className="max-h-44 overflow-auto rounded-xl bg-slate-50 px-3 py-2.5 font-mono text-[11px] leading-4 whitespace-pre-wrap text-slate-600 dark:bg-zinc-800/60 dark:text-zinc-300">
          {log}
        </pre>
        <p className="text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
          Hanya peristiwa UI (OCR/scan/pembersihan) dan info perangkat —
          nama toko, item, dan nominal tidak ikut.
        </p>
        <div className="grid grid-cols-2 gap-2.5">
          <button onClick={async () => {
            try {
              await navigator.clipboard.writeText(report);
              onToast("Laporan diagnostik disalin");
            } catch { onToast("Gagal menyalin otomatis"); }
          }} className="btn-outline flex items-center justify-center gap-1.5 px-2 text-[13px]">
            <Icon name="copy" size={17} /> Salin Log
          </button>
          <button onClick={() => {
            downloadText("usahaku-diagnostik.txt", report, "text/plain");
            onToast("Laporan diagnostik diunduh");
          }} className="btn-primary flex items-center justify-center gap-1.5 px-2 text-[13px]">
            <Icon name="clipboard" size={17} /> Unduh Log
          </button>
        </div>
      </section>
    </>
  );
}
