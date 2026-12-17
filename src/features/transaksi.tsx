import { useEffect, useState } from "react";
import {
  api, errMsg, isDebtTx, isPurchase, isVoidTx, kindLabel, statusLabel,
  type TxDetail, type TxSummary,
} from "../lib/api";
import { fmtDateTime, fmtQty, rupiah } from "../lib/format";
import { Icon, type IconName } from "../components/icons";
import { ErrorBox, Field, Loading, Segmented, Sheet, SoftBadge } from "../components/ui";
import { KvRow, Stepper, VoidButton, VoidForm, newIdemKey } from "./shared";

/** Shared transaction row + detail sheet (Beranda aktivitas, Riwayat
 *  Belanja/Penjualan, ledger Kas). Void is reasoned and reverses stock +
 *  kas/hutang/piutang in core; retur penjualan hanya sekali per penjualan
 *  (ditegakkan core) dan diajukan dari detail penjualan di sini. */

const KIND_ICON: Record<string, IconName> = {
  Belanja: "clipboard", Penjualan: "cart", Produksi: "factory",
  Biaya: "wallet", Pendapatan: "trending", Retur: "undo",
  "DP Pesanan": "receipt", Pelunasan: "check",
  "Ambil Uang Pemilik": "users", "Tambah Modal": "banknote",
};

export const PAYMENT_LABEL: Record<string, string> = {
  tunai: "Tunai", qris: "QRIS", bon: "Bon (bayar nanti)",
  hutang: "Hutang supplier", dp: "DP terbayar",
};
export const paymentLabel = (m: string) => PAYMENT_LABEL[m.toLowerCase()] ?? m;

const OUT_KINDS = ["belanja", "biaya", "prive", "retur"];
export const isOutKind = (kind: string) =>
  isPurchase(kind) || OUT_KINDS.includes(kind.toLowerCase());

export function TxRow({ tx, onOpen }: { tx: TxSummary; onOpen: (id: number) => void }) {
  const label = kindLabel(tx.kind);
  const badge = statusLabel(tx.status);
  const voided = isVoidTx(tx);
  const out = isOutKind(tx.kind);
  const sub = [tx.customer_name, tx.category_name, tx.note].filter(Boolean).join(" · ");
  return (
    <button onClick={() => onOpen(tx.id)}
      className="flex min-h-[52px] w-full items-center gap-2.5 px-3 py-2.5 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
        <Icon name={KIND_ICON[label] ?? "receipt"} size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className={`line-clamp-2 min-w-0 text-[14px] leading-[19px] font-medium ${voided ? "text-slate-500 line-through dark:text-zinc-400" : ""}`}>
            {label}{sub ? ` · ${sub}` : ""}
          </span>
          {badge && <SoftBadge tone={voided ? "rose" : "amber"}>{badge}</SoftBadge>}
        </span>
        <span className="num mt-0.5 block truncate text-[11.5px] leading-4 text-slate-500 dark:text-zinc-400">
          {fmtDateTime(tx.created_at)}
        </span>
      </span>
      <span className={`num shrink-0 text-[14px] font-bold ${voided ? "text-slate-500 line-through dark:text-zinc-400" : out ? "text-rose-600 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}`}>
        {out ? "−" : "+"}{rupiah(tx.total_rupiah)}
      </span>
    </button>
  );
}

/** Kinds the UI offers void for. Produksi has its own detail+void in
 *  Produksi; penyesuaian/opname stays a stock-ledger correction. */
const VOIDABLE = ["belanja", "penjualan", "biaya", "pendapatan", "prive",
  "modal", "pelunasan", "dp", "retur"];

export function TxDetailSheet({ id, onClose, onChanged, onToast }: {
  id: number; onClose: () => void; onChanged: () => void; onToast: (m: string) => void;
}) {
  const [tx, setTx] = useState<TxDetail | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"detail" | "void" | "retur">("detail");
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    setError("");
    api.transactions.get(id)
      .then((t) => { if (live) setTx(t); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [id, nonce]);

  const doVoid = async (reason: string) => {
    setBusy(true); setError("");
    try {
      await api.transactions.void(id, reason);
      onToast("Transaksi dibatalkan — stok dan kas dikembalikan seperti semula");
      onChanged();
      onClose();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  const isSale = tx?.kind.toLowerCase() === "penjualan";
  const voided = tx ? isVoidTx(tx) : false;

  return (
    <Sheet title={tx ? `Detail ${kindLabel(tx.kind)}` : "Detail Transaksi"} onClose={onClose}>
      {!tx && !error && <Loading />}
      {error && !tx && <ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} />}
      {tx && (
        <div className="space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="num text-[20px] leading-6 font-bold tracking-tight">{rupiah(tx.total_rupiah)}</p>
              <p className="num mt-0.5 text-[12px] text-slate-500 dark:text-zinc-400">{fmtDateTime(tx.created_at)}</p>
              {(tx.customer_name || tx.supplier_name || tx.category_name) && (
                <p className="mt-1 text-[13px] text-slate-600 dark:text-zinc-300">
                  {[tx.customer_name, tx.supplier_name, tx.category_name].filter(Boolean).join(" · ")}
                </p>
              )}
              {tx.note && <p className="mt-1 text-[13px] text-slate-600 dark:text-zinc-300">{tx.note}</p>}
            </div>
            {statusLabel(tx.status) && (
              <SoftBadge tone={voided ? "rose" : "amber"}>{statusLabel(tx.status)}</SoftBadge>
            )}
          </div>

          {tx.lines.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-zinc-800">
              <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                {tx.lines.map((l, i) => {
                  const gross = Math.trunc((l.qty_milli * l.unit_price_rupiah) / 1000);
                  return (
                    <div key={i} className="flex items-center gap-3 px-3.5 py-2.5">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-medium">
                          {l.item_name}{l.variant_name ? ` · ${l.variant_name}` : ""}
                          {l.package_id != null && <SoftBadge>Paket</SoftBadge>}
                        </span>
                        <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                          {fmtQty(l.qty_milli)} {l.unit} × {rupiah(l.unit_price_rupiah)}/{l.unit}
                          {l.discount_rupiah > 0 && <> · diskon {rupiah(l.discount_rupiah)}</>}
                          {l.note && <> · {l.note}</>}
                        </span>
                      </span>
                      <span className="num shrink-0 text-[14px] font-semibold">
                        {rupiah(gross - l.discount_rupiah)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-1 text-[13px]">
            {isSale && tx.discount_rupiah > 0 && (
              <>
                <KvRow label="Subtotal" value={rupiah(tx.subtotal_rupiah)} />
                <KvRow label="Diskon" value={`−${rupiah(tx.discount_rupiah)}`} tone="rose" />
                <KvRow label="Total" value={rupiah(tx.total_rupiah)} strong />
              </>
            )}
            {tx.payments.length > 0 ? tx.payments.map((p, i) => (
              <KvRow key={i} label={`Bayar ${paymentLabel(p.method)}`}
                value={rupiah(p.amount_rupiah)} />
            )) : isDebtTx(tx) && !voided && (
              <p className="flex justify-between">
                <span className="text-slate-500 dark:text-zinc-400">Pembayaran</span>
                <span className="font-semibold text-amber-700 dark:text-amber-400">Bayar nanti (hutang supplier)</span>
              </p>
            )}
            {isSale && tx.cash_received_rupiah > 0 && (
              <>
                <KvRow label="Uang diterima" value={rupiah(tx.cash_received_rupiah)} />
                <KvRow label="Kembalian" value={rupiah(tx.change_rupiah)} tone="emerald" />
              </>
            )}
            {tx.bon_override_reason && (
              <p className="pt-1 text-[12px] leading-4 text-amber-700 dark:text-amber-400">
                Bon melewati batas dengan alasan: {tx.bon_override_reason}
              </p>
            )}
          </div>

          {voided && tx.void_reason && (
            <p className="rounded-xl bg-rose-500/10 px-3 py-2.5 text-[13px] leading-5 text-rose-700 dark:text-rose-300">
              Dibatalkan: {tx.void_reason}
            </p>
          )}

          {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}

          {!voided && mode === "detail" && (
            <div className="space-y-2.5">
              {isSale && (
                <button onClick={() => setMode("retur")}
                  className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
                  <Icon name="undo" size={18} /> Retur Penjualan
                </button>
              )}
              {VOIDABLE.includes(tx.kind.toLowerCase()) && (
                <VoidButton onClick={() => setMode("void")} />
              )}
            </div>
          )}
          {!voided && mode === "void" && (
            <VoidForm busy={busy} onCancel={() => setMode("detail")} onConfirm={doVoid}
              explain="Membatalkan transaksi ini membalik stok dan kas/piutang/hutang seperti sebelum transaksi. Catatan pembatalan tetap tersimpan dan tidak bisa dibatalkan dua kali." />
          )}
          {!voided && mode === "retur" && isSale && (
            <ReturForm tx={tx} onCancel={() => setMode("detail")}
              onDone={(refund) => {
                onToast(`Retur tercatat — refund ${rupiah(refund)}, stok kembali`);
                onChanged();
                onClose();
              }} />
          )}
        </div>
      )}
    </Sheet>
  );
}

/** Retur sebagian/semua baris penjualan, beralasan, refund tunai/QRIS.
 *  Hanya sekali per penjualan — retur kedua ditolak core dengan pesan. */
function ReturForm({ tx, onCancel, onDone }: {
  tx: TxDetail; onCancel: () => void; onDone: (refundRupiah: number) => void;
}) {
  const [qtys, setQtys] = useState<number[]>(() => tx.lines.map(() => 0));
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState<"tunai" | "qris">("tunai");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idem] = useState(() => newIdemKey("retur"));
  const anyQty = qtys.some((q) => q > 0);

  const submit = async () => {
    if (!anyQty) return setError("Pilih minimal satu barang yang diretur");
    if (!reason.trim()) return setError("Alasan retur wajib diisi");
    setBusy(true); setError("");
    try {
      const lines = tx.lines
        .map((l, i) => ({ l, qty: qtys[i] }))
        .filter(({ qty }) => qty > 0)
        .map(({ l, qty }) => l.package_id != null
          ? { package_id: l.package_id, qty_milli: qty }
          : { item_id: l.item_id, qty_milli: qty });
      const r = await api.kasir.retur({
        saleTransactionId: tx.id, lines, reason: reason.trim(),
        refundMethod: method, idempotencyKey: idem,
      });
      onDone(r.refund_rupiah);
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
      <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
        Barang retur kembali ke stok dan uangnya dikembalikan. Retur hanya bisa
        diajukan <strong>sekali</strong> untuk penjualan ini, jadi periksa jumlahnya.
      </p>
      <div className="space-y-2.5">
        {tx.lines.map((l, i) => (
          <div key={i} className="flex items-center gap-3">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium">
                {l.item_name}{l.variant_name ? ` · ${l.variant_name}` : ""}
              </span>
              <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                Terjual {fmtQty(l.qty_milli)} {l.unit}
              </span>
            </span>
            <Stepper qtyMilli={qtys[i]} unit={l.unit}
              onChange={(q) => setQtys(qtys.map((x, j) =>
                j === i ? Math.min(q, l.qty_milli) : x))} />
          </div>
        ))}
      </div>
      <Field label="Alasan retur">
        <input className="input" value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="Mis. barang rusak / salah ambil" />
      </Field>
      <Field label="Refund lewat">
        <Segmented label="Metode refund" value={method} onChange={setMethod} options={[
          { id: "tunai", label: "Tunai" }, { id: "qris", label: "QRIS" },
        ]} />
      </Field>
      {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex gap-2.5">
        <button onClick={onCancel} disabled={busy} className="btn-outline flex-1 text-[14px]">Kembali</button>
        <button onClick={submit} disabled={busy || !anyQty || !reason.trim()}
          className="btn-primary flex-[2] text-[14px]">
          {busy ? "Memproses…" : "Simpan Retur"}
        </button>
      </div>
    </div>
  );
}
