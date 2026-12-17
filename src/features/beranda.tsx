import { lazy, Suspense, useEffect, useState } from "react";
import { api, errMsg, type Dashboard } from "../lib/api";
import { dayLabel, fmtDate, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import { EmptyState, ErrorBox, Kpi, Loading, SectionTitle } from "../components/ui";
import { TxDetailSheet, TxRow } from "./transaksi";
/* Kartu saran harga lazy agar chunk saran-harga tidak ikut muatan awal. */
const SaranHargaCard = lazy(() => import("./saran-harga").then((m) => ({ default: m.SaranHargaCard })));

/** Beranda from the real dashboard DTO. Zero/empty is shown honestly. */
export function Beranda({ dataVersion, onChanged, onToast, onGoStok, onGoBelanja, onGoDaftarBelanja, onGoSaran }: {
  dataVersion: number;
  onChanged: () => void;
  onToast: (m: string) => void;
  onGoStok: () => void;
  onGoBelanja: () => void;
  onGoDaftarBelanja: () => void;
  onGoSaran: () => void;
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
        <button onClick={onGoDaftarBelanja}
          className="flex min-h-11 w-full items-center gap-2.5 rounded-[14px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-left transition active:scale-[0.99]">
          <Icon name="alert" size={18} className="shrink-0 text-amber-700 dark:text-amber-400" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] leading-[17px] font-semibold text-amber-800 dark:text-amber-300">
              {dash.low_stock_count} item stok menipis/habis
            </span>
            <span className="block text-[11.5px] leading-[14px] text-amber-800 dark:text-amber-300">
              Buka daftar belanja — checklist, estimasi, bagikan WA
            </span>
          </span>
          <Icon name="chevronRight" size={16} className="shrink-0 text-amber-700 dark:text-amber-400" />
        </button>
      )}

      <Suspense fallback={null}>
        <SaranHargaCard dataVersion={dataVersion} onChanged={onChanged}
          onToast={onToast} onOpenAll={onGoSaran} />
      </Suspense>

      <div className="grid grid-cols-2 gap-2.5">
        <button onClick={onGoDaftarBelanja}
          className="btn-outline flex items-center justify-center gap-1.5 px-2 text-[13px]">
          <Icon name="list" size={16} /> Daftar Belanja
        </button>
        <button onClick={onGoStok}
          className="btn-outline flex items-center justify-center gap-1.5 px-2 text-[13px]">
          <Icon name="package" size={16} /> Kelola Stok
        </button>
      </div>

      <TrendCard dash={dash} />

      <section>
        <SectionTitle>Aktivitas Terakhir</SectionTitle>
        {dash.recent.length === 0 ? (
          <div className="mt-1.5">
            <EmptyState icon="receipt" title="Belum ada transaksi"
              body="Belanja yang kamu catat akan tampil di sini dan menggerakkan saldo kas serta stok."
              cta="Catat Belanja Pertama" onCta={onGoBelanja} />
          </div>
        ) : (
          <div className="card mt-1.5 divide-y divide-slate-100 p-0 dark:divide-zinc-800">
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
    <section className="card px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <SectionTitle>Tren Penjualan 7 Hari</SectionTitle>
        <span className="num shrink-0 text-[11.5px] text-slate-500 dark:text-zinc-400">
          Hari ini {rupiah(dash.penjualan_hari_ini_rupiah)}
        </span>
      </div>
      <div className="mt-2 flex h-[60px] items-end gap-2">
        {days.map((d, i) => {
          const h = max > 0 ? Math.max(6, Math.round((d.total_rupiah / max) * 44)) : 6;
          const isSel = shown === d;
          return (
            <button key={d.date} onClick={() => setSel(i)}
              aria-label={`${fmtDate(d.date)}: ${rupiah(d.total_rupiah)}`}
              aria-pressed={isSel}
              className="flex min-h-11 flex-1 flex-col items-center justify-end gap-1 rounded-lg">
              <span aria-hidden
                className={`w-full rounded-t-md transition-all ${isSel ? "bg-emerald-600 dark:bg-emerald-500" : "bg-emerald-600/25 dark:bg-emerald-400/25"}`}
                style={{ height: `${h}px` }} />
              <span className={`text-[11px] leading-3 font-semibold ${isSel ? "text-emerald-700 dark:text-emerald-400" : "text-slate-500 dark:text-zinc-400"}`}>
                {dayLabel(d.date)}
              </span>
            </button>
          );
        })}
      </div>
      <p className="num mt-1.5 text-[11.5px] leading-[14px] text-slate-500 dark:text-zinc-400" role="status">
        {max > 0 && shown
          ? `${fmtDate(shown.date)} — ${rupiah(shown.total_rupiah)}`
          : "Belum ada penjualan. Grafik terisi setelah Kasir dipakai."}
      </p>
    </section>
  );
}
