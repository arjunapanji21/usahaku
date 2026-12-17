import { useEffect, useState } from "react";
import { api, errMsg, type Dashboard } from "../lib/api";
import { dayLabel, fmtDate, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import { EmptyState, ErrorBox, Kpi, Loading, SectionTitle } from "../components/ui";
import { TxDetailSheet, TxRow } from "./transaksi";

/** Beranda from the real dashboard DTO. Zero/empty is shown honestly;
 *  no "belum dibangun" badge here anymore (S2/S3 built this screen). */
export function Beranda({ dataVersion, onChanged, onToast, onGoStok, onGoBelanja }: {
  dataVersion: number;
  onChanged: () => void;
  onToast: (m: string) => void;
  onGoStok: () => void;
  onGoBelanja: () => void;
}) {
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [openTx, setOpenTx] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    api.dashboard.get()
      .then((d) => { if (live) { setDash(d); setError(""); } })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [dataVersion, nonce]);

  if (!dash && !error) return <Loading label="Memuat Beranda…" />;
  if (!dash) return <ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} />;

  return (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        <Kpi label="Saldo Kas" value={rupiah(dash.saldo_rupiah)} note="Kas awal + transaksi" />
        <Kpi label="Untung Bersih" value={rupiah(dash.laba_bersih_rupiah)} note="Jual − HPP − operasional" />
        <Kpi label="Piutang Bon" value={rupiah(dash.piutang_rupiah)} note="Belum masuk saldo" />
        <Kpi label="Hutang Supplier" value={rupiah(dash.hutang_rupiah)} note="Belum mengurangi saldo" />
      </div>

      {dash.low_stock_count > 0 && (
        <button onClick={onGoStok}
          className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-left transition active:scale-[0.99]">
          <Icon name="alert" size={20} className="shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] leading-5 font-semibold text-amber-800 dark:text-amber-300">
              {dash.low_stock_count} item stok menipis/habis
            </span>
            <span className="block text-[12px] leading-4 text-amber-700/80 dark:text-amber-400/80">
              Lihat daftar belanja di Stok
            </span>
          </span>
          <Icon name="chevronRight" size={18} className="shrink-0 text-amber-600 dark:text-amber-400" />
        </button>
      )}

      <TrendCard dash={dash} />

      <section>
        <SectionTitle>Aktivitas Terakhir</SectionTitle>
        {dash.recent.length === 0 ? (
          <div className="mt-2">
            <EmptyState icon="receipt" title="Belum ada transaksi"
              body="Belanja yang kamu catat akan tampil di sini dan menggerakkan saldo kas serta stok."
              cta="Catat Belanja Pertama" onCta={onGoBelanja} />
          </div>
        ) : (
          <div className="card mt-2 divide-y divide-slate-100 p-0 dark:divide-zinc-800">
            {dash.recent.map((tx) => <TxRow key={tx.id} tx={tx} onOpen={setOpenTx} />)}
          </div>
        )}
      </section>

      {openTx !== null && (
        <TxDetailSheet id={openTx} onClose={() => setOpenTx(null)}
          onChanged={onChanged} onToast={onToast} />
      )}
    </>
  );
}

function TrendCard({ dash }: { dash: Dashboard }) {
  const days = dash.trend7;
  const [sel, setSel] = useState<number | null>(null);
  const max = Math.max(...days.map((d) => d.total_rupiah), 0);
  const shown = sel !== null && days[sel] ? days[sel] : days[days.length - 1];
  return (
    <section className="card px-3.5 py-3">
      <div className="flex items-baseline justify-between gap-2">
        <SectionTitle>Tren Penjualan 7 Hari</SectionTitle>
        <span className="num shrink-0 text-[12px] text-slate-500 dark:text-zinc-400">
          Hari ini {rupiah(dash.penjualan_hari_ini_rupiah)}
        </span>
      </div>
      <div className="mt-3 flex h-[76px] items-end gap-2">
        {days.map((d, i) => {
          const h = max > 0 ? Math.max(6, Math.round((d.total_rupiah / max) * 56)) : 6;
          const isSel = shown === d;
          return (
            <button key={d.date} onClick={() => setSel(i)}
              aria-label={`${fmtDate(d.date)}: ${rupiah(d.total_rupiah)}`}
              aria-pressed={isSel}
              className="flex min-h-11 flex-1 flex-col items-center justify-end gap-1.5 rounded-lg">
              <span aria-hidden
                className={`w-full rounded-t-md transition-all ${isSel ? "bg-emerald-600 dark:bg-emerald-500" : "bg-emerald-600/25 dark:bg-emerald-400/25"}`}
                style={{ height: `${h}px` }} />
              <span className={`text-[11px] leading-3 font-semibold ${isSel ? "text-emerald-700 dark:text-emerald-400" : "text-slate-400 dark:text-zinc-500"}`}>
                {dayLabel(d.date)}
              </span>
            </button>
          );
        })}
      </div>
      <p className="num mt-2 text-[12px] text-slate-500 dark:text-zinc-400" role="status">
        {max > 0 && shown
          ? `${fmtDate(shown.date)} — ${rupiah(shown.total_rupiah)}`
          : "Belum ada penjualan tercatat. Grafik terisi setelah Kasir dipakai."}
      </p>
    </section>
  );
}
