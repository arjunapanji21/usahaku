import { useEffect } from "react";
import { Icon, type IconName } from "./icons";
import { groupMoneyInput } from "../lib/format";

/** Shared presentational primitives (clean-ui mobile, DESIGN.md §6).
 *  Density scale: body 14px, KPI 19px, card radius 14/padding 12, targets >= 44px. */

export function Kpi({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <section className="card min-w-0 px-3 py-2.5">
      <p className="truncate text-[11.5px] leading-[14px] font-medium text-slate-500 dark:text-zinc-400">{label}</p>
      <p className="num mt-0.5 truncate text-[19px] leading-[23px] font-bold tracking-tight">{value}</p>
      <p className="truncate text-[11px] leading-[14px] text-slate-500 dark:text-zinc-400">{note}</p>
    </section>
  );
}

/** Honest empty state: explanation + exactly one CTA. Semua fitur v1 sudah
 *  dibangun (S12) — tidak ada lagi label placeholder di UI. */
export function EmptyState({ icon, title, body, cta, onCta }: {
  icon: IconName; title: string; body: string;
  cta?: string; onCta?: () => void;
}) {
  return (
    <section className="card px-3 py-4 text-center">
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
        <Icon name={icon} size={20} />
      </div>
      <h2 className="mt-2 text-[14px] font-semibold">{title}</h2>
      <p className="mx-auto mt-0.5 max-w-[280px] text-[12.5px] leading-[18px] text-slate-500 dark:text-zinc-400">{body}</p>
      {cta && onCta && (
        <button onClick={onCta} className="btn-primary mx-auto mt-2.5 flex w-full max-w-[280px] items-center justify-center text-[14px]">
          {cta}
        </button>
      )}
    </section>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="px-0.5 text-[14px] leading-[18px] font-semibold">{children}</h2>;
}

export type BadgeTone = "amber" | "rose" | "emerald" | "slate";
const TONES: Record<BadgeTone, string> = {
  amber: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  rose: "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-400",
  emerald: "border-emerald-600/25 bg-emerald-600/10 text-emerald-700 dark:text-emerald-400",
  slate: "border-slate-300/60 bg-slate-500/10 text-slate-600 dark:border-zinc-700 dark:text-zinc-300",
};
export function SoftBadge({ tone = "slate", children }: { tone?: BadgeTone; children: React.ReactNode }) {
  return <span className={`badge shrink-0 ${TONES[tone]}`}>{children}</span>;
}

/** Bottom sheet: the one form container (DESIGN.md §6). Scrolls internally,
 *  safe-area padded, closes on backdrop tap / Escape / X (44px). */
export function Sheet({ title, onClose, children }: {
  title: string; onClose: () => void; children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className="sheet-up pb-safe absolute inset-x-0 bottom-0 mx-auto flex max-h-[92dvh] max-w-md flex-col rounded-t-3xl bg-white dark:bg-zinc-900">
        <div className="shrink-0 px-3.5 pt-2">
          <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-slate-300 dark:bg-zinc-700" aria-hidden />
          <div className="flex items-center justify-between gap-2">
            <h2 className="min-w-0 truncate text-[15px] font-bold">{title}</h2>
            <button onClick={onClose} aria-label="Tutup"
              className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-500 transition active:bg-slate-100 dark:text-zinc-400 dark:active:bg-zinc-800">
              <Icon name="x" size={20} />
            </button>
          </div>
        </div>
        <div className="overflow-y-auto px-3.5 pt-0.5 pb-3.5">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, hint, error, children }: {
  label: string; hint?: string; error?: string; children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[12.5px] font-semibold">{label}</span>
      {children}
      {error
        ? <span className="mt-1 block text-[11.5px] font-medium text-rose-600 dark:text-rose-400">{error}</span>
        : hint && <span className="mt-1 block text-[11.5px] leading-[14px] text-slate-500 dark:text-zinc-400">{hint}</span>}
    </label>
  );
}

/** Rupiah input: groups thousands as typed, value stays a grouped string. */
export function MoneyInput({ value, onChange, placeholder, autoFocus }: {
  value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean;
}) {
  return (
    <span className="relative block">
      <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[13px] font-semibold text-slate-500 dark:text-zinc-400">Rp</span>
      <input className="input num pl-10" inputMode="numeric" autoFocus={autoFocus}
        value={value} placeholder={placeholder ?? "0"}
        onChange={(e) => onChange(groupMoneyInput(e.target.value))} />
    </span>
  );
}

export function Toggle({ checked, onChange, label, hint }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
      className="flex min-h-11 w-full items-center justify-between gap-3 text-left">
      <span className="min-w-0">
        <span className="block text-[14px] font-semibold">{label}</span>
        {hint && <span className="block text-[11.5px] leading-[14px] text-slate-500 dark:text-zinc-400">{hint}</span>}
      </span>
      <span aria-hidden className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${checked ? "bg-emerald-600" : "bg-slate-300 dark:bg-zinc-700"}`}>
        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${checked ? "left-[22px]" : "left-0.5"}`} />
      </span>
    </button>
  );
}

/** Segmented control for tabs (Stok kinds, Belanja Catat/Riwayat). */
export function Segmented<T extends string>({ options, value, onChange, label }: {
  options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string;
}) {
  return (
    <div role="tablist" aria-label={label}
      className="grid rounded-xl bg-slate-200/70 p-1 dark:bg-zinc-800"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}>
      {options.map((o) => (
        <button key={o.id} role="tab" aria-selected={value === o.id} onClick={() => onChange(o.id)}
          className={`min-h-11 truncate rounded-lg px-1 text-[12.5px] font-semibold transition ${
            value === o.id
              ? "bg-white text-slate-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-50"
              : "text-slate-600 dark:text-zinc-400"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function BackRow({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="-mt-1 flex items-center gap-1">
      <button onClick={onBack} aria-label="Kembali"
        className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition active:bg-slate-200/60 dark:active:bg-zinc-800">
        <Icon name="arrowLeft" size={20} />
      </button>
      <h1 className="truncate text-[16px] font-bold tracking-tight">{title}</h1>
    </div>
  );
}

export function Loading({ label = "Memuat…" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2.5 py-8 text-[13px] font-medium text-slate-500 dark:text-zinc-400">
      <span aria-hidden className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-600 dark:border-zinc-700 dark:border-t-emerald-400" />
      {label}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <section className="card px-3 py-4 text-center" role="alert">
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400">
        <Icon name="alert" size={20} />
      </div>
      <p className="mx-auto mt-2 max-w-[300px] text-[12.5px] leading-[18px] text-slate-600 dark:text-zinc-300">{message}</p>
      <button onClick={onRetry} className="btn-outline mx-auto mt-2.5 flex w-full max-w-[280px] items-center justify-center text-[14px]">
        Coba Lagi
      </button>
    </section>
  );
}

/** Inline warning (e.g. gas/listrik belongs in Kas, DESIGN.md §3). */
export function WarnBox({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-2 rounded-[14px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12.5px] leading-[18px] text-amber-800 dark:text-amber-300">
      <Icon name="alert" size={17} className="mt-0.5 shrink-0" />
      <p>{children}</p>
    </div>
  );
}
