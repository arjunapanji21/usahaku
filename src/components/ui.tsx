import { Icon, type IconName } from "./icons";

/** Shared presentational primitives (clean-ui mobile, DESIGN.md §6). */

export function Kpi({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <section className="card min-w-0 px-3.5 py-3">
      <p className="truncate text-[12px] font-medium text-slate-500 dark:text-zinc-400">{label}</p>
      <p className="num mt-1 truncate text-[20px] leading-6 font-bold tracking-tight">{value}</p>
      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-zinc-400">{note}</p>
    </section>
  );
}

/** Honest empty state: what will live here, one CTA, small not-built label.
 *  Never a giant placeholder card (Sprint 1 visual-parity fix). */
export function EmptyState({ icon, title, body, cta, onCta }: {
  icon: IconName; title: string; body: string; cta?: string; onCta?: () => void;
}) {
  return (
    <section className="card px-4 py-5 text-center">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
        <Icon name={icon} size={22} />
      </div>
      <h2 className="mt-2.5 text-[15px] font-semibold">{title}</h2>
      <p className="mx-auto mt-1 max-w-[280px] text-[13px] leading-5 text-slate-500 dark:text-zinc-400">{body}</p>
      <span className="badge mt-3 border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-400">
        belum dibangun
      </span>
      {cta && onCta && (
        <button onClick={onCta} className="btn-primary mx-auto mt-3 flex w-full max-w-[280px] items-center justify-center text-[14px]">
          {cta}
        </button>
      )}
    </section>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="px-0.5 text-[15px] font-semibold">{children}</h2>;
}
