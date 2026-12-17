import { useRef, useState } from "react";
import { api, errMsg } from "../lib/api";
import { fmtQty, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import { BackRow, Field, Sheet, SoftBadge, WarnBox } from "../components/ui";
import {
  CSV_TEMPLATE, importCsvText, previewCsvText, type CsvRow,
} from "./gelombang2";

/** Import CSV data awal (S11): unduh template, pilih file, pratinjau
 *  valid/error/duplikat per baris, import, laporan hasil. Import ulang
 *  file yang sama menambah 0 data (duplikat nama+jenis dilewati). */

export function downloadText(filename: string, content: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function ImportCsvScreen({ onBack, onChanged, onToast }: {
  onBack: () => void; onChanged: () => void; onToast: (m: string) => void;
}) {
  const [rows, setRows] = useState<CsvRow[] | null>(null);
  const [rawCsv, setRawCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ imported: number; failed: { line: number; message: string }[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const preview = async (text: string, name: string) => {
    setError(""); setResult(null);
    try {
      const parsed = await previewCsvText(text);
      if (parsed.length === 0) {
        setError("File kosong atau tidak ada baris data. Periksa format template.");
        setRows(null);
        return;
      }
      setRows(parsed);
      setRawCsv(text);
      setFileName(name);
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const valid = rows?.filter((r) => r.status === "valid") ?? [];
  const errors = rows?.filter((r) => r.status === "error") ?? [];
  const dups = rows?.filter((r) => r.status === "duplikat") ?? [];

  const doImport = async () => {
    if (!rows || busy) return;
    setBusy(true); setError("");
    try {
      const r = await importCsvText(rawCsv);
      setResult({ imported: r.imported, failed: [] });
      onToast(r.imported > 0
        ? `${r.imported} item terimport`
        : "Tidak ada item baru — semua duplikat/error");
      onChanged();
      // Pratinjau ulang: baris yang baru masuk kini berstatus duplikat,
      // membuktikan import kedua menambah 0.
      setRows(await previewCsvText(rawCsv));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const statusBadge = (r: CsvRow) =>
    r.status === "valid" ? <SoftBadge tone="emerald">Valid</SoftBadge>
      : r.status === "duplikat" ? <SoftBadge tone="amber">Duplikat</SoftBadge>
      : <SoftBadge tone="rose">Error</SoftBadge>;

  return (
    <>
      <BackRow title="Import CSV Data Awal" onBack={onBack} />
      <section className="card space-y-3.5 px-3.5 py-3.5">
        <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
          Format: <span className="font-mono text-[12px]">nama;jenis;satuan;harga_jual;
          stok_awal;nilai_stok_awal;stok_minimum;barcode</span> — jenis
          bahan/kemasan/menu/produk, pemisah titik koma atau koma. Baris duplikat
          (nama+jenis sudah ada) dilewati, jadi file yang sama aman diimport ulang.
        </p>
        <button onClick={async () => {
          const example = await api.importCsv.example().catch(() => null);
          downloadText(example?.filename ?? "template-import-usahaku.csv",
            example?.content ?? CSV_TEMPLATE);
          onToast("Template CSV diunduh");
        }} className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
          <Icon name="clipboard" size={18} /> Unduh Template CSV
        </button>
        <input ref={fileRef} type="file" accept=".csv,text/csv,text/plain"
          className="hidden" aria-label="Pilih file CSV"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) await preview(await f.text(), f.name);
          }} />
        <button onClick={() => fileRef.current?.click()}
          className="btn-primary flex w-full items-center justify-center gap-2 text-[14px]">
          <Icon name="plus" size={18} /> Pilih File CSV
        </button>
        <Field label="Atau tempel isi CSV">
          <textarea className="input min-h-24 py-2.5 font-mono text-[12px]" value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder={"nama;jenis;satuan;harga_jual;stok_awal;nilai_stok_awal;stok_minimum;barcode\nBeras;bahan;kg;0;10;140000;5;"} />
        </Field>
        <button disabled={!paste.trim()}
          onClick={() => void preview(paste, "teks tempelan")}
          className="btn-outline flex w-full items-center justify-center text-[14px]">
          Pratinjau Tempelan
        </button>
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      </section>

      {rows && (
        <section className="space-y-2.5">
          <p className="num px-0.5 text-[13px] text-slate-500 dark:text-zinc-400">
            {fileName} · {rows.length} baris ·{" "}
            <strong className="text-emerald-700 dark:text-emerald-400">{valid.length} valid</strong> ·{" "}
            <strong className="text-amber-700 dark:text-amber-400">{dups.length} duplikat</strong> ·{" "}
            <strong className="text-rose-600 dark:text-rose-400">{errors.length} error</strong>
          </p>
          <div className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800">
            {rows.map((r) => (
              <div key={r.line} className="flex min-h-[52px] items-center gap-2.5 px-3.5 py-2">
                <span className="num w-8 shrink-0 text-[12px] text-slate-500 dark:text-zinc-400">
                  #{r.line}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">
                    {r.name || "(tanpa nama)"}
                  </span>
                  <span className="num block truncate text-[12px] text-slate-500 dark:text-zinc-400">
                    {r.status === "error"
                      ? r.message
                      : `${r.kind} · ${r.unit}` +
                        (r.sellPriceRupiah > 0 ? ` · jual ${rupiah(r.sellPriceRupiah)}` : "") +
                        (r.openingStockMilli > 0
                          ? ` · stok awal ${fmtQty(r.openingStockMilli)} ${r.unit} (${rupiah(r.openingCostRupiah)})`
                          : "") +
                        (r.status === "duplikat" ? ` · ${r.message}` : "")}
                  </span>
                </span>
                {statusBadge(r)}
              </div>
            ))}
          </div>
          {errors.length > 0 && (
            <WarnBox>
              {errors.length} baris error tidak akan diimport. Perbaiki di file
              lalu pilih ulang — baris valid tetap bisa diimport sekarang.
            </WarnBox>
          )}
          <button disabled={busy || valid.length === 0} onClick={() => void doImport()}
            className="btn-primary flex w-full items-center justify-center text-[15px]">
            {busy ? "Mengimport…" : valid.length > 0
              ? `Import ${valid.length} Item Valid`
              : "Tidak Ada Baris Valid Baru"}
          </button>
        </section>
      )}

      {result && (
        <Sheet title="Hasil Import" onClose={() => setResult(null)}>
          <div className="space-y-3.5">
            <p className="num text-[14px] leading-6">
              <strong>{result.imported} item</strong> berhasil masuk.
              {result.failed.length > 0 && (
                <> {result.failed.length} baris gagal di tengah jalan:</>
              )}
            </p>
            {result.failed.map((f) => (
              <p key={f.line} className="text-[13px] text-rose-600 dark:text-rose-400">
                Baris #{f.line}: {f.message}
              </p>
            ))}
            <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
              Pratinjau di belakang sudah diperbarui — baris yang baru masuk
              kini berstatus duplikat, jadi import ulang file ini menambah 0 data.
            </p>
            <button onClick={() => setResult(null)}
              className="btn-primary flex w-full items-center justify-center text-[14px]">
              Selesai
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}
