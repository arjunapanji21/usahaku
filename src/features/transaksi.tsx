import { useEffect, useState } from "react";
import {
  api, errMsg, isDebtTx, isPurchase, isVoidTx, kindLabel, statusLabel,
  type TxDetail, type TxSummary,
} from "../lib/api";
import { fmtDateTime, fmtQty, rupiah } from "../lib/format";
import { Icon, type IconName } from "../components/icons";
import { ErrorBox, Field, Loading, Sheet, SoftBadge } from "../components/ui";

/** Shared transaction row + detail sheet (Beranda aktivitas, Riwayat
 *  Belanja). Void is reasoned and reverses stock + kas/hutang in core. */

const KIND_ICON: Record<string, IconName> = {
  Belanja: "clipboard", Penjualan: "cart", Produksi: "factory",
  Biaya: "wallet", Pendapatan: "trending",
};

export function TxRow({ tx, onOpen }: { tx: TxSummary; onOpen: (id: number) => void }) {
  const label = kindLabel(tx.kind);
  const badge = statusLabel(tx.status);
  const voided = isVoidTx(tx);
  const out = isPurchase(tx.kind);
  return (
    <button onClick={() => onOpen(tx.id)}
      className="flex min-h-[56px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
        <Icon name={KIND_ICON[label] ?? "receipt"} size={19} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className={`truncate text-[15px] leading-5 font-medium ${voided ? "text-slate-400 line-through dark:text-zinc-500" : ""}`}>
            {label}{tx.note ? ` · ${tx.note}` : ""}
          </span>
          {badge && <SoftBadge tone={voided ? "rose" : "amber"}>{badge}</SoftBadge>}
        </span>
        <span className="num mt-0.5 block truncate text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
          {fmtDateTime(tx.created_at)}
        </span>
      </span>
      <span className={`num shrink-0 text-[14px] font-bold ${voided ? "text-slate-400 line-through dark:text-zinc-500" : out ? "text-rose-600 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}`}>
        {out ? "−" : "+"}{rupiah(tx.total_rupiah)}
      </span>
    </button>
  );
}

export function TxDetailSheet({ id, onClose, onChanged, onToast }: {
  id: number; onClose: () => void; onChanged: () => void; onToast: (m: string) => void;
}) {
  const [tx, setTx] = useState<TxDetail | null>(null);
  const [error, setError] = useState("");
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState("");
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

  const doVoid = async () => {
    if (!reason.trim()) return setError("Alasan pembatalan wajib diisi");
    setBusy(true); setError("");
    try {
      await api.transactions.void(id, reason.trim());
      onToast("Transaksi dibatalkan — stok dan kas/hutang dikembalikan");
      onChanged();
      onClose();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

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
              {tx.note && <p className="mt-1 text-[13px] text-slate-600 dark:text-zinc-300">{tx.note}</p>}
            </div>
            {statusLabel(tx.status) && (
              <SoftBadge tone={isVoidTx(tx) ? "rose" : "amber"}>{statusLabel(tx.status)}</SoftBadge>
            )}
          </div>

          {tx.lines.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-zinc-800">
              <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                {tx.lines.map((l, i) => (
                  <div key={i} className="flex items-center gap-3 px-3.5 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-medium">{l.item_name}</span>
                      <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                        {fmtQty(l.qty_milli)} {l.unit} × {rupiah(l.unit_price_rupiah)}/{l.unit}
                      </span>
                    </span>
                    <span className="num shrink-0 text-[14px] font-semibold">
                      {rupiah(Math.round((l.qty_milli * l.unit_price_rupiah) / 1000))}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1 text-[13px]">
            {tx.payments.length > 0 ? tx.payments.map((p, i) => (
              <p key={i} className="flex justify-between">
                <span className="text-slate-500 capitalize dark:text-zinc-400">Bayar {p.method}</span>
                <span className="num font-semibold">{rupiah(p.amount_rupiah)}</span>
              </p>
            )) : isDebtTx(tx) && !isVoidTx(tx) && (
              <p className="flex justify-between">
                <span className="text-slate-500 dark:text-zinc-400">Pembayaran</span>
                <span className="font-semibold text-amber-700 dark:text-amber-400">Bayar nanti (hutang supplier)</span>
              </p>
            )}
          </div>

          {isVoidTx(tx) && tx.void_reason && (
            <p className="rounded-xl bg-rose-500/10 px-3 py-2.5 text-[13px] leading-5 text-rose-700 dark:text-rose-300">
              Dibatalkan: {tx.void_reason}
            </p>
          )}

          {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}

          {isPurchase(tx.kind) && !isVoidTx(tx) && (
            voiding ? (
              <div className="space-y-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
                <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
                  Membatalkan belanja ini mengembalikan stok dan kas/hutang seperti
                  sebelum belanja. Catatan pembatalan tetap tersimpan.
                </p>
                <Field label="Alasan pembatalan">
                  <input className="input" autoFocus value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Mis. salah catat harga" />
                </Field>
                <div className="flex gap-2.5">
                  <button onClick={() => setVoiding(false)} disabled={busy}
                    className="btn-outline flex-1 text-[14px]">Kembali</button>
                  <button onClick={doVoid} disabled={busy || !reason.trim()}
                    className="btn-danger flex-[2] text-[14px]">
                    {busy ? "Membatalkan…" : "Ya, Batalkan"}
                  </button>
                </div>
              </div>
            ) : (
              <button onClick={() => setVoiding(true)}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 px-4 text-[14px] font-semibold text-rose-600 transition active:scale-[0.98] dark:text-rose-400">
                <Icon name="ban" size={18} /> Batalkan Transaksi
              </button>
            )
          )}
        </div>
      )}
    </Sheet>
  );
}
