import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errMsg, type Item, type Recipe } from "../lib/api";
import { fmtQty, parseQty, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import {
  BackRow, EmptyState, ErrorBox, Field, Loading, Sheet, SoftBadge,
} from "../components/ui";
import type { ShoppingPrefill } from "./stok";
import { openWhatsApp, whatsAppToast } from "../lib/whatsapp";

/** Daftar belanja (S11): stok menipis/habis + kebutuhan rencana produksi,
 *  checklist, qty bisa diubah, estimasi dari harga beli terakhir,
 *  bagikan WhatsApp (pratinjau + salin + buka wa.me), jadikan belanja
 *  manual. Checklist/rencana tersimpan di settings perangkat. */

interface Plan { menuId: number; qtyMilli: number }

export interface DaftarRow {
  item: Item;
  reason: string;
  needMilli: number;
  qtyMilli: number;
  estimateRupiah: number;
}

export function DaftarBelanjaScreen({ dataVersion, onToast, onBack, onMakePurchase }: {
  dataVersion: number;
  onToast: (m: string) => void;
  onBack: () => void;
  onMakePurchase: (lines: ShoppingPrefill[]) => void;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [coreLines, setCoreLines] = useState<import("../lib/api").ShoppingSuggestion[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [qtyOverrides, setQtyOverrides] = useState<Record<string, number>>({});
  const [checkedLocal, setCheckedLocal] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [waOpen, setWaOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [nonce, setNonce] = useState(0);

  const load = useCallback(() => {
    Promise.all([
      api.items.list(false),
      api.recipes.list().catch(() => [] as Recipe[]),
      api.shopping.suggestions(),
    ]).then(([list, recs, shopping]) => {
      setItems(list); setRecipes(recs);
      setCoreLines(shopping.lines);
      setPlans(shopping.plan.map((pl) => ({
        menuId: pl.menu_item_id, qtyMilli: pl.qty_milli,
      })));
      setCheckedLocal(Object.fromEntries(
        shopping.lines.map((l) => [String(l.item_id), l.checked])));
      setError("");
    }).catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(load, [load, dataVersion, nonce]);

  const persistPlans = async (next: Plan[]) => {
    setPlans(next);
    try {
      await api.shopping.setPlan(next.map((pl) => ({
        menu_item_id: pl.menuId, qty_milli: pl.qtyMilli,
      })));
      const shopping = await api.shopping.suggestions();
      setCoreLines(shopping.lines);
      setCheckedLocal(Object.fromEntries(
        shopping.lines.map((l) => [String(l.item_id), l.checked])));
    } catch (e) {
      onToast(errMsg(e));
      load();
    }
  };

  const rows = useMemo<DaftarRow[]>(() => {
    if (!items) return [];
    const reasonLabel: Record<string, string> = {
      habis: "stok habis", stok_menipis: "stok menipis",
      rencana_produksi: "kebutuhan rencana produksi",
    };
    return coreLines.flatMap((l) => {
      const item = items.find((i) => i.id === l.item_id);
      if (!item) return [];
      const qtyMilli = qtyOverrides[String(l.item_id)] ?? l.suggested_qty_milli;
      return [{
        item,
        reason: (reasonLabel[l.reason] ?? l.reason)
          + (l.plan_need_milli > 0
            ? ` · butuh rencana ${fmtQty(l.plan_need_milli)} ${l.unit}` : ""),
        needMilli: l.suggested_qty_milli,
        qtyMilli,
        estimateRupiah: Math.round((qtyMilli / 1000) * l.est_price_rupiah),
      }];
    });
  }, [items, coreLines, qtyOverrides]);

  if (!items) {
    return error
      ? <><BackRow title="Daftar Belanja" onBack={onBack} /><ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} /></>
      : <><BackRow title="Daftar Belanja" onBack={onBack} /><Loading label="Menyusun daftar belanja…" /></>;
  }

  const checkedRows = rows.filter((r) => checkedLocal[String(r.item.id)]);
  const activeRows = rows.filter((r) => !checkedLocal[String(r.item.id)]);
  const totalEstimate = activeRows.reduce((s, r) => s + r.estimateRupiah, 0);
  const menus = items.filter((i) => i.kind === "menu" && recipes.some((r) => r.menu_item_id === i.id));

  const waText = [
    "Daftar belanja:",
    ...activeRows.map((r) =>
      `- ${r.item.name} ${fmtQty(r.qtyMilli)} ${r.item.unit}` +
      (r.estimateRupiah > 0 ? ` (±${rupiah(r.estimateRupiah)})` : "")),
    ...(totalEstimate > 0 ? [`Estimasi total ±${rupiah(totalEstimate)}`] : []),
  ].join("\n");

  const rowUi = (r: DaftarRow) => {
    const checked = !!checkedLocal[String(r.item.id)];
    return (
      <div key={r.item.id} className="flex items-center gap-2.5 px-3.5 py-2.5">
        <button role="checkbox" aria-checked={checked}
          aria-label={`Tandai ${r.item.name} sudah dibeli`}
          onClick={() => {
            setCheckedLocal((prev) => ({ ...prev, [String(r.item.id)]: !checked }));
            void api.shopping.setChecked(r.item.id, !checked)
              .catch((e) => onToast(errMsg(e)));
          }}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition active:scale-95 ${
            checked
              ? "border-emerald-700 bg-emerald-700 text-white"
              : "border-slate-300 bg-white text-transparent dark:border-zinc-700 dark:bg-zinc-900"}`}>
          <Icon name="check" size={20} strokeWidth={2.6} />
        </button>
        <div className="min-w-0 flex-1">
          <p className={`truncate text-[15px] font-medium ${checked ? "line-through" : ""}`}>{r.item.name}</p>
          <p className="num truncate text-[12px] text-slate-500 dark:text-zinc-400">
            {r.reason} · sisa {fmtQty(r.item.stock_milli)} {r.item.unit}
            {r.estimateRupiah > 0 && <> · ±{rupiah(r.estimateRupiah)}</>}
          </p>
        </div>
        <label className="flex shrink-0 items-center gap-1">
          <span className="sr-only">Jumlah beli {r.item.name}</span>
          <input className="input num w-[76px] px-2 text-center" inputMode="decimal"
            value={fmtQty(r.qtyMilli)}
            onChange={(e) => {
              const q = parseQty(e.target.value);
              if (Number.isNaN(q) || q < 0) return;
              setQtyOverrides((prev) => ({
                ...prev, [String(r.item.id)]: Math.round(q * 1000),
              }));
            }} />
          <span className="w-9 truncate text-[12px] font-medium text-slate-500 dark:text-zinc-400">{r.item.unit}</span>
        </label>
      </div>
    );
  };

  return (
    <>
      <BackRow title="Daftar Belanja" onBack={onBack} />
      <section className="card space-y-2.5 px-3.5 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[14px] font-semibold">Rencana produksi</p>
          <button onClick={() => setPlanOpen(true)} disabled={menus.length === 0}
            className="btn-outline flex min-h-11 items-center gap-1.5 px-3 text-[13px]">
            <Icon name="plus" size={17} /> Rencana
          </button>
        </div>
        {menus.length === 0 ? (
          <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
            Belum ada menu beresep. Isi resep di Produksi, lalu rencana produksi
            ikut menghitung kebutuhan bahan di daftar ini.
          </p>
        ) : plans.length === 0 ? (
          <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
            Tambah rencana (mis. 50 porsi besok) — bahan yang kurang dari stok
            otomatis masuk daftar.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {plans.map((p, i) => {
              const menu = items.find((x) => x.id === p.menuId);
              return (
                <li key={`${p.menuId}-${i}`} className="num flex min-h-11 items-center gap-2 text-[13px]">
                  <SoftBadge tone="emerald">Rencana</SoftBadge>
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {menu?.name ?? "Menu"} × {fmtQty(p.qtyMilli)} {menu?.unit ?? ""}
                  </span>
                  <button aria-label="Hapus rencana"
                    onClick={() => void persistPlans(plans.filter((_, j) => j !== i))}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-rose-600 dark:text-rose-400">
                    <Icon name="trash" size={18} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {rows.length === 0 ? (
        <EmptyState icon="check" title="Stok aman"
          body="Tidak ada item menipis/habis dan rencana produksi tercukupi stok. Daftar belanja terisi otomatis saat stok turun." />
      ) : (
        <>
          <div className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800">
            {activeRows.map(rowUi)}
            {activeRows.length === 0 && (
              <p className="px-3.5 py-4 text-center text-[13px] text-slate-500 dark:text-zinc-400">
                Semua sudah dicentang. 
              </p>
            )}
          </div>
          {checkedRows.length > 0 && (
            <>
              <p className="px-0.5 text-[13px] font-semibold text-slate-500 dark:text-zinc-400">
                Sudah dibeli ({checkedRows.length})
              </p>
              <div className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800">
                {checkedRows.map(rowUi)}
              </div>
              <button onClick={() => {
                setCheckedLocal({});
                void api.shopping.clearChecked().catch((e) => onToast(errMsg(e)));
              }}
                className="btn-outline flex w-full items-center justify-center text-[13px]">
                Kosongkan Centang
              </button>
            </>
          )}
          <section className="card space-y-3 px-3.5 py-3.5">
            <p className="num flex items-baseline justify-between text-[14px]">
              <span className="font-semibold">Estimasi belanja</span>
              <span className="text-[18px] font-bold">
                {totalEstimate > 0 ? `±${rupiah(totalEstimate)}` : "harga belum ada"}
              </span>
            </p>
            <p className="-mt-1.5 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
              Dari harga beli terakhir per item. Jumlah bisa diubah di tiap baris.
            </p>
            <button disabled={activeRows.length === 0}
              onClick={() => onMakePurchase(activeRows.map((r) => ({
                item: r.item, qtyMilli: r.qtyMilli, totalRupiah: r.estimateRupiah,
              })))}
              className="btn-primary flex w-full items-center justify-center gap-2 text-[14px]">
              <Icon name="clipboard" size={18} /> Jadikan Belanja Manual
            </button>
            <button disabled={activeRows.length === 0} onClick={() => setWaOpen(true)}
              className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
              <Icon name="message" size={18} /> Bagikan ke WhatsApp
            </button>
          </section>
        </>
      )}

      {planOpen && (
        <PlanSheet menus={menus} onClose={() => setPlanOpen(false)}
          onAdd={(plan) => {
            void persistPlans([...plans, plan]);
            setPlanOpen(false);
            onToast("Rencana produksi ditambahkan ke daftar belanja");
          }} />
      )}
      {waOpen && (
        <Sheet title="Bagikan Daftar Belanja" onClose={() => setWaOpen(false)}>
          <div className="space-y-3.5">
            <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-[13px] leading-5 whitespace-pre-line text-slate-700 dark:bg-zinc-800/60 dark:text-zinc-200">
              {waText}
            </p>
            <button onClick={async () => {
              try {
                await navigator.clipboard.writeText(waText);
                onToast("Daftar belanja disalin — tempel di WhatsApp");
              } catch { onToast("Gagal menyalin otomatis — salin teks pratinjau manual"); }
            }} className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
              <Icon name="copy" size={17} /> Salin Teks
            </button>
            <button onClick={async () => {
              // Tanpa nomor: wa.me/?text= membuka pemilih penerima di
              // WhatsApp (via opener/intent di HP); gagal = teks disalin.
              const r = await openWhatsApp({ text: waText });
              onToast(whatsAppToast(r,
                "WhatsApp terbuka — pilih penerima, periksa teks, lalu tekan kirim"));
              if (r.ok) setWaOpen(false);
            }} className="btn-primary flex w-full items-center justify-center gap-2 text-[14px]">
              <Icon name="message" size={18} /> Buka WhatsApp
            </button>
            <p className="text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
              WhatsApp terbuka dengan teks terisi; kamu yang memilih penerima
              dan menekan kirim — aplikasi tidak mengirim diam-diam.
            </p>
          </div>
        </Sheet>
      )}
    </>
  );
}

function PlanSheet({ menus, onClose, onAdd }: {
  menus: Item[]; onClose: () => void; onAdd: (p: Plan) => void;
}) {
  const [menuId, setMenuId] = useState(menus[0]?.id ?? 0);
  const [qty, setQty] = useState("50");
  const menu = menus.find((m) => m.id === menuId);
  return (
    <Sheet title="Rencana Produksi" onClose={onClose}>
      <div className="space-y-3.5">
        <Field label="Menu">
          <span className="relative block">
            <select className="input" value={menuId}
              onChange={(e) => setMenuId(Number(e.target.value))}>
              {menus.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <Icon name="chevronDown" size={18}
              className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-slate-500 dark:text-zinc-400" />
          </span>
        </Field>
        <Field label={`Jumlah rencana (${menu?.unit ?? "porsi"})`}>
          <input className="input num" inputMode="decimal" value={qty}
            onChange={(e) => setQty(e.target.value)} placeholder="50" />
        </Field>
        <button disabled={!menu || !(parseQty(qty) > 0)}
          onClick={() => onAdd({ menuId, qtyMilli: Math.round(parseQty(qty) * 1000) })}
          className="btn-primary flex w-full items-center justify-center text-[14px]">
          Tambah ke Daftar Belanja
        </button>
      </div>
    </Sheet>
  );
}
