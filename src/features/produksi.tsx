import { useEffect, useMemo, useRef, useState } from "react";
import {
  api, errMsg, itemKind,
  type Item, type ProductionDetail, type ProductionResult,
  type ProductionSummary, type Recipe,
} from "../lib/api";
import { fmtDateTime, fmtQty, parseMoney, parseQty, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import { ItemPicker } from "../components/searchable-select";
import {
  BackRow, EmptyState, ErrorBox, Field, Loading, MoneyInput, SectionTitle,
  Segmented, Sheet, SoftBadge, WarnBox,
} from "../components/ui";
import { KvRow, SearchBox, VoidButton, VoidForm, newIdemKey } from "./shared";
import { QtyField } from "./paket";
import { ItemFormSheet } from "./stok";
import { clearDraft, readDraft, useAutosaveDraft } from "../lib/draft";

/** S4 Produksi + HPP. Resep per menu (bahan+kemasan per hasil resep),
 *  produksi memotong stok bahan dan menambah menu jadi, HPP/pcs dari
 *  harga rata-rata bergerak saat produksi. Gas/listrik BUKAN HPP —
 *  biaya operasional di Kas (DESIGN.md §3), dijelaskan di layar. */

export function Produksi({ dataVersion, onChanged, onToast, onBack, onGoKas }: {
  dataVersion: number; onChanged: () => void; onToast: (m: string) => void;
  onBack: () => void; onGoKas: () => void;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [history, setHistory] = useState<ProductionSummary[]>([]);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"menu" | "riwayat">("menu");
  const [query, setQuery] = useState("");
  const [nonce, setNonce] = useState(0);
  const [recipeFor, setRecipeFor] = useState<Item | null>(null);
  const [produceFor, setProduceFor] = useState<Item | null>(null);
  const [priceFor, setPriceFor] = useState<Item | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [addingMenu, setAddingMenu] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([api.items.list(true), api.recipes.list(), api.production.list()])
      .then(([list, recs, hist]) => {
        if (live) { setItems(list); setRecipes(recs); setHistory(hist); setError(""); }
      })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [dataVersion, nonce]);

  const refresh = () => { setNonce((n) => n + 1); onChanged(); };
  const menus = useMemo(() => (items ?? []).filter((i) =>
    i.active && itemKind(i.kind) === "menu"
    && (!query.trim() || i.name.toLowerCase().includes(query.trim().toLowerCase()))),
  [items, query]);
  const recipeOf = (menuId: number) => recipes.find((r) => r.menu_item_id === menuId);

  if (!items && !error) return <><BackRow title="Produksi & HPP" onBack={onBack} /><Loading label="Memuat Produksi…" /></>;
  if (!items) return <><BackRow title="Produksi & HPP" onBack={onBack} /><ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} /></>;

  return (
    <>
      <BackRow title="Produksi & HPP" onBack={onBack} />
      <div className="rounded-2xl border border-slate-200 bg-white px-3.5 py-3 dark:border-zinc-800 dark:bg-zinc-900">
        <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
          HPP hanya dari <strong>bahan + kemasan</strong> yang terpakai. Gas dan listrik
          adalah biaya operasional, bukan masuk HPP per pcs.
        </p>
        <button onClick={onGoKas}
          className="btn-outline mt-2.5 flex w-full items-center justify-center text-[13px]">
          Catat Gas/Listrik di Kas → Catat Biaya
        </button>
      </div>

      <Segmented label="Produksi" value={tab} onChange={setTab} options={[
        { id: "menu", label: "Menu & Resep" }, { id: "riwayat", label: "Riwayat Produksi" },
      ]} />

      {tab === "menu" && (
        <>
          <div className="flex gap-2.5">
            <SearchBox value={query} onChange={setQuery}
              placeholder="Cari menu…" label="Cari menu" />
            <button onClick={() => setAddingMenu(true)}
              className="btn-primary flex shrink-0 items-center gap-1.5 text-[14px]">
              <Icon name="plus" size={18} /> Menu
            </button>
          </div>
          {menus.length === 0 ? (
            <EmptyState icon="factory"
              title={query.trim() ? `Tidak ada menu “${query.trim()}”` : "Belum ada menu siap jual"}
              body="Menu adalah produk jadi yang kamu jual di Kasir. Buat menu, isi resep bahan+kemasannya, lalu produksi — HPP per pcs terhitung otomatis."
              cta="Tambah Menu" onCta={() => setAddingMenu(true)} />
          ) : (
            <div className="space-y-2.5">
              {menus.map((menu) => {
                const recipe = recipeOf(menu.id);
                const margin = menu.sell_price_rupiah - menu.last_hpp_rupiah;
                return (
                  <section key={menu.id} className="card px-3.5 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="truncate text-[15px] leading-5 font-semibold">{menu.name}</h3>
                        <p className="num mt-0.5 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                          Stok {fmtQty(menu.stock_milli)} {menu.unit}
                          {menu.sell_price_rupiah > 0
                            ? <> · jual {rupiah(menu.sell_price_rupiah)}/{menu.unit}</>
                            : <> · harga jual belum diisi</>}
                        </p>
                      </div>
                      {recipe
                        ? <SoftBadge tone="emerald">Ada resep</SoftBadge>
                        : <SoftBadge tone="amber">Belum ada resep</SoftBadge>}
                    </div>
                    {recipe ? (
                      <p className="num mt-2 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                        Resep per {fmtQty(recipe.yield_milli)} {menu.unit}:{" "}
                        {recipe.lines.map((l) => `${l.item_name} ${fmtQty(l.qty_milli)} ${l.unit}`).join(" + ")}
                        {" "}· estimasi HPP {rupiah(recipe.est_hpp_rupiah)}/{menu.unit}
                      </p>
                    ) : (
                      <p className="mt-2 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                        Isi resep dulu supaya produksi bisa memotong bahan dan menghitung HPP.
                      </p>
                    )}
                    {menu.last_hpp_rupiah > 0 && (
                      <button onClick={() => setPriceFor(menu)}
                        className="num mt-2 flex min-h-11 w-full items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 text-left text-[13px] transition active:scale-[0.99] dark:bg-zinc-800/60">
                        <span className="min-w-0">
                          <span className="block text-[11px] font-medium text-slate-500 dark:text-zinc-400">HPP terakhir</span>
                          <strong className="block truncate text-slate-900 dark:text-zinc-50">{rupiah(menu.last_hpp_rupiah)}/{menu.unit}</strong>
                        </span>
                        <span className={`shrink-0 text-right ${margin >= 0
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"}`}>
                          <span className="block text-[11px] font-medium">Margin</span>
                          <strong className="block whitespace-nowrap">
                            {rupiah(margin)}
                            {menu.sell_price_rupiah > 0 && <> ({Math.round((margin / menu.sell_price_rupiah) * 100)}%)</>}
                          </strong>
                        </span>
                      </button>
                    )}
                    <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                      <button onClick={() => setRecipeFor(menu)}
                        className="btn-outline flex items-center justify-center gap-2 text-[13px]">
                        <Icon name="clipboard" size={17} /> {recipe ? "Edit Resep" : "Buat Resep"}
                      </button>
                      <button
                        onClick={() => recipe
                          ? setProduceFor(menu)
                          : onToast(`“${menu.name}” belum punya resep — buat resep dulu`)}
                        className={recipe
                          ? "btn-primary flex items-center justify-center gap-2 text-[13px]"
                          : "btn-outline flex items-center justify-center gap-2 text-[13px]"}>
                        <Icon name="factory" size={17} /> Produksi
                      </button>
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === "riwayat" && (
        history.length === 0 ? (
          <EmptyState icon="history" title="Belum ada produksi"
            body="Setiap produksi tercatat di sini lengkap dengan bahan terpakai dan HPP per pcs-nya."
            cta="Lihat Menu & Resep" onCta={() => setTab("menu")} />
        ) : (
          <div className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800">
            {history.map((p) => (
              <button key={p.transaction_id} onClick={() => setDetailId(p.transaction_id)}
                className="flex min-h-[56px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
                  <Icon name="factory" size={19} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className={`truncate text-[15px] leading-5 font-medium ${p.status === "voided" ? "text-slate-500 line-through dark:text-zinc-400" : ""}`}>
                      {p.menu_name} · {fmtQty(p.output_qty_milli)} {p.unit}
                    </span>
                    {p.status === "voided" && <SoftBadge tone="rose">Dibatalkan</SoftBadge>}
                  </span>
                  <span className="num mt-0.5 block truncate text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                    {fmtDateTime(p.created_at)} · HPP {rupiah(p.hpp_rupiah)}/{p.unit}
                    {p.status !== "voided" && <> · sisa batch {fmtQty(p.remaining_qty_milli)} {p.unit}</>}
                  </span>
                </span>
                <span className="num shrink-0 text-[14px] font-bold">{rupiah(p.total_cost_rupiah)}</span>
              </button>
            ))}
          </div>
        )
      )}

      {addingMenu && (
        <ItemFormSheet initialKind="menu" onClose={() => setAddingMenu(false)}
          onSaved={(item) => {
            setAddingMenu(false);
            onToast(`Menu “${item.name}” ditambahkan — sekarang isi resepnya`);
            refresh();
          }} />
      )}
      {recipeFor && (
        <RecipeSheet menu={recipeFor} items={items} recipe={recipeOf(recipeFor.id)}
          onClose={() => setRecipeFor(null)} onToast={onToast}
          onSaved={() => { setRecipeFor(null); refresh(); }} />
      )}
      {produceFor && recipeOf(produceFor.id) && (
        <ProduceSheet menu={produceFor} recipe={recipeOf(produceFor.id)!}
          onClose={() => setProduceFor(null)} onToast={onToast}
          onDone={() => { refresh(); }} />
      )}
      {priceFor && (
        <PriceMarginSheet menu={priceFor} onClose={() => setPriceFor(null)}
          onSaved={() => { setPriceFor(null); refresh(); }} onToast={onToast} />
      )}
      {detailId !== null && (
        <ProductionDetailSheet id={detailId} onClose={() => setDetailId(null)}
          onChanged={refresh} onToast={onToast} />
      )}
    </>
  );
}

/* --------------------------- edit resep --------------------------- */

interface RecipeDraft { item: Item; qty: string }

function RecipeSheet({ menu, items, recipe, onClose, onSaved, onToast }: {
  menu: Item; items: Item[]; recipe?: Recipe;
  onClose: () => void; onSaved: () => void; onToast: (m: string) => void;
}) {
  const [yieldQty, setYieldQty] = useState(recipe ? fmtQty(recipe.yield_milli) : "10");
  const [lines, setLines] = useState<RecipeDraft[]>(() =>
    (recipe?.lines ?? []).flatMap((l) => {
      const item = items.find((i) => i.id === l.item_id);
      return item ? [{ item, qty: fmtQty(l.qty_milli) }] : [];
    }));
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ingredients = items.filter((i) => itemKind(i.kind) !== "menu");
  const yieldNum = parseQty(yieldQty);
  const estCost = lines.reduce((sum, l) => {
    const q = parseQty(l.qty);
    return Number.isNaN(q) ? sum : sum + Math.trunc(q * l.item.avg_cost_rupiah);
  }, 0);
  const estHpp = yieldNum > 0 ? Math.trunc(estCost / yieldNum) : 0;

  const save = async () => {
    if (Number.isNaN(yieldNum) || yieldNum <= 0) {
      return setError("Hasil sekali buat harus lebih dari nol");
    }
    if (lines.length === 0) return setError("Resep harus punya minimal satu bahan/kemasan");
    for (const l of lines) {
      const q = parseQty(l.qty);
      if (Number.isNaN(q) || q <= 0) return setError(`Jumlah ${l.item.name} harus lebih dari nol`);
    }
    setBusy(true); setError("");
    try {
      await api.recipes.set(menu.id, Math.round(yieldNum * 1000),
        lines.map((l) => ({ item_id: l.item.id, qty_milli: Math.round(parseQty(l.qty) * 1000) })));
      onToast(`Resep “${menu.name}” tersimpan`);
      onSaved();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  if (picking) {
    return (
      <ItemPicker items={ingredients} onClose={() => setPicking(false)} onToast={onToast}
        onSelect={(item) => {
          setPicking(false);
          if (lines.some((l) => l.item.id === item.id)) {
            setError(`“${item.name}” sudah ada di resep — ubah jumlahnya`);
            return;
          }
          setLines([...lines, { item, qty: "" }]);
        }} />
    );
  }

  return (
    <Sheet title={`Resep ${menu.name}`} onClose={onClose}>
      <div className="space-y-3.5">
        <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
          Bahan dan kemasan untuk <strong>sekali buat</strong>. Mengubah resep tidak
          mengubah HPP produksi yang sudah tercatat.
        </p>
        <QtyField label={`Hasil sekali buat (${menu.unit})`} unit={menu.unit}
          value={yieldQty} onChange={setYieldQty}
          hint={`Mis. sekali masak jadi 10 ${menu.unit}`} />
        <div>
          <p className="mb-1 text-[13px] font-semibold">Bahan + kemasan per sekali buat</p>
          {lines.length === 0 ? (
            <p className="text-[13px] text-slate-500 dark:text-zinc-400">
              Belum ada bahan. Tambahkan bahan dan kemasan yang terpakai.
            </p>
          ) : (
            <div className="space-y-2.5">
              {lines.map((l) => {
                const q = parseQty(l.qty);
                const cost = Number.isNaN(q) ? 0 : Math.trunc(q * l.item.avg_cost_rupiah);
                return (
                  <div key={l.item.id}
                    className="rounded-xl border border-slate-200 px-3 py-2.5 dark:border-zinc-800">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-[14px] font-medium">{l.item.name}</span>
                          <SoftBadge>{itemKind(l.item.kind) === "kemasan" ? "Kemasan" : "Bahan"}</SoftBadge>
                        </span>
                        <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                          stok {fmtQty(l.item.stock_milli)} {l.item.unit}
                          {l.item.avg_cost_rupiah > 0
                            ? <> · rata-rata {rupiah(l.item.avg_cost_rupiah)}/{l.item.unit}</>
                            : <> · harga beli belum ada</>}
                          {cost > 0 && <> · ±{rupiah(cost)}</>}
                        </span>
                      </span>
                      <button aria-label={`Hapus ${l.item.name} dari resep`}
                        onClick={() => setLines(lines.filter((x) => x.item.id !== l.item.id))}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-rose-600 transition active:bg-rose-500/10 dark:text-rose-400">
                        <Icon name="trash" size={18} />
                      </button>
                    </div>
                    <div className="mt-2">
                      <QtyField label={`Jumlah per sekali buat`} unit={l.item.unit}
                        value={l.qty}
                        onChange={(v) => setLines(lines.map((x) =>
                          x.item.id === l.item.id ? { ...x, qty: v } : x))} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <button onClick={() => setPicking(true)}
            className="btn-outline mt-2.5 flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="plus" size={18} /> Tambah Bahan / Kemasan
          </button>
        </div>
        {estCost > 0 && (
          <div className="space-y-1 rounded-xl bg-slate-50 px-3.5 py-3 text-[13px] dark:bg-zinc-800/60">
            <KvRow label="Estimasi biaya sekali buat" value={rupiah(estCost)} />
            <KvRow label={`Estimasi HPP per ${menu.unit}`} value={rupiah(estHpp)} strong />
            <p className="pt-0.5 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
              Dari harga rata-rata bahan saat ini; HPP pasti dihitung saat produksi.
            </p>
          </div>
        )}
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button onClick={save} disabled={busy}
          className="btn-primary flex w-full items-center justify-center text-[15px]">
          {busy ? "Menyimpan…" : "Simpan Resep"}
        </button>
      </div>
    </Sheet>
  );
}

/* ---------------------------- produksi ---------------------------- */

function ProduceSheet({ menu, recipe, onClose, onDone, onToast }: {
  menu: Item; recipe: Recipe;
  onClose: () => void; onDone: () => void; onToast: (m: string) => void;
}) {
  // Draf produksi per menu (S12): jumlah hasil + catatan dipulihkan
  // setelah reload/crash; dihapus setelah produksi berhasil.
  const draftKey = `produksi-${menu.id}`;
  const [restored] = useState(() =>
    readDraft<{ output: string; note: string }>(draftKey));
  const [output, setOutput] = useState(restored?.output ?? fmtQty(recipe.yield_milli));
  const [note, setNote] = useState(restored?.note ?? "");
  const savedRef = useRef(false);
  const draftValue = useMemo(() => ({ output, note }), [output, note]);
  useAutosaveDraft(draftKey, draftValue, (d) =>
    savedRef.current
    || (d.output === fmtQty(recipe.yield_milli) && !d.note));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ProductionResult | null>(null);
  const [idem] = useState(() => newIdemKey("produksi"));

  const outputNum = parseQty(output);
  const outputMilli = Number.isNaN(outputNum) ? 0 : Math.round(outputNum * 1000);
  const needs = recipe.lines.map((l) => {
    const num = l.qty_milli * outputMilli;
    const exact = outputMilli > 0 && num % recipe.yield_milli === 0;
    const needMilli = exact ? num / recipe.yield_milli : Math.ceil(num / recipe.yield_milli);
    return { line: l, needMilli, exact,
      cost: Math.trunc((needMilli * l.avg_cost_rupiah) / 1000),
      short: needMilli > l.stock_milli };
  });
  const allExact = outputMilli > 0 && needs.every((n) => n.exact);
  const anyShort = needs.some((n) => n.short);
  const estCost = needs.reduce((sum, n) => sum + n.cost, 0);
  const estHpp = outputMilli > 0 ? Math.trunc((estCost * 1000) / outputMilli) : 0;

  const produce = async () => {
    if (outputMilli <= 0) return setError("Jumlah hasil harus lebih dari nol");
    if (!allExact) {
      return setError(`Jumlah hasil harus sebanding resep (kelipatan ${fmtQty(recipe.yield_milli)} ${menu.unit})`);
    }
    if (anyShort) return setError("Bahan tidak cukup — catat belanja dulu atau kurangi jumlah produksi");
    setBusy(true); setError("");
    try {
      const r = await api.production.produce({
        menuItemId: menu.id, outputQtyMilli: outputMilli,
        note: note.trim() || null, idempotencyKey: idem,
      });
      savedRef.current = true;
      clearDraft(draftKey);
      setResult(r);
      onDone();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  if (result) {
    return (
      <Sheet title="Produksi Tercatat" onClose={onClose}>
        <div className="space-y-3.5">
          <div className="rounded-xl bg-emerald-600/10 px-3.5 py-3 text-center">
            <p className="text-[13px] font-medium text-emerald-800 dark:text-emerald-300">
              {result.menu_name} bertambah {fmtQty(result.output_qty_milli)} {menu.unit}
            </p>
            <p className="num mt-1 text-[22px] leading-7 font-bold tracking-tight">
              HPP {rupiah(result.hpp_rupiah)}<span className="text-[13px] font-semibold text-slate-500 dark:text-zinc-400">/{menu.unit}</span>
            </p>
            <p className="num text-[12px] text-slate-500 dark:text-zinc-400">
              Total biaya bahan+kemasan {rupiah(result.total_cost_rupiah)}
            </p>
          </div>
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
            {result.lines.map((l) => (
              <div key={l.item_id} className="flex items-center gap-3 px-3.5 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">{l.item_name}</span>
                  <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                    {fmtQty(l.qty_milli)} {l.unit} × {rupiah(l.avg_cost_rupiah)}/{l.unit}
                  </span>
                </span>
                <span className="num shrink-0 text-[14px] font-semibold">{rupiah(l.cost_rupiah)}</span>
              </div>
            ))}
          </div>
          <PriceMarginFields menu={{ ...menu, last_hpp_rupiah: result.hpp_rupiah }}
            onSaved={() => { onDone(); onToast("Harga jual diperbarui"); }} />
          <button onClick={onClose}
            className="btn-primary flex w-full items-center justify-center text-[15px]">
            Selesai
          </button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title={`Produksi ${menu.name}`} onClose={onClose}>
      <div className="space-y-3.5">
        {restored && (restored.note
          || restored.output !== fmtQty(recipe.yield_milli)) && (
          <p role="status" className="rounded-xl bg-amber-500/10 px-3 py-2.5 text-[13px] leading-5 font-medium text-amber-800 dark:text-amber-300">
            Draf produksi sebelumnya dipulihkan — periksa jumlahnya sebelum
            memproduksi.
          </p>
        )}
        <QtyField label={`Jumlah hasil (${menu.unit})`} unit={menu.unit}
          value={output} onChange={setOutput}
          hint={`Resep per ${fmtQty(recipe.yield_milli)} ${menu.unit} — hasil harus kelipatannya agar bahan sebanding`} />
        <div className="flex gap-2">
          {[1, 2, 3, 5].map((mult) => (
            <button key={mult}
              onClick={() => setOutput(fmtQty(recipe.yield_milli * mult))}
              className="btn-outline num flex-1 px-1 text-[12px] whitespace-nowrap">
              {mult}× resep ({fmtQty(recipe.yield_milli * mult)})
            </button>
          ))}
        </div>

        <div>
          <SectionTitle>Kebutuhan Bahan</SectionTitle>
          <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
            {needs.map(({ line: l, needMilli, short, cost }) => (
              <div key={l.item_id} className="flex items-center gap-3 px-3.5 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-[14px] font-medium">{l.item_name}</span>
                    {short && <SoftBadge tone="rose">Kurang</SoftBadge>}
                  </span>
                  <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                    butuh {fmtQty(needMilli)} {l.unit} · stok {fmtQty(l.stock_milli)} {l.unit}
                    {short && <> · kurang {fmtQty(needMilli - l.stock_milli)} {l.unit}</>}
                  </span>
                </span>
                <span className="num shrink-0 text-[14px] font-semibold">{rupiah(cost)}</span>
              </div>
            ))}
          </div>
        </div>

        {outputMilli > 0 && !allExact && (
          <WarnBox>
            Jumlah hasil belum sebanding resep. Pakai kelipatan{" "}
            {fmtQty(recipe.yield_milli)} {menu.unit} (mis. {fmtQty(recipe.yield_milli * 2)},{" "}
            {fmtQty(recipe.yield_milli * 3)}) supaya bahan terpotong tepat.
          </WarnBox>
        )}
        {anyShort && allExact && (
          <WarnBox>
            Stok bahan/kemasan tidak cukup untuk jumlah ini. Catat belanja dulu
            atau kurangi jumlah produksi — stok tidak akan dibuat minus diam-diam.
          </WarnBox>
        )}

        <div className="space-y-1 rounded-xl bg-slate-50 px-3.5 py-3 text-[13px] dark:bg-zinc-800/60">
          <KvRow label="Estimasi total biaya" value={rupiah(estCost)} />
          <KvRow label={`Estimasi HPP per ${menu.unit}`} value={rupiah(estHpp)} strong />
          {menu.sell_price_rupiah > 0 && estHpp > 0 && (
            <KvRow label="Margin pada harga jual sekarang"
              value={`${rupiah(menu.sell_price_rupiah - estHpp)} (${Math.round(((menu.sell_price_rupiah - estHpp) / menu.sell_price_rupiah) * 100)}%)`}
              tone={menu.sell_price_rupiah >= estHpp ? "emerald" : "rose"} />
          )}
        </div>

        <Field label="Catatan (boleh kosong)">
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="Mis. untuk pesanan pagi" />
        </Field>
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button onClick={produce} disabled={busy || !allExact || anyShort}
          className="btn-primary flex w-full items-center justify-center gap-2 text-[15px]">
          <Icon name="factory" size={19} />
          {busy ? "Memproses…" : `Produksi ${outputMilli > 0 ? fmtQty(outputMilli) : ""} ${menu.unit}`}
        </button>
      </div>
    </Sheet>
  );
}

/* ------------------------- harga + margin ------------------------- */

function PriceMarginFields({ menu, onSaved }: {
  menu: Item; onSaved: () => void;
}) {
  const [price, setPrice] = useState(
    menu.sell_price_rupiah > 0 ? menu.sell_price_rupiah.toLocaleString("id-ID") : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const priceNum = parseMoney(price) || 0;
  const hpp = menu.last_hpp_rupiah;
  const margin = priceNum - hpp;

  const save = async () => {
    setBusy(true); setError("");
    try {
      await api.items.updatePricing(menu.id, {
        sellPriceRupiah: priceNum,
        wholesalePriceRupiah: menu.wholesale_price_rupiah,
        wholesaleMinQtyMilli: menu.wholesale_min_qty_milli,
        barcode: menu.barcode,
      });
      onSaved();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2.5 rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
      <Field label={`Harga jual per ${menu.unit}`}
        hint={hpp > 0 ? `HPP terakhir ${rupiah(hpp)}/${menu.unit}` : "HPP belum ada — produksi dulu"}>
        <MoneyInput value={price} onChange={setPrice} />
      </Field>
      {hpp > 0 && priceNum > 0 && (
        <p className={`num text-[13px] font-semibold ${margin >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
          Margin {rupiah(margin)}/{menu.unit} ({Math.round((margin / priceNum) * 100)}% dari harga jual)
          {margin < 0 && " — harga di bawah HPP, kamu rugi per pcs"}
        </p>
      )}
      {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <button onClick={save} disabled={busy}
        className="btn-outline flex w-full items-center justify-center text-[14px]">
        {busy ? "Menyimpan…" : "Simpan Harga Jual"}
      </button>
    </div>
  );
}

function PriceMarginSheet({ menu, onClose, onSaved, onToast }: {
  menu: Item; onClose: () => void; onSaved: () => void; onToast: (m: string) => void;
}) {
  return (
    <Sheet title={`Harga & Margin ${menu.name}`} onClose={onClose}>
      <div className="space-y-3.5">
        <div className="space-y-1 text-[13px]">
          <KvRow label="HPP produksi terakhir" value={`${rupiah(menu.last_hpp_rupiah)}/${menu.unit}`} strong />
          <KvRow label="Harga jual sekarang" value={menu.sell_price_rupiah > 0 ? `${rupiah(menu.sell_price_rupiah)}/${menu.unit}` : "belum diisi"} />
          <p className="pt-1 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
            Margin di sini hanya bahan+kemasan. Gas/listrik dan biaya operasional
            lain mengurangi untung bersih di laporan, bukan di HPP.
          </p>
        </div>
        <PriceMarginFields menu={menu}
          onSaved={() => { onToast("Harga jual diperbarui"); onSaved(); }} />
      </div>
    </Sheet>
  );
}

/* ------------------------- detail produksi ------------------------- */

function ProductionDetailSheet({ id, onClose, onChanged, onToast }: {
  id: number; onClose: () => void; onChanged: () => void; onToast: (m: string) => void;
}) {
  const [detail, setDetail] = useState<ProductionDetail | null>(null);
  const [error, setError] = useState("");
  const [voiding, setVoiding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    api.production.get(id)
      .then((d) => { if (live) setDetail(d); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [id, nonce]);

  const doVoid = async (reason: string) => {
    setBusy(true); setError("");
    try {
      await api.production.void(id, reason);
      onToast("Produksi dibatalkan — bahan kembali, menu jadi berkurang");
      onChanged();
      onClose();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <Sheet title={detail ? `Produksi ${detail.menu_name}` : "Detail Produksi"} onClose={onClose}>
      {!detail && !error && <Loading />}
      {error && !detail && <ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} />}
      {detail && (
        <div className="space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="num text-[20px] leading-6 font-bold tracking-tight">
                {fmtQty(detail.output_qty_milli)} {detail.unit}
                <span className="ml-2 text-[13px] font-semibold text-slate-500 dark:text-zinc-400">
                  HPP {rupiah(detail.hpp_rupiah)}/{detail.unit}
                </span>
              </p>
              <p className="num mt-0.5 text-[12px] text-slate-500 dark:text-zinc-400">
                {fmtDateTime(detail.created_at)} · total biaya {rupiah(detail.total_cost_rupiah)}
                {detail.status !== "voided" && <> · sisa batch {fmtQty(detail.remaining_qty_milli)} {detail.unit}</>}
              </p>
              {detail.note && <p className="mt-1 text-[13px] text-slate-600 dark:text-zinc-300">{detail.note}</p>}
            </div>
            {detail.status === "voided" && <SoftBadge tone="rose">Dibatalkan</SoftBadge>}
          </div>
          <div>
            <SectionTitle>Bahan + Kemasan Terpakai</SectionTitle>
            <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
              {detail.lines.map((l) => (
                <div key={l.item_id} className="flex items-center gap-3 px-3.5 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium">{l.item_name}</span>
                    <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                      {fmtQty(l.qty_milli)} {l.unit} × {rupiah(l.avg_cost_rupiah)}/{l.unit}
                    </span>
                  </span>
                  <span className="num shrink-0 text-[14px] font-semibold">{rupiah(l.cost_rupiah)}</span>
                </div>
              ))}
            </div>
          </div>
          {detail.status === "voided" && detail.void_reason && (
            <p className="rounded-xl bg-rose-500/10 px-3 py-2.5 text-[13px] leading-5 text-rose-700 dark:text-rose-300">
              Dibatalkan: {detail.void_reason}
            </p>
          )}
          {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
          {detail.status !== "voided" && (
            voiding ? (
              <VoidForm busy={busy} onCancel={() => setVoiding(false)} onConfirm={doVoid}
                explain="Membatalkan produksi mengembalikan bahan+kemasan ke stok dan mengurangi menu jadi. Bila hasil batch ini sudah terjual sebagian, pembatalan ditolak." />
            ) : (
              <VoidButton label="Batalkan Produksi" onClick={() => setVoiding(true)} />
            )
          )}
        </div>
      )}
    </Sheet>
  );
}
