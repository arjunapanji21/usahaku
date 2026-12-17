import { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import {
  BackRow, EmptyState, ErrorBox, Field, Loading, SectionTitle, SoftBadge,
} from "../components/ui";
import {
  loadSuggestions, saveSaranPrefs, saranVisible,
  type PriceSuggestion, type SaranPrefs,
} from "./gelombang2";

/** Saran harga + peringatan margin (S11): dari HPP nyata + biaya jalan
 *  per pcs (insight laporan, tidak dihitung dua kali di laba). Saran
 *  tidak pernah mengubah harga tanpa ketukan "Pakai Harga Saran".
 *  Target margin bisa diatur; saran bisa ditunda 7 hari / diabaikan. */

export function useSuggestions(dataVersion: number) {
  const [suggestions, setSuggestions] = useState<PriceSuggestion[] | null>(null);
  const [prefs, setPrefs] = useState<SaranPrefs | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(() => {
    loadSuggestions()
      .then(({ suggestions: s, prefs: p }) => { setSuggestions(s); setPrefs(p); setError(""); })
      .catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(reload, [reload, dataVersion]);
  return { suggestions, prefs, setPrefs, error, reload };
}

async function applyPrice(s: PriceSuggestion): Promise<void> {
  await api.items.updatePricing(s.item.id, {
    sellPriceRupiah: s.suggestedPriceRupiah,
    wholesalePriceRupiah: s.item.wholesale_price_rupiah,
    wholesaleMinQtyMilli: s.item.wholesale_min_qty_milli,
    barcode: s.item.barcode,
  });
}

function SuggestionRow({ s, prefs, onChanged, onToast, compact }: {
  s: PriceSuggestion; prefs: SaranPrefs;
  onPrefs?: (p: SaranPrefs) => void;
  onChanged: () => void; onToast: (m: string) => void; compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const totalCost = s.costRupiah + s.biayaPerPcsRupiah;
  const dismiss = async (mode: "tunda" | "abaikan", label: string) => {
    try {
      if (mode === "tunda") await api.pricing.snooze(s.item.id, 7);
      else await api.pricing.dismiss(s.item.id);
      onToast(label);
      onChanged(); // muat ulang saran dari core
    } catch (e) { onToast(errMsg(e)); }
  };
  return (
    <div className="space-y-2 px-3.5 py-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="truncate text-[15px] font-semibold">{s.item.name}</span>
            {s.status === "negatif"
              ? <SoftBadge tone="rose">Di bawah HPP</SoftBadge>
              : <SoftBadge tone="amber">Margin tipis</SoftBadge>}
          </p>
          <p className="num mt-0.5 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
            Jual {rupiah(s.currentPriceRupiah)} · HPP {rupiah(s.costRupiah)}
            {s.biayaPerPcsRupiah > 0 && <> + biaya jalan {rupiah(s.biayaPerPcsRupiah)}</>}
            {s.marginPct !== null && <> · margin {s.marginPct}%</>}
            {" "}· target {prefs.targetMarginPct}%
          </p>
          {!compact && (
            <p className="num mt-0.5 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
              Biaya total per {s.item.unit} {rupiah(totalCost)} (HPP dari {s.hppSource.replace(/_/g, " ")})
              {s.suggestedLowRupiah !== null && s.suggestedHighRupiah !== null &&
                <> · rentang saran {rupiah(s.suggestedLowRupiah)}–{rupiah(s.suggestedHighRupiah)}</>}
              {" "}— dibulatkan ke atas per Rp500.
            </p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Saran harga</p>
          <p className="num text-[16px] leading-5 font-bold text-emerald-700 dark:text-emerald-400">
            {rupiah(s.suggestedPriceRupiah)}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            await applyPrice(s);
            onToast(`Harga ${s.item.name} jadi ${rupiah(s.suggestedPriceRupiah)}`);
            onChanged();
          } catch (e) { onToast(errMsg(e)); setBusy(false); }
        }} className="btn-primary flex min-h-11 flex-1 items-center justify-center gap-1.5 px-3 text-[13px]">
          <Icon name="check" size={17} /> Pakai Harga Saran
        </button>
        <button disabled={busy} onClick={() =>
          void dismiss("tunda", `Saran ${s.item.name} ditunda 7 hari`)}
          className="btn-outline min-h-11 px-3 text-[13px]">Tunda</button>
        <button disabled={busy} onClick={() => void dismiss("abaikan", `Saran ${s.item.name} diabaikan`)}
          className="btn-outline min-h-11 px-3 text-[13px]">Abaikan</button>
      </div>
    </div>
  );
}

/** Kartu insight Beranda: hanya tampil bila ada saran yang perlu dilihat. */
export function SaranHargaCard({ dataVersion, onChanged, onToast, onOpenAll }: {
  dataVersion: number; onChanged: () => void;
  onToast: (m: string) => void; onOpenAll: () => void;
}) {
  const { suggestions, prefs, setPrefs } = useSuggestions(dataVersion);
  if (!suggestions || !prefs) return null;
  const visible = suggestions.filter((s) => saranVisible(s, prefs));
  if (visible.length === 0) return null;
  return (
    <section className="card p-0">
      <button onClick={onOpenAll}
        className="flex min-h-[52px] w-full items-center gap-2.5 px-3.5 text-left">
        <Icon name="trending" size={20} className="shrink-0 text-emerald-700 dark:text-emerald-400" />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">Saran Harga ({visible.length})</span>
          <span className="block text-[12px] text-slate-500 dark:text-zinc-400">
            Harga menu di bawah target margin {prefs.targetMarginPct}%
          </span>
        </span>
        <Icon name="chevronRight" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
      </button>
      <div className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-zinc-800 dark:border-zinc-800">
        {visible.slice(0, 2).map((s) => (
          <SuggestionRow key={s.item.id} s={s} prefs={prefs} compact
            onPrefs={setPrefs} onChanged={onChanged} onToast={onToast} />
        ))}
      </div>
    </section>
  );
}

/** Bagian di Stok → Menu. */
export function SaranHargaSection({ dataVersion, onChanged, onToast, onOpenAll }: {
  dataVersion: number; onChanged: () => void;
  onToast: (m: string) => void; onOpenAll: () => void;
}) {
  const { suggestions, prefs, setPrefs } = useSuggestions(dataVersion);
  if (!suggestions || !prefs) return null;
  const visible = suggestions.filter((s) => saranVisible(s, prefs));
  return (
    <section>
      <div className="flex items-center justify-between gap-2">
        <SectionTitle>Saran Harga Menu</SectionTitle>
        <button onClick={onOpenAll}
          className="min-h-11 px-2 text-[13px] font-semibold text-emerald-700 dark:text-emerald-400">
          Atur target margin
        </button>
      </div>
      {visible.length === 0 ? (
        <p className="card mt-2 px-3.5 py-3 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
          {suggestions.length === 0
            ? "Belum ada HPP menu tercatat — produksi dulu, saran harga muncul dari HPP nyata."
            : `Semua harga menu sudah mencapai target margin ${prefs.targetMarginPct}%.`}
        </p>
      ) : (
        <div className="card mt-2 divide-y divide-slate-100 p-0 dark:divide-zinc-800">
          {visible.map((s) => (
            <SuggestionRow key={s.item.id} s={s} prefs={prefs} compact
              onPrefs={setPrefs} onChanged={onChanged} onToast={onToast} />
          ))}
        </div>
      )}
    </section>
  );
}

/** Layar penuh: target margin + semua saran (termasuk yang aman). */
export function SaranHargaScreen({ dataVersion, onChanged, onToast, onBack }: {
  dataVersion: number; onChanged: () => void;
  onToast: (m: string) => void; onBack: () => void;
}) {
  const { suggestions, prefs, setPrefs, error, reload } = useSuggestions(dataVersion);
  const [target, setTarget] = useState("");
  useEffect(() => { if (prefs) setTarget(String(prefs.targetMarginPct)); }, [prefs]);

  if (!suggestions || !prefs) {
    return error
      ? <><BackRow title="Saran Harga" onBack={onBack} /><ErrorBox message={error} onRetry={reload} /></>
      : <><BackRow title="Saran Harga" onBack={onBack} /><Loading label="Menghitung margin…" /></>;
  }
  const visible = suggestions.filter((s) => saranVisible(s, prefs));
  const aman = suggestions.filter((s) => s.status === "aman");
  const saveTarget = async () => {
    const n = Math.round(Number(target.replace(",", ".")));
    if (!Number.isFinite(n) || n < 0 || n > 90) {
      onToast("Target margin harus 0–90%");
      return;
    }
    const next = { ...prefs, targetMarginPct: n };
    setPrefs(next);
    await saveSaranPrefs(next);
    onToast(`Target margin ${n}% disimpan`);
    reload();
  };
  return (
    <>
      <BackRow title="Saran Harga" onBack={onBack} />
      <section className="card space-y-3 px-3.5 py-3.5">
        <Field label="Target margin atas harga jual (%)"
          hint="Saran = (HPP + biaya jalan per pcs) ÷ (1 − target), dibulatkan ke atas per Rp500. Mengubah target tidak mengubah harga apa pun.">
          <div className="flex gap-2.5">
            <input className="input num flex-1" inputMode="numeric" value={target}
              onChange={(e) => setTarget(e.target.value.replace(/[^\d]/g, ""))}
              aria-label="Target margin persen" />
            <button onClick={() => void saveTarget()}
              className="btn-primary shrink-0 px-4 text-[14px]">Simpan</button>
          </div>
        </Field>
        {suggestions.some((x) => x.snoozed || x.dismissed) && (
          <button onClick={async () => {
            for (const x of suggestions.filter((y) => y.snoozed || y.dismissed)) {
              await api.pricing.clearSnooze(x.item.id).catch(() => { /* lanjut */ });
            }
            onToast("Saran yang ditunda/diabaikan ditampilkan lagi");
            reload();
          }} className="btn-outline flex w-full items-center justify-center text-[13px]">
            Tampilkan Lagi Saran yang Ditunda/Diabaikan
          </button>
        )}
      </section>
      {suggestions.length === 0 ? (
        <EmptyState icon="trending" title="Belum ada HPP menu"
          body="Saran harga dihitung dari HPP produksi nyata. Produksi menu dulu, lalu kembali ke sini." />
      ) : (
        <>
          <SectionTitle>Perlu Dilihat ({visible.length})</SectionTitle>
          {visible.length === 0 ? (
            <p className="card px-3.5 py-3 text-[13px] text-slate-500 dark:text-zinc-400">
              Tidak ada harga di bawah target saat ini.
            </p>
          ) : (
            <div className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800">
              {visible.map((s) => (
                <SuggestionRow key={s.item.id} s={s} prefs={prefs}
                  onPrefs={setPrefs} onChanged={onChanged} onToast={onToast} />
              ))}
            </div>
          )}
          {aman.length > 0 && (
            <>
              <SectionTitle>Sudah Aman ({aman.length})</SectionTitle>
              <div className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800">
                {aman.map((s) => (
                  <p key={s.item.id} className="num flex min-h-[52px] items-center justify-between gap-3 px-3.5 py-2 text-[13px]">
                    <span className="min-w-0 truncate font-medium">{s.item.name}</span>
                    <span className="shrink-0 text-slate-500 dark:text-zinc-400">
                      jual {rupiah(s.currentPriceRupiah)} · margin {s.marginPct}%
                    </span>
                    <SoftBadge tone="emerald">Aman</SoftBadge>
                  </p>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}


