import { useEffect, useMemo, useRef, useState } from "react";
import {
  api, errMsg, isOperationalName, type Item, type PurchaseLine, type TxSummary,
} from "../lib/api";
import { fmtQty, groupMoneyInput, parseMoney, parseQty, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import { ItemPicker } from "../components/searchable-select";
import {
  BackRow, EmptyState, ErrorBox, Field, Loading, MoneyInput, Segmented, Toggle, WarnBox,
} from "../components/ui";
import type { ShoppingPrefill } from "./stok";
import { clearDraft, readDraft, useAutosaveDraft } from "../lib/draft";
import { TxDetailSheet, TxRow } from "./transaksi";

/** Belanja Manual nyata (S3): multi-baris, searchable select, satuan beli
 *  konversi eksplisit, harga TOTAL per baris sesuai cara beli (pelajaran
 *  KasirHPP: jangan tanya harga per satuan pakai), bayar nanti = hutang,
 *  idempotency key per form + tombol disable anti dobel. */

interface Line {
  key: number;
  item: Item | null;
  qty: string;
  /** Selected unit name; base unit when equal to item.unit. */
  unitName: string;
  total: string;
}
let lineSeq = 1;
const emptyLine = (): Line => ({ key: lineSeq++, item: null, qty: "", unitName: "", total: "" });

/** Draf form belanja (S12): hanya id item + isian, dipulihkan setelah
 *  reload/crash; dihapus setelah simpan berhasil. */
interface BelanjaDraft {
  lines: { itemId: number | null; qty: string; unitName: string; total: string }[];
  supplier: string; note: string; payLater: boolean;
}
const DRAFT_KEY = "belanja-manual";

const factorOf = (line: Line): number => {
  if (!line.item) return 1000;
  if (line.unitName === line.item.unit) return 1000;
  return line.item.units.find((u) => u.unit_name === line.unitName)?.factor_milli ?? 1000;
};

export function Belanja({ dataVersion, prefill, initialTab, onChanged, onToast, onBack }: {
  dataVersion: number;
  prefill: { lines: ShoppingPrefill[]; nonce: number } | null;
  initialTab: "catat" | "riwayat";
  onChanged: () => void;
  onToast: (m: string) => void;
  onBack: () => void;
}) {
  const [tab, setTab] = useState<"catat" | "riwayat">(initialTab);
  const [items, setItems] = useState<Item[]>([]);
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [supplier, setSupplier] = useState("");
  const [note, setNote] = useState("");
  const [payLater, setPayLater] = useState(false);
  const [pickerFor, setPickerFor] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const idemRef = useRef(newIdemKey());
  const prefillNonce = useRef(0);
  const draftRestored = useRef(false);
  const [draftBanner, setDraftBanner] = useState(false);

  useEffect(() => {
    api.items.list(false).then((list) => {
      setItems(list);
      // Pulihkan draf sekali, setelah katalog termuat (id -> item), dan
      // hanya bila tidak ada prefill daftar belanja yang mengambil alih.
      if (!draftRestored.current && !prefill) {
        draftRestored.current = true;
        const draft = readDraft<BelanjaDraft>(DRAFT_KEY);
        if (draft && (draft.lines.some((l) => l.itemId !== null || l.qty || l.total)
          || draft.supplier || draft.note)) {
          setLines(draft.lines.length ? draft.lines.map((l) => ({
            key: lineSeq++,
            item: list.find((i) => i.id === l.itemId) ?? null,
            qty: l.qty, unitName: l.unitName, total: l.total,
          })) : [emptyLine()]);
          setSupplier(draft.supplier); setNote(draft.note);
          setPayLater(draft.payLater);
          setDraftBanner(true);
        }
      }
    }).catch((e) => setError(errMsg(e)));
    // prefill dibaca sekali saat katalog pertama termuat
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataVersion]);

  const draftValue = useMemo<BelanjaDraft>(() => ({
    lines: lines.map((l) => ({
      itemId: l.item?.id ?? null, qty: l.qty, unitName: l.unitName, total: l.total,
    })),
    supplier, note, payLater,
  }), [lines, supplier, note, payLater]);
  useAutosaveDraft(DRAFT_KEY, draftValue, (d) =>
    !d.supplier && !d.note && !d.payLater
    && d.lines.every((l) => l.itemId === null && !l.qty && !l.total));

  useEffect(() => {
    if (!prefill || prefill.nonce === prefillNonce.current) return;
    prefillNonce.current = prefill.nonce;
    draftRestored.current = true; // prefill menggantikan draf lama
    clearDraft(DRAFT_KEY);
    setDraftBanner(false);
    setTab("catat");
    setLines(prefill.lines.map((p) => ({
      key: lineSeq++, item: p.item,
      qty: fmtQty(p.qtyMilli), unitName: p.item.unit,
      total: p.totalRupiah > 0 ? groupMoneyInput(String(p.totalRupiah)) : "",
    })));
    idemRef.current = newIdemKey();
  }, [prefill]);

  const patch = (key: number, p: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));

  const grandTotal = lines.reduce((s, l) => s + (parseMoney(l.total) || 0), 0);

  const save = async () => {
    const filled = lines.filter((l) => l.item || l.qty.trim() || l.total.trim());
    if (filled.length === 0) return setError("Pilih minimal satu item belanja");
    const payload: PurchaseLine[] = [];
    for (const l of filled) {
      if (!l.item) return setError("Ada baris yang itemnya belum dipilih");
      if (isOperationalName(l.item.name)) {
        return setError(`“${l.item.name}” adalah biaya operasional — catat di Kas → Catat Biaya, bukan belanja bahan`);
      }
      const qty = parseQty(l.qty);
      if (Number.isNaN(qty) || qty <= 0) return setError(`Jumlah ${l.item.name} harus lebih dari 0`);
      const total = parseMoney(l.total);
      if (Number.isNaN(total) || total < 0) {
        return setError(`Harga total ${l.item.name} belum diisi`);
      }
      payload.push({
        item_id: l.item.id,
        qty_milli: Math.round(qty * factorOf(l)),
        total_cost_rupiah: total,
      });
    }
    setSaving(true); setError("");
    try {
      await api.purchase.multi({
        lines: payload, payLater,
        supplierName: supplier.trim(), note: note.trim(),
        idempotencyKey: idemRef.current,
      });
      onToast(payLater
        ? "Belanja tersimpan sebagai hutang supplier — stok terbarui"
        : "Belanja tersimpan — stok dan saldo kas terbarui");
      clearDraft(DRAFT_KEY);
      setDraftBanner(false);
      setLines([emptyLine()]);
      setSupplier(""); setNote(""); setPayLater(false);
      idemRef.current = newIdemKey();
      onChanged();
      setTab("riwayat");
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <BackRow title="Belanja Manual" onBack={onBack} />
      <Segmented label="Belanja" value={tab} onChange={setTab} options={[
        { id: "catat", label: "Catat Belanja" }, { id: "riwayat", label: "Riwayat" },
      ]} />

      {tab === "catat" && draftBanner && (
        <section className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-3">
          <p className="text-[14px] leading-5 font-semibold text-amber-800 dark:text-amber-300">
            Draf belanja dipulihkan
          </p>
          <p className="mt-0.5 text-[12px] leading-4 text-amber-800 dark:text-amber-300">
            Isian yang belum tersimpan dari sesi sebelumnya sudah dikembalikan.
            Periksa dulu sebelum menyimpan.
          </p>
          <button onClick={() => {
              clearDraft(DRAFT_KEY); setDraftBanner(false);
              setLines([emptyLine()]); setSupplier(""); setNote(""); setPayLater(false);
            }}
            className="btn-outline mt-2.5 flex w-full items-center justify-center text-[13px]">
            Hapus Draf, Mulai Kosong
          </button>
        </section>
      )}
      {tab === "riwayat" ? (
        <RiwayatBelanja dataVersion={dataVersion} onChanged={onChanged} onToast={onToast} />
      ) : (
        <>
          <div className="space-y-2.5">
            {lines.map((line, idx) => (
              <LineCard key={line.key} line={line} index={idx}
                canRemove={lines.length > 1}
                onPick={() => setPickerFor(line.key)}
                onPatch={(p) => patch(line.key, p)}
                onRemove={() => setLines((ls) => ls.filter((l) => l.key !== line.key))} />
            ))}
          </div>
          <button onClick={() => setLines((ls) => [...ls, emptyLine()])}
            className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="plus" size={18} /> Tambah Baris
          </button>

          <section className="card space-y-3.5 px-3.5 py-3.5">
            <Field label="Supplier / toko (boleh kosong)">
              <input className="input" value={supplier}
                onChange={(e) => setSupplier(e.target.value)} placeholder="Mis. Toko Berkah" />
            </Field>
            <Field label="Catatan (boleh kosong)">
              <input className="input" value={note}
                onChange={(e) => setNote(e.target.value)} placeholder="Mis. belanja pagi" />
            </Field>
            <Toggle checked={payLater} onChange={setPayLater}
              label="Bayar nanti (hutang supplier)"
              hint="Stok bertambah sekarang, saldo kas berkurang saat dibayar." />
            <div className="flex items-baseline justify-between border-t border-slate-100 pt-3 dark:border-zinc-800">
              <span className="text-[14px] font-semibold">Total belanja</span>
              <span className="num text-[20px] leading-6 font-bold tracking-tight">{rupiah(grandTotal)}</span>
            </div>
            {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
            <button onClick={save} disabled={saving}
              className="btn-primary flex w-full items-center justify-center text-[15px]">
              {saving ? "Menyimpan…" : payLater ? "Simpan sebagai Hutang" : "Simpan Belanja"}
            </button>
          </section>
        </>
      )}

      {pickerFor !== null && (
        <ItemPicker items={items} onClose={() => setPickerFor(null)} onToast={onToast}
          onSelect={(item) => {
            patch(pickerFor, { item, unitName: item.unit });
            setItems((prev) => prev.some((i) => i.id === item.id) ? prev : [...prev, item]);
            setPickerFor(null);
            onChanged();
          }} />
      )}
    </>
  );
}

function newIdemKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `belanja-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function LineCard({ line, index, canRemove, onPick, onPatch, onRemove }: {
  line: Line; index: number; canRemove: boolean;
  onPick: () => void; onPatch: (p: Partial<Line>) => void; onRemove: () => void;
}) {
  const item = line.item;
  const factor = factorOf(line);
  const qty = parseQty(line.qty);
  const baseMilli = item && !Number.isNaN(qty) ? Math.round(qty * factor) : null;
  const lastPerUnit = item
    ? Math.round(((item.last_buy_price_rupiah || item.avg_cost_rupiah) * factor) / 1000)
    : 0;
  const operational = item !== null && isOperationalName(item.name);

  return (
    <section className="card space-y-3 px-3.5 py-3.5">
      <div className="flex items-center gap-2">
        <button onClick={onPick} aria-label={`Pilih item baris ${index + 1}`}
          className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white px-3 text-left transition active:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:active:bg-zinc-800">
          <span className="min-w-0">
            <span className={`block truncate text-[15px] leading-5 font-semibold ${item ? "" : "text-slate-500 dark:text-zinc-400"}`}>
              {item ? item.name : "Pilih item…"}
            </span>
            {item && (
              <span className="num block truncate text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                Stok {fmtQty(item.stock_milli)} {item.unit}
                {lastPerUnit > 0 && <> · terakhir ±{rupiah(lastPerUnit)}/{line.unitName}</>}
              </span>
            )}
          </span>
          <Icon name="search" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
        </button>
        {canRemove && (
          <button onClick={onRemove} aria-label={`Hapus baris ${index + 1}`}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-rose-600 transition active:bg-rose-500/10 dark:text-rose-400">
            <Icon name="trash" size={19} />
          </button>
        )}
      </div>

      {operational && (
        <WarnBox>
          Gas dan listrik adalah biaya operasional, bukan stok. Catat di
          menu <strong>Kas → Catat Biaya</strong>.
        </WarnBox>
      )}

      {item && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Jumlah beli">
              <input className="input num" inputMode="decimal" value={line.qty}
                onChange={(e) => onPatch({ qty: e.target.value })} placeholder="1" />
            </Field>
            <Field label="Satuan beli">
              <span className="relative block">
                <select className="input" value={line.unitName}
                  onChange={(e) => onPatch({ unitName: e.target.value })}>
                  <option value={item.unit}>{item.unit} (satuan pakai)</option>
                  {item.units.map((u) => (
                    <option key={u.unit_name} value={u.unit_name}>{u.unit_name}</option>
                  ))}
                </select>
                <Icon name="chevronDown" size={18}
                  className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-slate-500 dark:text-zinc-400" />
              </span>
            </Field>
          </div>
          {factor !== 1000 && (
            <p className="num -mt-1 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
              1 {line.unitName} = {fmtQty(factor)} {item.unit} — beli per {line.unitName},
              stok dihitung per {item.unit}
              {baseMilli !== null && baseMilli > 0 && <> · stok bertambah {fmtQty(baseMilli)} {item.unit}</>}.
            </p>
          )}
          <Field
            label={`Harga TOTAL baris ini${line.qty.trim() ? ` untuk ${line.qty.trim()} ${line.unitName}` : ""}`}
            hint="Total yang kamu bayar untuk baris ini, bukan harga per satuan.">
            <MoneyInput value={line.total} onChange={(v) => onPatch({ total: v })} />
          </Field>
        </>
      )}
    </section>
  );
}

function RiwayatBelanja({ dataVersion, onChanged, onToast }: {
  dataVersion: number; onChanged: () => void; onToast: (m: string) => void;
}) {
  const [txs, setTxs] = useState<TxSummary[] | null>(null);
  const [error, setError] = useState("");
  const [openTx, setOpenTx] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    api.transactions.list("belanja")
      .then((list) => { if (live) { setTxs(list); setError(""); } })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [dataVersion, nonce]);

  if (!txs && !error) return <Loading label="Memuat riwayat…" />;
  if (!txs) return <ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} />;
  if (txs.length === 0) {
    return (
      <EmptyState icon="history" title="Belum ada riwayat belanja"
        body="Belanja yang kamu simpan tampil di sini. Ketuk untuk melihat detail atau membatalkan." />
    );
  }
  return (
    <>
      <div className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800">
        {txs.map((tx) => <TxRow key={tx.id} tx={tx} onOpen={setOpenTx} />)}
      </div>
      {openTx !== null && (
        <TxDetailSheet id={openTx} onClose={() => setOpenTx(null)}
          onChanged={onChanged} onToast={onToast} />
      )}
    </>
  );
}
