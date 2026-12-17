import { useCallback, useEffect, useMemo, useState } from "react";
import { errMsg, isNative } from "../lib/api";
import {
  api79, type CsvKind, type Report, type ReportComponent, type ReportTx,
} from "../lib/api-s79";
import { dayLabel, fmtDate, fmtDateTimeShort, fmtQty, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import {
  BackRow, EmptyState, ErrorBox, Field, Loading, SectionTitle, Sheet, SoftBadge,
} from "../components/ui";
import { dateStr, todayStr } from "./shared";
import { TxDetailSheet } from "./transaksi";

/** S7 Laporan Keuangan. One formula, explained in plain language:
 *  Penjualan − Retur − HPP = Untung Kotor; + Pendapatan Lain − Biaya
 *  Operasional (gas/listrik di sini, DESIGN.md §3) = Untung Bersih.
 *  Prive/modal terpisah dari laba; piutang/hutang/saldo adalah posisi
 *  saat ini. Every number drills down to its transactions. */

type Preset = "hari-ini" | "7" | "30" | "bulan" | "bebas";
const PRESETS: { id: Preset; label: string }[] = [
  { id: "hari-ini", label: "Hari ini" },
  { id: "7", label: "7 hari" },
  { id: "30", label: "30 hari" },
  { id: "bulan", label: "Bulan ini" },
  { id: "bebas", label: "Rentang" },
];

function presetRange(p: Preset): { start: string; end: string } {
  const today = new Date();
  const end = todayStr();
  if (p === "hari-ini") return { start: end, end };
  if (p === "7" || p === "30") {
    const d = new Date(today);
    d.setDate(d.getDate() - (p === "7" ? 6 : 29));
    return { start: dateStr(d), end };
  }
  return { start: dateStr(new Date(today.getFullYear(), today.getMonth(), 1)), end };
}

const periodLabel = (start: string, end: string) =>
  start === end ? fmtDate(start) : `${fmtDate(start)} — ${fmtDate(end)}`;

export function Laporan({ onBack, onToast }: {
  onBack: () => void; onToast: (m: string) => void;
}) {
  const [preset, setPreset] = useState<Preset>("30");
  const [range, setRange] = useState(() => presetRange("30"));
  const [custom, setCustom] = useState(() => presetRange("30"));
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  const [drill, setDrill] = useState<ReportComponent | null>(null);

  useEffect(() => {
    let live = true;
    setError("");
    api79.report.get(range.start, range.end)
      .then((r) => { if (live) setReport(r); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [range, nonce]);

  const choose = (p: Preset) => {
    setPreset(p);
    if (p !== "bebas") setRange(presetRange(p));
  };

  return (
    <>
      <BackRow title="Laporan Keuangan" onBack={onBack} />

      <div role="tablist" aria-label="Periode laporan"
        className="grid grid-cols-5 rounded-xl bg-slate-200/70 p-1 dark:bg-zinc-800">
        {PRESETS.map((p) => (
          <button key={p.id} role="tab" aria-selected={preset === p.id}
            onClick={() => choose(p.id)}
            className={`min-h-11 truncate rounded-lg px-0.5 text-[12.5px] font-semibold transition ${
              preset === p.id
                ? "bg-white text-slate-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-50"
                : "text-slate-500 dark:text-zinc-400"}`}>
            {p.label}
          </button>
        ))}
      </div>

      {preset === "bebas" && (
        <form className="card space-y-3 px-3.5 py-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!custom.start || !custom.end) return onToast("Isi tanggal mulai dan selesai");
            if (custom.start > custom.end) return onToast("Tanggal mulai tidak boleh setelah tanggal selesai");
            setRange(custom);
          }}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Dari tanggal">
              <input type="date" className="input num" value={custom.start}
                max={custom.end || undefined}
                onChange={(e) => setCustom({ ...custom, start: e.target.value })} />
            </Field>
            <Field label="Sampai tanggal">
              <input type="date" className="input num" value={custom.end}
                min={custom.start || undefined} max={todayStr()}
                onChange={(e) => setCustom({ ...custom, end: e.target.value })} />
            </Field>
          </div>
          <button type="submit" className="btn-primary flex w-full items-center justify-center text-[14px]">
            Tampilkan Laporan
          </button>
        </form>
      )}

      {!report && !error && <Loading label="Menghitung laporan…" />}
      {error && !report && (
        <ErrorBox message={`Laporan tidak terbaca: ${error}`}
          onRetry={() => setNonce((n) => n + 1)} />
      )}

      {report && (
        <>
          <p className="num flex flex-wrap items-center gap-2 px-0.5 text-[12.5px] text-slate-500 dark:text-zinc-400">
            <span>{periodLabel(report.start_date, report.end_date)}</span>
            {report.example && <SoftBadge tone="amber">data contoh pratinjau</SoftBadge>}
            {!isNative && !report.example && <SoftBadge tone="slate">pratinjau browser</SoftBadge>}
          </p>

          {!report.has_data ? (
            <EmptyState icon="chart" title="Belum ada transaksi di periode ini"
              body="Tidak ada penjualan, biaya, atau catatan kas pada tanggal yang dipilih, jadi belum ada untung yang bisa dihitung. Coba periode yang lebih panjang."
              cta="Lihat 30 Hari Terakhir"
              onCta={() => choose("30")} />
          ) : (
            <>
              <section className="card px-4 py-4">
                <p className="text-[12px] font-medium text-slate-500 dark:text-zinc-400">
                  Untung Bersih periode ini
                </p>
                <p className={`num mt-1 text-[28px] leading-8 font-bold tracking-tight ${
                  report.untung_bersih_rupiah < 0 ? "text-rose-600 dark:text-rose-400" : ""}`}>
                  {rupiah(report.untung_bersih_rupiah)}
                </p>
                <p className="num mt-1 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                  Dari {report.jumlah_transaksi} transaksi tercatat. Ketuk angka
                  di bawah untuk melihat transaksi penyusunnya.
                </p>
              </section>

              <section className="card px-3.5 py-2" aria-label="Rincian laba">
                <MoneyRow label="Penjualan" value={report.penjualan_rupiah}
                  onTap={() => setDrill("penjualan")} />
                <MoneyRow label="Retur" value={-report.retur_rupiah}
                  sub="Barang kembali ke toko" onTap={() => setDrill("retur")} />
                <MoneyRow label="Penjualan bersih" value={report.penjualan_bersih_rupiah}
                  subtotal />
                <MoneyRow label="HPP (bahan + kemasan)" value={-report.hpp_rupiah}
                  sub="Tercatat saat terjual"
                  onTap={() => setDrill("hpp")} />
                <MoneyRow label="Untung Kotor" value={report.untung_kotor_rupiah} strong />
                <MoneyRow label="Pendapatan lain" value={report.pendapatan_lain_rupiah}
                  onTap={() => setDrill("pendapatan")} />
                <MoneyRow label="Biaya operasional" value={-report.biaya_operasional_rupiah}
                  sub="Termasuk gas & listrik" onTap={() => setDrill("biaya")} />
                <MoneyRow label="Untung Bersih" value={report.untung_bersih_rupiah}
                  strong last />
              </section>

              {report.biaya_per_kategori.length > 0 && (
                <section className="card px-3.5 py-3.5">
                  <SectionTitle>Biaya Operasional per Kategori</SectionTitle>
                  <p className="mt-1 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                    Gas dan listrik dicatat di sini saat dibayar, bukan di HPP.
                    Kemasan masuk HPP lewat stok — tidak dihitung dua kali.
                  </p>
                  <div className="mt-3 space-y-2.5">
                    {report.biaya_per_kategori.map((c) => (
                      <div key={c.category_name}>
                        <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
                          <span className="min-w-0 truncate font-medium">{c.category_name}</span>
                          <span className="num shrink-0 font-semibold">{rupiah(c.total_rupiah)}</span>
                        </div>
                        <div aria-hidden className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-zinc-800">
                          <div className="h-full rounded-full bg-rose-500/70"
                            style={{ width: `${report.biaya_operasional_rupiah > 0
                              ? Math.max(3, (c.total_rupiah / report.biaya_operasional_rupiah) * 100) : 0}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <InsightCard report={report} />
              <TrendCard report={report} />

              {report.produk_terlaris.length > 0 && (
                <section className="card px-3.5 py-3.5">
                  <SectionTitle>Produk Terlaris</SectionTitle>
                  <p className="mt-1 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                    Omzet sebelum diskon total transaksi; margin = omzet − HPP produk.
                  </p>
                  <ol className="mt-2 divide-y divide-slate-100 dark:divide-zinc-800">
                    {report.produk_terlaris.map((p, i) => (
                      <li key={`${p.item_id ?? p.name}-${i}`}
                        className="flex items-center gap-3 py-2.5">
                        <span aria-hidden className="num flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600/10 text-[12px] font-bold text-emerald-700 dark:text-emerald-400">
                          {i + 1}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-semibold">{p.name}</span>
                          <span className="num block truncate text-[12px] text-slate-500 dark:text-zinc-400">
                            {fmtQty(p.qty_milli)} terjual · HPP {rupiah(p.hpp_rupiah)} ·
                            margin {rupiah(p.omzet_rupiah - p.hpp_rupiah)}
                          </span>
                        </span>
                        <span className="num shrink-0 text-[14px] font-bold">{rupiah(p.omzet_rupiah)}</span>
                      </li>
                    ))}
                  </ol>
                </section>
              )}

              <section className="card px-3.5 py-2" aria-label="Prive dan modal">
                <p className="px-0.5 pt-2 pb-1 text-[12px] font-semibold tracking-wide text-slate-500 uppercase dark:text-zinc-400">
                  Uang pemilik — terpisah dari laba
                </p>
                <MoneyRow label="Prive (ambil pribadi)" value={report.prive_rupiah}
                  sub="Mengurangi saldo, bukan mengurangi untung"
                  onTap={() => setDrill("prive")} />
                <MoneyRow label="Modal masuk" value={report.modal_rupiah}
                  sub="Menambah saldo, bukan menambah untung"
                  onTap={() => setDrill("modal")} last />
              </section>
            </>
          )}

          <section className="card px-3.5 py-2" aria-label="Posisi saat ini">
            <p className="px-0.5 pt-2 pb-1 text-[12px] font-semibold tracking-wide text-slate-500 uppercase dark:text-zinc-400">
              Posisi saat ini (bukan periode)
            </p>
            <MoneyRow label="Piutang (bon belum dibayar)" value={report.piutang_rupiah}
              onTap={() => setDrill("piutang")} />
            <MoneyRow label="Hutang supplier" value={report.hutang_rupiah}
              onTap={() => setDrill("hutang")} />
            <MoneyRow label="Saldo tunai di laci" value={report.saldo_tunai_rupiah} />
            <MoneyRow label="Saldo QRIS" value={report.saldo_qris_rupiah} />
            <MoneyRow label="Saldo total" value={report.saldo_rupiah} strong last />
          </section>

          <ExportCard range={range} onToast={onToast} />
        </>
      )}

      {drill && report && (
        <DrilldownSheet component={drill} range={range} example={Boolean(report.example)}
          onClose={() => setDrill(null)} onToast={onToast} />
      )}
    </>
  );
}

function MoneyRow({ label, value, sub, strong, subtotal, last, onTap }: {
  label: string; value: number; sub?: string;
  strong?: boolean; subtotal?: boolean; last?: boolean; onTap?: () => void;
}) {
  const inner = (
    <>
      <span className="min-w-0 flex-1">
        <span className={`block truncate ${strong ? "text-[15px] font-bold" : "text-[14px] font-medium"}`}>
          {label}
        </span>
        {sub && (
          <span className="block truncate text-[12px] text-slate-500 dark:text-zinc-400">{sub}</span>
        )}
      </span>
      <span className={`num shrink-0 ${strong ? "text-[16px] font-bold" : "text-[14.5px] font-semibold"} ${
        value < 0 ? "text-rose-600 dark:text-rose-400" : ""}`}>
        {rupiah(value)}
      </span>
      {onTap && <Icon name="chevronRight" size={17} className="shrink-0 text-slate-500 dark:text-zinc-400" />}
    </>
  );
  const cls = `flex min-h-[48px] w-full items-center gap-2 px-0.5 py-1.5 text-left ${
    last ? "" : "border-b border-slate-100 dark:border-zinc-800"} ${
    subtotal ? "rounded-lg bg-slate-50 dark:bg-zinc-800/60" : ""}`;
  return onTap ? (
    <button onClick={onTap} className={`${cls} transition active:bg-slate-50 dark:active:bg-zinc-800`}
      aria-label={`${label}: ${rupiah(value)}. Ketuk untuk rincian transaksi`}>
      {inner}
    </button>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

function InsightCard({ report }: { report: Report }) {
  const ins = report.insight_biaya_per_pcs;
  return (
    <section className="card px-3.5 py-3.5">
      <div className="flex items-start justify-between gap-2">
        <SectionTitle>Biaya Jalan Usaha per Pcs</SectionTitle>
        <SoftBadge tone="amber">sudah dihitung</SoftBadge>
      </div>
      {ins.biaya_per_pcs_rupiah !== null ? (
        <>
          <p className="num mt-2 text-[22px] leading-7 font-bold tracking-tight">
            {rupiah(ins.biaya_per_pcs_rupiah)}
            <span className="text-[13px] font-semibold text-slate-500 dark:text-zinc-400"> / pcs terjual</span>
          </p>
          <p className="num mt-1 text-[12.5px] leading-5 text-slate-500 dark:text-zinc-400">
            Biaya operasional {rupiah(ins.biaya_operasional_rupiah)} ÷{" "}
            {fmtQty(ins.pcs_terjual_milli)} pcs terjual, 30 hari terakhir
            ({periodLabel(ins.window_start, ins.window_end)}). Berguna untuk
            mengecek harga jual: HPP + angka ini ≈ modal penuh per pcs.
          </p>
        </>
      ) : (
        <p className="mt-2 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
          Belum ada pcs terjual dalam 30 hari terakhir, jadi biaya per pcs
          belum bisa dihitung.
        </p>
      )}
      <p className="mt-2 rounded-xl bg-amber-500/10 px-3 py-2 text-[12.5px] leading-5 font-medium text-amber-800 dark:text-amber-300">
        {ins.catatan}
      </p>
    </section>
  );
}

function TrendCard({ report }: { report: Report }) {
  const days = report.tren_harian;
  const [sel, setSel] = useState<number | null>(null);
  // Long ranges aggregate to weekly buckets so bars stay tappable.
  const buckets = useMemo(() => {
    if (days.length <= 62) return days.map((d) => ({ label: d.date, total: d.total_rupiah }));
    const out: { label: string; total: number }[] = [];
    for (let i = 0; i < days.length; i += 7) {
      const chunk = days.slice(i, i + 7);
      out.push({ label: chunk[0].date,
        total: chunk.reduce((s, d) => s + d.total_rupiah, 0) });
    }
    return out;
  }, [days]);
  const max = Math.max(...buckets.map((b) => Math.abs(b.total)), 0);
  const shown = sel !== null && buckets[sel] ? buckets[sel] : buckets[buckets.length - 1];
  const weekly = days.length > 62;
  return (
    <section className="card px-3.5 py-3.5">
      <div className="flex items-baseline justify-between gap-2">
        <SectionTitle>Tren Penjualan Bersih</SectionTitle>
        <span className="num shrink-0 text-[12px] text-slate-500 dark:text-zinc-400">
          {weekly ? "per minggu" : "per hari"}
        </span>
      </div>
      {shown && (
        <p className="num mt-1 text-[13px] font-semibold">
          {weekly ? `Minggu mulai ${fmtDate(shown.label)}` : fmtDate(shown.label)}
          {" · "}{rupiah(shown.total)}
        </p>
      )}
      <div className="mt-2 flex h-[84px] items-end gap-[3px]" role="group"
        aria-label="Grafik tren penjualan bersih">
        {buckets.map((b, i) => {
          const h = max > 0 ? Math.max(4, Math.round((Math.abs(b.total) / max) * 62)) : 4;
          const isSel = shown === b;
          return (
            <button key={b.label} onClick={() => setSel(i)}
              aria-label={`${fmtDate(b.label)}: ${rupiah(b.total)}`} aria-pressed={isSel}
              className="flex min-h-11 min-w-0 flex-1 flex-col items-center justify-end rounded">
              <span aria-hidden style={{ height: `${h}px` }}
                className={`w-full rounded-t ${b.total < 0
                  ? "bg-rose-500/70"
                  : isSel ? "bg-emerald-600 dark:bg-emerald-500"
                    : "bg-emerald-600/25 dark:bg-emerald-400/25"}`} />
            </button>
          );
        })}
      </div>
      <div className="num mt-1 flex justify-between text-[11px] text-slate-500 dark:text-zinc-400">
        <span>{days[0] ? `${dayLabel(days[0].date)} ${fmtDate(days[0].date)}` : ""}</span>
        <span>{days.length > 0 ? fmtDate(days[days.length - 1].date) : ""}</span>
      </div>
    </section>
  );
}

/* ---------------- export CSV ---------------- */

const CSV_KINDS: { id: CsvKind; label: string; desc: string; period: boolean }[] = [
  { id: "sales", label: "Penjualan & Retur", desc: "Total = penjualan bersih laporan", period: true },
  { id: "purchases", label: "Belanja", desc: "Bahan & kemasan dari supplier", period: true },
  { id: "cash", label: "Mutasi Kas", desc: "Masuk/keluar + saldo berjalan", period: true },
  { id: "stock", label: "Stok", desc: "Posisi stok & nilai stok saat ini", period: false },
  { id: "receivables_payables", label: "Piutang & Hutang", desc: "Bon pelanggan & hutang supplier saat ini", period: false },
];

/** Share sheet when the platform offers file sharing, else a plain
 *  download. Returns what actually happened so the toast stays honest. */
async function shareOrDownload(filename: string, content: string):
  Promise<"shared" | "downloaded"> {
  const file = new File([content], filename, { type: "text/csv" });
  const nav = navigator as Navigator & {
    canShare?: (d: { files: File[] }) => boolean;
    share?: (d: { files: File[]; title: string }) => Promise<void>;
  };
  if (nav.canShare?.({ files: [file] }) && nav.share) {
    try {
      await nav.share({ files: [file], title: filename });
      return "shared";
    } catch (e) {
      if ((e as Error)?.name === "AbortError") throw e;
      // fall through to download
    }
  }
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return "downloaded";
}

function ExportCard({ range, onToast }: {
  range: { start: string; end: string }; onToast: (m: string) => void;
}) {
  const [busy, setBusy] = useState<CsvKind | null>(null);
  const run = useCallback(async (kind: CsvKind, label: string) => {
    setBusy(kind);
    try {
      const file = await api79.report.exportCsv(kind, range.start, range.end);
      const how = await shareOrDownload(file.filename, file.content);
      onToast(how === "shared"
        ? `CSV ${label} dibagikan (${file.filename})`
        : `CSV ${label} terunduh (${file.filename})`);
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") {
        onToast(`Export gagal: ${errMsg(e)}`);
      }
    } finally {
      setBusy(null);
    }
  }, [range, onToast]);

  return (
    <section className="card px-3.5 py-3.5">
      <SectionTitle>Export CSV</SectionTitle>
      <p className="mt-1 text-[12.5px] leading-5 text-slate-500 dark:text-zinc-400">
        File CSV siap dibuka di Excel/spreadsheet. Di HP, tombol membuka
        menu bagikan bila tersedia; bila tidak, file langsung terunduh.
        Stok dan piutang/hutang adalah posisi saat ini, bukan periode.
      </p>
      <div className="mt-3 space-y-2">
        {CSV_KINDS.map((k) => (
          <button key={k.id} disabled={busy !== null}
            onClick={() => void run(k.id, k.label)}
            className="flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-slate-200 px-3.5 text-left transition active:scale-[0.99] disabled:opacity-50 dark:border-zinc-800">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
              <Icon name="clipboard" size={18} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-semibold">{k.label}</span>
              <span className="block truncate text-[12px] text-slate-500 dark:text-zinc-400">
                {k.desc}{k.period ? " · periode terpilih" : ""}
              </span>
            </span>
            <span className="shrink-0 text-[12.5px] font-bold text-emerald-700 dark:text-emerald-400">
              {busy === k.id ? "Menyiapkan…" : "Export"}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

/* ---------------- drilldown ---------------- */

const DRILL_TITLES: Record<ReportComponent, string> = {
  penjualan: "Rincian Penjualan", retur: "Rincian Retur",
  hpp: "Rincian HPP", biaya: "Rincian Biaya Operasional",
  pendapatan: "Rincian Pendapatan Lain", prive: "Rincian Prive",
  modal: "Rincian Modal Masuk", piutang: "Piutang Terbuka",
  hutang: "Hutang Terbuka",
};
const KIND_LABELS: Record<string, string> = {
  penjualan: "Penjualan", retur: "Retur", biaya: "Biaya",
  pendapatan: "Pendapatan", prive: "Prive", modal: "Modal",
  piutang: "Bon", hutang: "Hutang",
};

function DrilldownSheet({ component, range, example, onClose, onToast }: {
  component: ReportComponent;
  range: { start: string; end: string };
  example: boolean;
  onClose: () => void; onToast: (m: string) => void;
}) {
  const [rows, setRows] = useState<ReportTx[] | null>(null);
  const [error, setError] = useState("");
  const [detailId, setDetailId] = useState<number | null>(null);
  const position = component === "piutang" || component === "hutang";

  useEffect(() => {
    let live = true;
    api79.report.drilldown(component, range.start, range.end)
      .then((r) => { if (live) setRows(r); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [component, range]);

  const amountOf = (t: ReportTx) =>
    component === "hpp"
      ? (t.kind === "retur" ? -t.cogs_rupiah : t.cogs_rupiah)
      : t.total_rupiah;
  const total = (rows ?? []).reduce((s, t) => s + amountOf(t), 0);
  const canOpenDetail = !example && !position;

  return (
    <Sheet title={DRILL_TITLES[component]} onClose={onClose}>
      <div className="space-y-3">
        <p className="num text-[12.5px] text-slate-500 dark:text-zinc-400">
          {position
            ? "Posisi terbuka saat ini — periode laporan tidak mengubah daftar ini."
            : periodLabel(range.start, range.end)}
          {example && " · data contoh pratinjau"}
        </p>
        {!rows && !error && <Loading label="Memuat rincian…" />}
        {error && (
          <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>
        )}
        {rows && rows.length === 0 && (
          <EmptyState icon="list" title="Tidak ada transaksi"
            body="Komponen ini kosong pada periode yang dipilih." />
        )}
        {rows && rows.length > 0 && (
          <>
            <p className="num flex items-baseline justify-between rounded-xl bg-slate-50 px-3.5 py-2.5 text-[13px] dark:bg-zinc-800/60">
              <span className="font-medium text-slate-500 dark:text-zinc-400">
                {rows.length} transaksi · total{component === "hpp" ? " HPP" : ""}
              </span>
              <span className="text-[15px] font-bold">{rupiah(total)}</span>
            </p>
            <ul className="divide-y divide-slate-100 dark:divide-zinc-800">
              {rows.map((t) => {
                const meta = [t.category_name, t.customer_name, t.supplier_name, t.note]
                  .filter(Boolean).join(" · ");
                const body = (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-semibold">
                        {KIND_LABELS[t.kind] ?? t.kind}
                        {meta ? <span className="font-normal text-slate-500 dark:text-zinc-400"> · {meta}</span> : null}
                      </span>
                      <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                        {t.created_at ? fmtDateTimeShort(t.created_at) : "—"} · #{t.id}
                      </span>
                    </span>
                    <span className={`num shrink-0 text-[14px] font-bold ${
                      amountOf(t) < 0 ? "text-rose-600 dark:text-rose-400" : ""}`}>
                      {rupiah(amountOf(t))}
                    </span>
                    {canOpenDetail && (
                      <Icon name="chevronRight" size={16} className="shrink-0 text-slate-500 dark:text-zinc-400" />
                    )}
                  </>
                );
                return (
                  <li key={`${t.kind}-${t.id}`}>
                    {canOpenDetail ? (
                      <button onClick={() => setDetailId(t.id)}
                        className="flex min-h-[52px] w-full items-center gap-2 py-2 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
                        {body}
                      </button>
                    ) : (
                      <div className="flex min-h-[52px] items-center gap-2 py-2">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
            {canOpenDetail && (
              <p className="text-[12px] text-slate-500 dark:text-zinc-400">
                Ketuk transaksi untuk melihat detailnya.
              </p>
            )}
          </>
        )}
      </div>
      {detailId !== null && (
        <TxDetailSheet id={detailId} onClose={() => setDetailId(null)}
          onChanged={() => {}} onToast={onToast} />
      )}
    </Sheet>
  );
}
