import { useState } from "react";
import { api, errMsg, type Customer } from "../lib/api";
import { fmtQty, parseMoney, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import { Field, MoneyInput, Sheet, SoftBadge } from "../components/ui";

/** Shared building blocks for S4-S6 screens (Produksi/Kasir/Kas):
 *  stepper, search box, key-value rows, discount control, customer
 *  picker, void-reason form. Money stays integer rupiah; percent
 *  discounts are converted to nominal rupiah here before hitting core. */

export const newIdemKey = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Local YYYY-MM-DD (never UTC-shifted). */
export const dateStr = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const todayStr = () => dateStr(new Date());
export const plusDaysStr = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return dateStr(d);
};
export const isOverdue = (due: string | null) => !!due && due < todayStr();

export function Stepper({ qtyMilli, unit, onChange, minMilli = 0 }: {
  qtyMilli: number; unit?: string;
  onChange: (qtyMilli: number) => void; minMilli?: number;
}) {
  const btn = "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 transition active:scale-95 disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200";
  return (
    <div className="flex items-center gap-1.5">
      <button type="button" aria-label="Kurangi jumlah" className={btn}
        disabled={qtyMilli <= minMilli}
        onClick={() => onChange(Math.max(minMilli, qtyMilli - 1000))}>
        <Icon name="minus" size={18} />
      </button>
      <span className="num min-w-[52px] text-center text-[15px] font-bold">
        {fmtQty(qtyMilli)}{unit ? <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400"> {unit}</span> : null}
      </span>
      <button type="button" aria-label="Tambah jumlah" className={btn}
        onClick={() => onChange(qtyMilli + 1000)}>
        <Icon name="plus" size={18} />
      </button>
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder, label }: {
  value: string; onChange: (v: string) => void; placeholder: string; label: string;
}) {
  return (
    <div className="relative flex-1">
      <Icon name="search" size={18}
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-500 dark:text-zinc-400" />
      <input className="input pl-10" value={value} placeholder={placeholder}
        aria-label={label} onChange={(e) => onChange(e.target.value)} />
      {value && (
        <button onClick={() => onChange("")} aria-label="Hapus pencarian"
          className="absolute top-1/2 right-1 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-slate-500 dark:text-zinc-400">
          <Icon name="x" size={17} />
        </button>
      )}
    </div>
  );
}

export function KvRow({ label, value, strong, tone }: {
  label: string; value: string; strong?: boolean; tone?: "rose" | "emerald" | "amber";
}) {
  const color = tone === "rose" ? "text-rose-600 dark:text-rose-400"
    : tone === "emerald" ? "text-emerald-700 dark:text-emerald-400"
    : tone === "amber" ? "text-amber-700 dark:text-amber-400" : "";
  return (
    <p className="flex items-baseline justify-between gap-3">
      <span className="text-slate-500 dark:text-zinc-400">{label}</span>
      <span className={`num text-right ${strong ? "text-[16px] font-bold" : "font-semibold"} ${color}`}>{value}</span>
    </p>
  );
}

/* ------------------------- discount control ------------------------- */

export interface Discount { mode: "nominal" | "persen"; value: string }
export const noDiscount: Discount = { mode: "nominal", value: "" };

/** Resolve a UI discount to nominal rupiah against a base amount. */
export function discountNominal(d: Discount, baseRupiah: number): number {
  if (baseRupiah <= 0) return 0;
  if (d.mode === "persen") {
    const pct = Number(d.value.replace(",", "."));
    if (!Number.isFinite(pct) || pct <= 0) return 0;
    return Math.min(baseRupiah, Math.round((baseRupiah * Math.min(pct, 100)) / 100));
  }
  const nominal = parseMoney(d.value);
  if (Number.isNaN(nominal) || nominal <= 0) return 0;
  return Math.min(baseRupiah, nominal);
}

export function DiscountControl({ label, discount, baseRupiah, onChange }: {
  label: string; discount: Discount; baseRupiah: number;
  onChange: (d: Discount) => void;
}) {
  const nominal = discountNominal(discount, baseRupiah);
  const seg = (mode: Discount["mode"], text: string) => (
    <button type="button" aria-pressed={discount.mode === mode}
      onClick={() => onChange({ mode, value: "" })}
      className={`min-h-11 flex-1 rounded-lg px-2 text-[13px] font-semibold transition ${
        discount.mode === mode
          ? "bg-white text-slate-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-50"
          : "text-slate-600 dark:text-zinc-400"}`}>
      {text}
    </button>
  );
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2.5">
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{label}</span>
        <div className="flex w-[150px] shrink-0 rounded-xl bg-slate-200/70 p-1 dark:bg-zinc-800">
          {seg("nominal", "Nominal")}
          {seg("persen", "Persen")}
        </div>
      </div>
      {discount.mode === "nominal" ? (
        <MoneyInput value={discount.value}
          onChange={(v) => onChange({ ...discount, value: v })} placeholder="0" />
      ) : (
        <span className="relative block">
          <input className="input num pr-10" inputMode="decimal" value={discount.value}
            placeholder="0" aria-label={`${label} dalam persen`}
            onChange={(e) => onChange({ ...discount, value: e.target.value.replace(/[^\d.,]/g, "") })} />
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[14px] font-semibold text-slate-500 dark:text-zinc-400">%</span>
        </span>
      )}
      {nominal > 0 && (
        <p className="num text-[12px] text-slate-500 dark:text-zinc-400">
          Potongan {rupiah(nominal)} dari {rupiah(baseRupiah)}
        </p>
      )}
    </div>
  );
}

/* ------------------------- customer picker ------------------------- */

/** Searchable customer picker + add-new (bon/DP). Shows bon berjalan and
 *  batas bon as meta so the limit is visible before checkout. */
export function CustomerPicker({ customers, onClose, onSelect, onCreated }: {
  customers: Customer[];
  onClose: () => void;
  onSelect: (c: Customer) => void;
  onCreated: (c: Customer) => void;
}) {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [limit, setLimit] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const q = query.trim().toLowerCase();
  const matches = customers.filter((c) => !q || c.name.toLowerCase().includes(q));

  const create = async () => {
    if (!name.trim()) return setError("Nama pelanggan wajib diisi");
    setBusy(true); setError("");
    try {
      const id = await api.customers.save({
        name: name.trim(), whatsapp: whatsapp.trim() || null,
        bonLimitRupiah: parseMoney(limit) || 0,
      });
      const fresh = (await api.customers.list()).find((c) => c.id === id);
      if (!fresh) throw new Error("Pelanggan tersimpan tapi tidak terbaca ulang");
      onCreated(fresh);
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <Sheet title="Pilih Pelanggan" onClose={onClose}>
      {creating ? (
        <div className="space-y-3.5">
          <Field label="Nama pelanggan">
            <input className="input" autoFocus value={name}
              onChange={(e) => setName(e.target.value)} placeholder="Mis. Bu Sari" />
          </Field>
          <Field label="Nomor WhatsApp (boleh kosong)" hint="Untuk pengingat bon yang sopan">
            <input className="input num" inputMode="tel" value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)} placeholder="08…" />
          </Field>
          <Field label="Batas bon (boleh kosong)" hint="Kosong = tanpa batas. Bon di atas batas butuh alasan.">
            <MoneyInput value={limit} onChange={setLimit} />
          </Field>
          {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
          <div className="flex gap-2.5 pt-1">
            <button onClick={() => setCreating(false)} disabled={busy}
              className="btn-outline flex-1 text-[14px]">Kembali</button>
            <button onClick={create} disabled={busy}
              className="btn-primary flex-[2] text-[14px]">
              {busy ? "Menyimpan…" : "Simpan & Pilih"}
            </button>
          </div>
        </div>
      ) : (
        <>
          <SearchBox value={query} onChange={setQuery}
            placeholder="Cari nama pelanggan…" label="Cari nama pelanggan" />
          <div className="-mx-4 mt-1">
            {matches.length === 0 ? (
              <p className="px-4 pt-4 text-center text-[13px] text-slate-500 dark:text-zinc-400">
                {q ? `Tidak ada pelanggan bernama “${query.trim()}”.` : "Belum ada pelanggan tercatat."}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                {matches.map((c) => (
                  <button key={c.id} onClick={() => onSelect(c)}
                    className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-2 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[15px] leading-5 font-medium">{c.name}</span>
                        {c.outstanding_rupiah > 0 && <SoftBadge tone="amber">Bon berjalan</SoftBadge>}
                      </span>
                      <span className="num mt-0.5 block truncate text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                        {c.outstanding_rupiah > 0
                          ? `Sisa bon ${rupiah(c.outstanding_rupiah)}`
                          : "Tidak ada bon berjalan"}
                        {c.bon_limit_rupiah > 0 && <> · batas {rupiah(c.bon_limit_rupiah)}</>}
                      </span>
                    </span>
                    <Icon name="chevronRight" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
                  </button>
                ))}
              </div>
            )}
          </div>
          <button onClick={() => { setName(query.trim()); setCreating(true); }}
            className="btn-outline mt-4 flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="plus" size={18} />
            {q ? `Tambah pelanggan “${query.trim()}”` : "Tambah pelanggan baru"}
          </button>
        </>
      )}
    </Sheet>
  );
}

/* --------------------------- void form --------------------------- */

/** Reasoned void: explains reversal, requires a reason, anti-dobel is
 *  enforced by core (second void is rejected with its own message). */
export function VoidForm({ explain, busy, onCancel, onConfirm }: {
  explain: string; busy: boolean;
  onCancel: () => void; onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <div className="space-y-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
      <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">{explain}</p>
      <Field label="Alasan pembatalan">
        <input className="input" autoFocus value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Mis. salah catat nominal" />
      </Field>
      <div className="flex gap-2.5">
        <button onClick={onCancel} disabled={busy}
          className="btn-outline flex-1 text-[14px]">Kembali</button>
        <button onClick={() => onConfirm(reason.trim())} disabled={busy || !reason.trim()}
          className="btn-danger flex-[2] text-[14px]">
          {busy ? "Membatalkan…" : "Ya, Batalkan"}
        </button>
      </div>
    </div>
  );
}

export function VoidButton({ onClick, label = "Batalkan Transaksi" }: {
  onClick: () => void; label?: string;
}) {
  return (
    <button onClick={onClick}
      className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 px-4 text-[14px] font-semibold text-rose-600 transition active:scale-[0.98] dark:text-rose-400">
      <Icon name="ban" size={18} /> {label}
    </button>
  );
}
