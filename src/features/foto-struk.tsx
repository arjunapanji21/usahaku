import { useEffect, useRef, useState } from "react";
import { api, errMsg, type Item } from "../lib/api";
import { fmtQty, groupMoneyInput, parseMoney, parseQty, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import { ItemPicker } from "../components/searchable-select";
import {
  BackRow, EmptyState, Field, Loading, MoneyInput, Sheet, SoftBadge, Toggle, WarnBox,
} from "../components/ui";
import {
  expandAbbreviations, matchItem, parseStruk,
  type OperationalKind, type StrukParse,
} from "./struk-parser";
import { compressPhoto, loadCompression, runOcr } from "./ocr";
import {
  checkDuplicate, loadAliases, saveStruk, type DuplicateHit,
} from "./gelombang2";
import { TxDetailSheet } from "./transaksi";
import { newIdemKey } from "./shared";
import type { ShoppingPrefill } from "./stok";

/** Foto Struk Belanja (S10): kamera/galeri → kompres canvas → OCR
 *  on-device lokal (tesseract.js ind+eng, tanpa internet) → layar cek
 *  wajib → simpan atomik lewat jalur belanja yang sama. Item dikenal
 *  terpilih otomatis (nama/alias), tak dikenal: tambah baru sekali klik
 *  atau hubungkan alias. Gas/listrik ditandai masuk Kas. Peringatan
 *  struk dobel sebelum simpan. OCR gagal → cek manual terisi sebisanya. */

interface CekLine {
  key: number;
  raw: string;
  name: string;
  qty: string;
  unit: string;
  total: string;
  item: Item | null;
  viaAlias: boolean;
  operational: OperationalKind;
  /** true = baris operasional masuk Kas; false = perlakukan item stok. */
  toKas: boolean;
}
let seq = 1;

const guessUnit = (u: string | null) =>
  u === "l" || u === "ltr" ? "liter" : u === "gr" || u === "g" ? "gram" : u ?? "pcs";
const guessKind = (name: string) =>
  /kotak|plastik|kertas|cup|sedotan|sendok|kemasan|kantong/i.test(name) ? "kemasan" : "bahan";

type Phase = "pilih" | "proses" | "cek";

export function FotoStruk({ dataVersion, onChanged, onToast, onBack, onManualPrefill }: {
  dataVersion: number;
  onChanged: () => void;
  onToast: (m: string) => void;
  onBack: () => void;
  onManualPrefill: (lines: ShoppingPrefill[]) => void;
}) {
  const [phase, setPhase] = useState<Phase>("pilih");
  const [items, setItems] = useState<Item[]>([]);
  const [photoUrl, setPhotoUrl] = useState("");
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState("");
  const [ocrError, setOcrError] = useState("");
  const [confidence, setConfidence] = useState<number | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");

  const [supplier, setSupplier] = useState("");
  const [date, setDate] = useState("");
  const [printedTotal, setPrintedTotal] = useState<number | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [lines, setLines] = useState<CekLine[]>([]);
  const [payLater, setPayLater] = useState(false);
  const [note, setNote] = useState("");
  const [pickerFor, setPickerFor] = useState<{ key: number; alias: boolean } | null>(null);
  const [pendingAliases, setPendingAliases] = useState<{ alias: string; itemId: number }[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState<DuplicateHit | null>(null);
  const [viewTx, setViewTx] = useState<number | null>(null);
  const idemRef = useRef(newIdemKey("struk"));
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.items.list(false).then(setItems).catch(() => { /* cek tetap bisa manual */ });
  }, [dataVersion]);

  const toCek = async (parsed: StrukParse) => {
    const aliases = await loadAliases();
    const fresh = await api.items.list(false).catch(() => items);
    setItems(fresh);
    setSupplier(parsed.supplier);
    setDate(parsed.date ?? "");
    setPrintedTotal(parsed.totalRupiah);
    setWarnings(parsed.warnings);
    setLines(parsed.lines.map((l) => {
      const m = l.operational ? null : matchItem(l.name, fresh, aliases);
      return {
        key: seq++, raw: l.raw, name: l.name,
        qty: fmtQty(l.qtyMilli), unit: guessUnit(l.unit),
        total: groupMoneyInput(String(l.totalRupiah)),
        item: m?.item ?? null, viaAlias: !!m?.viaAlias,
        operational: l.operational, toKas: !!l.operational,
      };
    }));
    setPendingAliases([]);
    idemRef.current = newIdemKey("struk");
    setPhase("cek");
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setOcrError(""); setError(""); setProgress(0);
    setProgressLabel("Mengompres foto…");
    setPhase("proses");
    try {
      const level = await loadCompression();
      const photo = await compressPhoto(file, level);
      setPhotoUrl(photo.dataUrl);
      // Foto terkompresi ikut tersimpan atomik bersama belanja di core.
      setPhotoBase64(photo.dataUrl.split(",")[1] ?? null);
      setProgressLabel("Membaca struk di perangkat…");
      const result = await runOcr(photo.blob, (pct, status) => {
        setProgress(pct);
        setProgressLabel(status.includes("recogniz")
          ? "Membaca tulisan struk…" : "Menyiapkan pembaca struk lokal…");
      });
      setConfidence(result.confidence);
      const parsed = parseStruk(result.text);
      if (parsed.lines.length === 0) {
        setOcrError("Tulisan struk tidak terbaca jelas. Coba foto lebih dekat/terang, atau isi manual — yang terbaca sudah kami isikan sebisanya.");
        await toCek({
          ...parsed,
          lines: parsed.lines.length ? parsed.lines : [],
        });
        if (parsed.lines.length === 0) {
          setLines([emptyCekLine()]);
        }
        return;
      }
      await toCek(parsed);
    } catch (e) {
      setPhase("pilih");
      setOcrError(`Pembaca struk lokal gagal jalan di perangkat ini (${errMsg(e)}). Foto tidak dikirim ke mana pun — lanjut isi manual saja.`);
    }
  };

  const emptyCekLine = (): CekLine => ({
    key: seq++, raw: "", name: "", qty: "1", unit: "pcs", total: "",
    item: null, viaAlias: false, operational: null, toKas: false,
  });

  const patch = (key: number, p: Partial<CekLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));

  const sumTotal = lines.reduce((s, l) => s + (parseMoney(l.total) || 0), 0);
  const totalMatch = printedTotal === null ? null : sumTotal === printedTotal;

  const addNewItem = async (line: CekLine) => {
    const name = expandAbbreviations(line.name.trim());
    if (!name) return setError("Isi nama item dulu sebelum tambah baru");
    try {
      const item = await api.items.createFull({
        name, kind: guessKind(name), unit: line.unit || "pcs",
        sellPriceRupiah: 0, minStockMilli: 0,
        openingStockMilli: 0, openingCostRupiah: 0,
      });
      setItems((prev) => [...prev, item]);
      patch(line.key, { item, name, viaAlias: false });
      if (name.toLowerCase() !== line.name.trim().toLowerCase()) {
        setPendingAliases((a) => [...a, { alias: line.name.trim(), itemId: item.id }]);
      }
      onToast(`Item “${item.name}” ditambahkan & terpilih`);
      onChanged();
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const buildSave = () => {
    const stockLines: { itemId: number; name: string; qtyMilli: number; totalRupiah: number }[] = [];
    const opLines: { name: string; kind: "gas" | "listrik"; totalRupiah: number }[] = [];
    for (const l of lines) {
      const total = parseMoney(l.total);
      if (!l.name.trim() && !l.item && Number.isNaN(total)) continue; // baris kosong
      if (Number.isNaN(total) || total < 0) {
        throw new Error(`Harga total “${l.name || "baris"}” belum diisi`);
      }
      if (l.operational && l.toKas) {
        opLines.push({ name: l.name.trim(), kind: l.operational, totalRupiah: total });
        continue;
      }
      if (!l.item) {
        throw new Error(`“${l.name || "Baris"}” belum terhubung ke item — tambah baru atau hubungkan alias dulu`);
      }
      const qty = parseQty(l.qty);
      if (Number.isNaN(qty) || qty <= 0) throw new Error(`Jumlah ${l.item.name} harus lebih dari 0`);
      stockLines.push({
        itemId: l.item.id, name: l.name.trim(),
        qtyMilli: Math.round(qty * 1000), totalRupiah: total,
      });
    }
    if (stockLines.length === 0 && opLines.length === 0) {
      throw new Error("Belum ada baris yang bisa disimpan");
    }
    return { stockLines, opLines };
  };

  const doSave = async (forceDuplicate: boolean) => {
    if (saving) return; // anti dobel-ketuk
    setError("");
    let built: ReturnType<typeof buildSave>;
    try { built = buildSave(); } catch (e) { return setError(errMsg(e)); }
    const aliasByItem = new Map(pendingAliases.map((a) => [a.itemId, a.alias]));
    const input = {
      lines: built.stockLines.map((l) => ({
        ...l, alias: aliasByItem.get(l.itemId) ?? null,
      })),
      operationalLines: built.opLines,
      supplierName: supplier.trim(), date: date || null,
      totalRupiah: sumTotal, payLater, note: note.trim(),
      photoBase64, forceDuplicate,
      idempotencyKey: idemRef.current,
    };
    setSaving(true);
    try {
      if (!forceDuplicate) {
        const dup = await checkDuplicate(input);
        if (dup) { setDuplicate(dup); setSaving(false); return; }
      }
      await saveStruk(input);
      onToast("Struk tersimpan — stok & kas terbarui");
      onChanged();
      onBack();
    } catch (e) {
      setError(errMsg(e).replace(/^STRUK_DOBEL:\s*/, ""));
      setSaving(false);
    }
  };

  /* ------------------------------ pilih ------------------------------ */
  if (phase === "pilih") {
    return (
      <>
        <BackRow title="Foto Struk Belanja" onBack={onBack} />
        <section className="card space-y-3.5 px-4 py-4">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
              <Icon name="camera" size={22} />
            </span>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold">Foto struk, cek, simpan</h2>
              <p className="mt-0.5 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
                Tulisan dibaca <strong>di HP ini</strong> (offline, tanpa internet,
                foto tidak dikirim ke mana pun). Hasil bacaan selalu kamu periksa
                dulu sebelum disimpan.
              </p>
            </div>
          </div>
          {ocrError && <WarnBox>{ocrError}</WarnBox>}
          <input ref={cameraRef} type="file" accept="image/*" capture="environment"
            className="hidden" aria-label="Ambil foto struk dengan kamera"
            onChange={(e) => { void handleFile(e.target.files?.[0]); e.target.value = ""; }} />
          <input ref={galleryRef} type="file" accept="image/*"
            className="hidden" aria-label="Pilih foto struk dari galeri"
            onChange={(e) => { void handleFile(e.target.files?.[0]); e.target.value = ""; }} />
          <button onClick={() => cameraRef.current?.click()}
            className="btn-primary flex w-full items-center justify-center gap-2 text-[15px]">
            <Icon name="camera" size={20} /> Ambil Foto Struk
          </button>
          <button onClick={() => galleryRef.current?.click()}
            className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="receipt" size={18} /> Pilih dari Galeri
          </button>
          <div className="grid grid-cols-2 gap-2.5">
            <button onClick={() => setPasteOpen((v) => !v)}
              className="btn-outline flex items-center justify-center gap-1.5 px-2 text-[13px]">
              <Icon name="clipboard" size={17} /> Tempel Teks Struk
            </button>
            <button onClick={() => {
              setLines([emptyCekLine()]); setSupplier(""); setDate("");
              setPrintedTotal(null); setWarnings([]); setPhase("cek");
            }} className="btn-outline flex items-center justify-center gap-1.5 px-2 text-[13px]">
              <Icon name="pencil" size={17} /> Isi Manual
            </button>
          </div>
          {pasteOpen && (
            <div className="space-y-2.5">
              <Field label="Teks struk" hint="Tempel teks hasil salin dari aplikasi lain; kami uraikan barisnya.">
                <textarea className="input min-h-32 py-2.5" value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={"TOKO BERKAH\nBeras 5 kg 70.000\nTOTAL 70.000"} />
              </Field>
              <button disabled={!pasteText.trim()}
                onClick={() => { setConfidence(null); void toCek(parseStruk(pasteText)); }}
                className="btn-primary flex w-full items-center justify-center text-[14px]">
                Uraikan & Cek
              </button>
            </div>
          )}
          <p className="text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
            Tips: foto tegak, terang, seluruh struk masuk bingkai. Struk thermal
            pudar tetap bisa dikoreksi di layar cek.
          </p>
        </section>
      </>
    );
  }

  /* ------------------------------ proses ------------------------------ */
  if (phase === "proses") {
    return (
      <>
        <BackRow title="Foto Struk Belanja" onBack={onBack} />
        <section className="card space-y-3.5 px-4 py-4">
          {photoUrl && (
            <img src={photoUrl} alt="Foto struk yang sedang dibaca"
              className="mx-auto max-h-72 rounded-xl border border-slate-200 object-contain dark:border-zinc-800" />
          )}
          <div role="status">
            <p className="text-center text-[14px] font-semibold">{progressLabel}</p>
            <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-zinc-800"
              role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-emerald-600 transition-all"
                style={{ width: `${Math.max(4, progress)}%` }} />
            </div>
            <p className="num mt-1.5 text-center text-[12px] text-slate-500 dark:text-zinc-400">
              {progress}% · berjalan offline di perangkat
            </p>
          </div>
          <Loading label="Jangan tutup aplikasi…" />
        </section>
      </>
    );
  }

  /* ------------------------------- cek ------------------------------- */
  return (
    <>
      <BackRow title="Cek Hasil Bacaan Struk" onBack={() => setPhase("pilih")} />
      {photoUrl && (
        <details className="card px-3.5 py-3">
          <summary className="min-h-11 cursor-pointer text-[14px] font-semibold">
            Lihat foto struk
            {confidence !== null && (
              <span className="num ml-2 text-[12px] font-medium text-slate-500 dark:text-zinc-400">
                keyakinan bacaan ±{Math.round(confidence)}%
              </span>
            )}
          </summary>
          <img src={photoUrl} alt="Foto struk asli"
            className="mx-auto mt-2 max-h-96 rounded-xl border border-slate-200 object-contain dark:border-zinc-800" />
        </details>
      )}
      {ocrError && <WarnBox>{ocrError}</WarnBox>}
      {warnings.map((w) => <WarnBox key={w}>{w}</WarnBox>)}

      <section className="card grid grid-cols-2 gap-3 px-3.5 py-3.5">
        <Field label="Supplier / toko">
          <input className="input" value={supplier}
            onChange={(e) => setSupplier(e.target.value)} placeholder="Mis. Toko Berkah" />
        </Field>
        <Field label="Tanggal struk">
          <input className="input num" type="date" value={date}
            onChange={(e) => setDate(e.target.value)} />
        </Field>
      </section>

      {lines.length === 0 ? (
        <EmptyState icon="receipt" title="Belum ada baris"
          body="Tambah baris manual, atau foto ulang struknya."
          cta="Tambah Baris" onCta={() => setLines([emptyCekLine()])} />
      ) : (
        <div className="space-y-2.5">
          {lines.map((line, idx) => (
            <CekLineCard key={line.key} line={line} index={idx}
              onPatch={(p) => patch(line.key, p)}
              onRemove={() => setLines((ls) => ls.filter((l) => l.key !== line.key))}
              onAddNew={() => void addNewItem(line)}
              onPick={(alias) => setPickerFor({ key: line.key, alias })} />
          ))}
        </div>
      )}
      <button onClick={() => setLines((ls) => [...ls, emptyCekLine()])}
        className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
        <Icon name="plus" size={18} /> Tambah Baris
      </button>

      <section className="card space-y-3.5 px-3.5 py-3.5">
        <div className="space-y-1.5 text-[13px]">
          <p className="flex items-baseline justify-between">
            <span className="text-slate-500 dark:text-zinc-400">Jumlah baris di atas</span>
            <span className="num text-[16px] font-bold">{rupiah(sumTotal)}</span>
          </p>
          {printedTotal !== null && (
            <p className="flex items-center justify-between gap-2">
              <span className="text-slate-500 dark:text-zinc-400">Total tercetak di struk</span>
              <span className="flex items-center gap-2">
                <span className="num font-semibold">{rupiah(printedTotal)}</span>
                {totalMatch
                  ? <SoftBadge tone="emerald">Cocok</SoftBadge>
                  : <SoftBadge tone="amber">Selisih {rupiah(Math.abs(sumTotal - printedTotal))}</SoftBadge>}
              </span>
            </p>
          )}
          {totalMatch === false && (
            <p className="text-[12px] leading-4 text-amber-700 dark:text-amber-400">
              Selisih bisa dari diskon/pajak/baris yang belum terbaca. Yang
              disimpan adalah baris di atas — periksa sebelum simpan.
            </p>
          )}
        </div>
        <Toggle checked={payLater} onChange={setPayLater}
          label="Bayar nanti (hutang supplier)"
          hint="Stok bertambah sekarang, saldo kas berkurang saat dibayar. Baris gas/listrik tetap masuk Kas." />
        <Field label="Catatan (boleh kosong)">
          <input className="input" value={note}
            onChange={(e) => setNote(e.target.value)} placeholder="Mis. belanja mingguan" />
        </Field>
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button onClick={() => void doSave(false)} disabled={saving}
          className="btn-primary flex w-full items-center justify-center text-[15px]">
          {saving ? "Menyimpan…" : `Simpan Belanja · ${rupiah(sumTotal)}`}
        </button>
        <button disabled={saving} onClick={() => {
          const known = lines.filter((l) => l.item && !(l.operational && l.toKas));
          if (known.length === 0) {
            setError("Belum ada baris terhubung item untuk dijadikan belanja manual");
            return;
          }
          onManualPrefill(known.map((l) => ({
            item: l.item!, qtyMilli: Math.round((parseQty(l.qty) || 1) * 1000),
            totalRupiah: parseMoney(l.total) || 0,
          })));
        }} className="btn-outline flex w-full items-center justify-center gap-2 text-[13px]">
          <Icon name="clipboard" size={17} /> Jadikan Belanja Manual (baris dikenal)
        </button>
      </section>

      {pickerFor && (
        <ItemPicker items={items} onClose={() => setPickerFor(null)} onToast={onToast}
          onSelect={(item) => {
            const line = lines.find((l) => l.key === pickerFor.key);
            patch(pickerFor.key, { item, viaAlias: pickerFor.alias });
            if (pickerFor.alias && line?.name.trim()) {
              setPendingAliases((a) => [...a, { alias: line.name.trim(), itemId: item.id }]);
              onToast(`“${line.name.trim()}” diingat sebagai ${item.name}`);
            }
            setItems((prev) => prev.some((i) => i.id === item.id) ? prev : [...prev, item]);
            setPickerFor(null);
          }} />
      )}

      {duplicate && (
        <Sheet title="Struk Ini Mungkin Sudah Tercatat" onClose={() => setDuplicate(null)}>
          <div className="space-y-3.5">
            <WarnBox>
              Belanja dari <strong>{duplicate.supplier || "supplier sama"}</strong>
              {duplicate.date && <> tanggal <span className="num">{duplicate.date}</span></>}
              {" "}senilai <span className="num font-semibold">{rupiah(duplicate.totalRupiah)}</span>
              {" "}sudah ada ({duplicate.reasons.join(", ")}). Menyimpan lagi
              akan menggandakan stok & kas.
            </WarnBox>
            <div className="grid grid-cols-3 gap-2.5">
              <button disabled={duplicate.transactionId === null}
                onClick={() => duplicate.transactionId !== null && setViewTx(duplicate.transactionId)}
                className="btn-outline px-2 text-[13px]">
                Lihat
              </button>
              <button onClick={() => setDuplicate(null)}
                className="btn-outline px-2 text-[13px]">Batal</button>
              <button disabled={saving}
                onClick={() => { setDuplicate(null); void doSave(true); }}
                className="btn-danger px-2 text-[13px]">
                Tetap Simpan
              </button>
            </div>
            {duplicate.transactionId === null && (
              <p className="text-[12px] text-slate-500 dark:text-zinc-400">
                Detail transaksi lama tidak tersedia dari sidik jari lokal.
              </p>
            )}
          </div>
        </Sheet>
      )}
      {viewTx !== null && (
        <TxDetailSheet id={viewTx} onClose={() => setViewTx(null)}
          onChanged={onChanged} onToast={onToast} />
      )}
    </>
  );
}

function CekLineCard({ line, index, onPatch, onRemove, onAddNew, onPick }: {
  line: CekLine; index: number;
  onPatch: (p: Partial<CekLine>) => void;
  onRemove: () => void;
  onAddNew: () => void;
  onPick: (alias: boolean) => void;
}) {
  const isKas = !!line.operational && line.toKas;
  return (
    <section className="card space-y-3 px-3.5 py-3.5">
      <div className="flex items-center gap-2">
        <span className="num flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[12px] font-bold text-slate-500 dark:bg-zinc-800 dark:text-zinc-400">
          {index + 1}
        </span>
        <input className="input min-w-0 flex-1 font-semibold" value={line.name}
          aria-label={`Nama item baris ${index + 1}`}
          onChange={(e) => onPatch({ name: e.target.value })}
          placeholder="Nama item seperti di struk" />
        <button onClick={onRemove} aria-label={`Hapus baris ${index + 1}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-rose-600 transition active:bg-rose-500/10 dark:text-rose-400">
          <Icon name="trash" size={19} />
        </button>
      </div>
      {line.raw && line.raw !== line.name && (
        <p className="num truncate text-[11px] text-slate-500 dark:text-zinc-400">
          Terbaca: {line.raw}
        </p>
      )}

      {line.operational && (
        <div className="flex flex-wrap items-center gap-2">
          <SoftBadge tone="amber">
            {line.operational === "gas" ? "Gas" : "Listrik"} — biaya operasional
          </SoftBadge>
          <button onClick={() => onPatch({ toKas: !line.toKas })}
            aria-pressed={isKas}
            className="min-h-11 rounded-xl border border-amber-500/40 px-3 text-[12px] font-semibold text-amber-800 transition active:scale-[0.98] dark:text-amber-300">
            {isKas ? "Masuk Kas ✓ (ketuk bila ini item stok)" : "Sebagai item stok (ketuk untuk masuk Kas)"}
          </button>
        </div>
      )}

      {!isKas && (
        line.item ? (
          <div className="flex items-center gap-2">
            <SoftBadge tone="emerald">
              {line.viaAlias ? "Dikenal dari alias" : "Item dikenal"}
            </SoftBadge>
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
              {line.item.name}
              <span className="num text-slate-500 dark:text-zinc-400">
                {" "}· stok {fmtQty(line.item.stock_milli)} {line.item.unit}
              </span>
            </span>
            <button onClick={() => onPick(false)}
              className="min-h-11 shrink-0 rounded-xl px-2 text-[13px] font-semibold text-emerald-700 dark:text-emerald-400">
              Ganti
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-[13px] text-amber-700 dark:text-amber-400">
              <Icon name="alert" size={16} className="shrink-0" />
              Belum dikenal — tambah baru atau hubungkan ke item yang ada.
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button onClick={onAddNew}
                className="btn-primary flex items-center justify-center gap-1.5 px-2 text-[13px]">
                <Icon name="plus" size={17} /> Tambah Baru
              </button>
              <button onClick={() => onPick(true)}
                className="btn-outline flex items-center justify-center gap-1.5 px-2 text-[13px]">
                <Icon name="search" size={17} /> Hubungkan Alias
              </button>
            </div>
          </div>
        )
      )}

      <div className="grid grid-cols-[1fr_1.4fr] gap-3">
        <Field label={`Jumlah${line.item ? ` (${line.item.unit})` : ` (${line.unit})`}`}>
          <input className="input num" inputMode="decimal" value={line.qty}
            onChange={(e) => onPatch({ qty: e.target.value })} placeholder="1" />
        </Field>
        <Field label="Harga TOTAL baris ini">
          <MoneyInput value={line.total} onChange={(v) => onPatch({ total: v })} />
        </Field>
      </div>
    </section>
  );
}
