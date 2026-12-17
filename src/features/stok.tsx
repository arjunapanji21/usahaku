import { lazy, memo, Suspense, useEffect, useMemo, useState } from "react";
import {
  api, errMsg, isLowStock, isOperationalName, itemKind, KIND_LABEL,
  type Item, type ItemKind, type StockMove,
} from "../lib/api";
import { fmtDateTime, fmtQty, parseMoney, parseQty, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import {
  EmptyState, ErrorBox, Field, Loading, MoneyInput, SectionTitle,
  Segmented, Sheet, SoftBadge, WarnBox,
} from "../components/ui";
import { ItemPicker } from "../components/searchable-select";
/* S12 code-split: sheet barcode (kamera/ZXing), paket, dan saran harga hanya
 * dimuat saat dipakai, bukan di chunk awal Stok. */
const BarcodeScannerSheet = lazy(() => import("./barcode").then((m) => ({ default: m.BarcodeScannerSheet })));
const PaketSection = lazy(() => import("./paket").then((m) => ({ default: m.PaketSection })));
const SaranHargaSection = lazy(() => import("./saran-harga").then((m) => ({ default: m.SaranHargaSection })));

/** Stok nyata (S2/S3): tabs per jenis, pencarian, daftar belanja dari
 *  stok menipis, tambah/edit item, detail + riwayat + opname beralasan,
 *  satuan beli konversi, nonaktif terpisah. Stok tidak pernah diedit
 *  langsung — hanya lewat belanja/opname (ledger). */

export interface ShoppingPrefill { item: Item; qtyMilli: number; totalRupiah: number }

const KINDS: ItemKind[] = ["bahan", "kemasan", "menu"];
const KIND_TAB: Record<ItemKind, string> = { bahan: "Bahan", kemasan: "Kemasan", menu: "Menu" };

/** Suggested buy: refill to twice the minimum (or 1 unit), whole units. */
export function suggestedBuy(item: Item): { qtyMilli: number; estimateRupiah: number } {
  const target = item.min_stock_milli > 0 ? item.min_stock_milli * 2 : 1000;
  const qtyMilli = Math.max(1000, Math.ceil((target - item.stock_milli) / 1000) * 1000);
  const price = item.last_buy_price_rupiah || item.avg_cost_rupiah;
  return { qtyMilli, estimateRupiah: Math.round((qtyMilli / 1000) * price) };
}

export function Stok({ dataVersion, onChanged, onToast, onMakePurchase, onGoRiwayat, onGoDaftarBelanja, onGoImport, onGoSaran }: {
  dataVersion: number;
  onChanged: () => void;
  onToast: (m: string) => void;
  onMakePurchase: (lines: ShoppingPrefill[]) => void;
  onGoRiwayat: () => void;
  onGoDaftarBelanja: () => void;
  onGoImport: () => void;
  onGoSaran: () => void;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [shopping, setShopping] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<ItemKind>("bahan");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([api.items.list(true), api.items.shoppingList().catch(() => [] as Item[])])
      .then(([list, shop]) => { if (live) { setItems(list); setShopping(shop); setError(""); } })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [dataVersion, nonce]);

  const q = query.trim().toLowerCase();
  const visible = useMemo(() => (items ?? []).filter((i) =>
    i.active && itemKind(i.kind) === tab
    && (!q || i.name.toLowerCase().includes(q) || (i.barcode ?? "").includes(q))),
  [items, tab, q]);
  const inactive = useMemo(() => (items ?? []).filter((i) =>
    !i.active && (!q || i.name.toLowerCase().includes(q))), [items, q]);
  const detailItem = detailId !== null ? items?.find((i) => i.id === detailId) : undefined;
  // S12 katalog 500 item: render awal 60 baris (filter/pencarian tetap dari
  // seluruh katalog); "tampilkan semua" eksplisit bila pengguna mau.
  const visibleShown = showAll ? visible : visible.slice(0, 60);
  const inactiveShown = showAll ? inactive : inactive.slice(0, 60);
  const shopTotal = shopping.reduce((s, i) => s + suggestedBuy(i).estimateRupiah, 0);

  if (!items && !error) return <Loading label="Memuat Stok…" />;
  if (!items) return <ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} />;

  return (
    <>
      {shopping.length > 0 && (
        <section className="rounded-[14px] border border-amber-500/30 bg-amber-500/10 p-3">
          <div className="flex items-center gap-2">
            <Icon name="list" size={16} className="shrink-0 text-amber-600 dark:text-amber-400" />
            <h2 className="text-[14px] leading-5 font-semibold text-amber-800 dark:text-amber-300">
              Daftar Belanja ({shopping.length} item menipis)
            </h2>
          </div>
          <ul className="mt-1.5 space-y-0.5">
            {shopping.slice(0, 20).map((i) => {
              const s = suggestedBuy(i);
              return (
                <li key={i.id} className="num flex items-baseline justify-between gap-2.5 text-[13px] leading-[18px] text-amber-900 dark:text-amber-200">
                  <span className="min-w-0 truncate">
                    {i.name} · sisa {fmtQty(i.stock_milli)} {i.unit} · beli ±{fmtQty(s.qtyMilli)} {i.unit}
                  </span>
                  <span className="shrink-0 font-semibold">
                    {s.estimateRupiah > 0 ? `±${rupiah(s.estimateRupiah)}` : "harga belum ada"}
                  </span>
                </li>
              );
            })}
          </ul>
          {shopping.length > 20 && (
            <p className="num mt-1.5 text-[12px] font-medium text-amber-800 dark:text-amber-300">
              +{shopping.length - 20} item menipis lainnya — lihat di Daftar Belanja.
            </p>
          )}
          <p className="num mt-1.5 text-[12px] text-amber-800 dark:text-amber-300">
            Estimasi dari harga beli terakhir{shopTotal > 0 && <> · total ±{rupiah(shopTotal)}</>}. Jumlah bisa diubah di form belanja.
          </p>
          <button
            onClick={() => onMakePurchase(shopping.map((i) => {
              const s = suggestedBuy(i);
              return { item: i, qtyMilli: s.qtyMilli, totalRupiah: s.estimateRupiah };
            }))}
            className="btn-primary mt-2 flex h-11 w-full items-center justify-center gap-1.5 rounded-[14px] text-[13.5px] whitespace-nowrap">
            <Icon name="clipboard" size={16} /> Jadikan Belanja Manual
          </button>
          <button onClick={onGoDaftarBelanja}
            className="btn-outline mt-1.5 flex h-11 w-full items-center justify-center gap-1.5 rounded-[14px] text-[13.5px] whitespace-nowrap">
            <Icon name="list" size={16} /> Buka Daftar Belanja (checklist + WA)
          </button>
        </section>
      )}

      <div className="flex gap-2">
        <div className="relative flex-1">
          <Icon name="search" size={18}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-500 dark:text-zinc-400" />
          <input className="input pl-10" value={query} placeholder="Cari item…"
            aria-label="Cari item" onChange={(e) => { setQuery(e.target.value); setShowAll(false); }} />
        </div>
        <button onClick={() => setAdding(true)}
          className="btn-primary flex h-11 shrink-0 items-center gap-1 rounded-[14px] px-3 text-[13.5px] whitespace-nowrap">
          <Icon name="plus" size={16} /> Item
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <button onClick={() => setScanOpen(true)} aria-label="Scan Barcode"
          className="btn-outline flex h-11 items-center justify-center gap-1 rounded-[14px] px-1.5 text-[12.5px] whitespace-nowrap">
          <Icon name="barcode" size={15} /> Scan
        </button>
        <button onClick={onGoDaftarBelanja}
          className="btn-outline flex h-11 items-center justify-center gap-1 rounded-[14px] px-1.5 text-[12.5px] whitespace-nowrap">
          <Icon name="list" size={15} /> Daftar Belanja
        </button>
        <button onClick={onGoImport}
          className="btn-outline flex h-11 items-center justify-center gap-1 rounded-[14px] px-1.5 text-[12.5px] whitespace-nowrap">
          <Icon name="clipboard" size={15} /> Import CSV
        </button>
      </div>

      <Segmented label="Jenis item" value={tab} onChange={(t) => { setTab(t); setShowAll(false); }}
        options={KINDS.map((k) => ({ id: k, label: KIND_TAB[k] }))} />

      {visible.length === 0 ? (
        <EmptyState icon="package"
          title={q ? `Tidak ada “${query.trim()}” di ${KIND_LABEL[tab]}` : `Belum ada ${KIND_LABEL[tab].toLowerCase()}`}
          body={q
            ? "Coba kata lain, atau tambahkan sebagai item baru."
            : tab === "menu"
              ? "Menu siap jual yang kamu jual di Kasir tampil di sini beserta harga jualnya."
              : `${KIND_LABEL[tab]} yang kamu beli akan tercatat stok dan harga rata-ratanya di sini.`}
          cta="Tambah Item" onCta={() => setAdding(true)} />
      ) : (
        <>
          <div className="card divide-y divide-slate-100 rounded-[14px] p-0 dark:divide-zinc-800">
            {visibleShown.map((i) => <ItemRow key={i.id} item={i} onOpen={setDetailId} />)}
          </div>
          {visible.length > visibleShown.length && (
            <button onClick={() => setShowAll(true)}
              className="btn-outline flex w-full items-center justify-center text-[13px]">
              Tampilkan {visible.length - visibleShown.length} item lainnya ({visible.length} total)
            </button>
          )}
        </>
      )}

      {tab === "menu" && (
        <>
          <Suspense fallback={null}>
            <SaranHargaSection dataVersion={dataVersion} onChanged={onChanged}
              onToast={onToast} onOpenAll={onGoSaran} />
            <PaketSection dataVersion={dataVersion} onChanged={onChanged} onToast={onToast} />
          </Suspense>
        </>
      )}

      {inactive.length > 0 && (
        <section>
          <SectionTitle>Nonaktif ({inactive.length})</SectionTitle>
          <div className="card mt-2 divide-y divide-slate-100 rounded-[14px] p-0 dark:divide-zinc-800">
            {inactiveShown.map((i) => <ItemRow key={i.id} item={i} onOpen={setDetailId} />)}
          </div>
          {inactive.length > inactiveShown.length && (
            <button onClick={() => setShowAll(true)}
              className="btn-outline mt-2 flex w-full items-center justify-center text-[13px]">
              Tampilkan {inactive.length - inactiveShown.length} item nonaktif lainnya
            </button>
          )}
          <p className="mt-1.5 px-0.5 text-[12px] text-slate-500 dark:text-zinc-400">
            Item nonaktif tidak muncul di pilihan belanja; riwayatnya tetap terbaca.
          </p>
        </section>
      )}

      <button onClick={onGoRiwayat}
        className="btn-outline flex h-11 w-full items-center justify-center gap-1.5 rounded-[14px] text-[13.5px] whitespace-nowrap">
        <Icon name="history" size={16} /> Riwayat Belanja
      </button>

      {adding && (
        <ItemFormSheet initialKind={tab} onClose={() => setAdding(false)}
          onSaved={(item) => {
            setAdding(false);
            setTab(itemKind(item.kind));
            onToast(`Item “${item.name}” ditambahkan`);
            onChanged();
          }} />
      )}
      {detailItem && (
        <ItemDetailSheet item={detailItem} onClose={() => setDetailId(null)}
          onChanged={onChanged} onToast={onToast} />
      )}
      {scanOpen && (
        <Suspense fallback={null}>
        <BarcodeScannerSheet title="Scan Barcode Item"
          hint="Barcode yang sudah terdaftar membuka detail item. Yang belum dikenal bisa dihubungkan ke item yang ada — tidak membuat item hantu."
          onClose={() => setScanOpen(false)}
          onCode={async (code) => {
            setScanOpen(false);
            try {
              const item = await api.items.byBarcode(code);
              if (item) {
                setTab(itemKind(item.kind));
                setDetailId(item.id);
                onToast(`${item.name} ditemukan dari barcode`);
              } else {
                setUnknownBarcode(code);
              }
            } catch (e) { onToast(errMsg(e)); }
          }} />
        </Suspense>
      )}
      {unknownBarcode && (
        <ItemPicker items={items} onToast={onToast}
          title={`Hubungkan Barcode ${unknownBarcode}`}
          onClose={() => setUnknownBarcode(null)}
          onSelect={async (item) => {
            const code = unknownBarcode;
            setUnknownBarcode(null);
            try {
              await api.receipt.linkBarcode(item.id, code);
              onToast(`Barcode ${code} terhubung ke ${item.name}`);
              setDetailId(item.id);
              onChanged();
            } catch (e) { onToast(errMsg(e)); }
          }} />
      )}
    </>
  );
}

const ItemRow = memo(function ItemRow({ item, onOpen }: { item: Item; onOpen: (id: number) => void }) {
  const kind = itemKind(item.kind);
  const low = isLowStock(item);
  const meta = kind === "menu"
    ? item.sell_price_rupiah > 0
      ? `Jual ${rupiah(item.sell_price_rupiah)}/${item.unit}`
      : "Harga jual belum diisi"
    : item.avg_cost_rupiah > 0
      ? `Rata-rata ${rupiah(item.avg_cost_rupiah)}/${item.unit}`
      : "Belum ada harga beli";
  return (
    <button onClick={() => onOpen(item.id)}
      className="flex min-h-[52px] w-full items-center gap-2.5 px-3 py-2.5 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 truncate text-[14.5px] leading-5 font-medium">{item.name}</span>
          {item.active && item.stock_milli <= 0 && kind !== "menu" && <SoftBadge tone="rose">Habis</SoftBadge>}
          {item.active && low && item.stock_milli > 0 && <SoftBadge tone="amber">Menipis</SoftBadge>}
          {!item.active && <SoftBadge>Nonaktif</SoftBadge>}
        </span>
        <span className="num mt-0.5 block truncate text-[12px] leading-4 text-slate-500 dark:text-zinc-400">{meta}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="num block text-[14.5px] leading-5 font-bold">
          {fmtQty(item.stock_milli)} <span className="text-[12px] font-semibold text-slate-500 dark:text-zinc-400">{item.unit}</span>
        </span>
        {item.min_stock_milli > 0 && (
          <span className="num block text-[11.5px] leading-4 text-slate-500 dark:text-zinc-400">
            ambang {fmtQty(item.min_stock_milli)}
          </span>
        )}
      </span>
    </button>
  );
});

/* ------------------------- add / edit form ------------------------- */

export function ItemFormSheet({ item, initialKind, onClose, onSaved }: {
  item?: Item; initialKind?: ItemKind;
  onClose: () => void; onSaved: (item: Item) => void;
}) {
  const editing = item !== undefined;
  const [name, setName] = useState(item?.name ?? "");
  const [kind, setKind] = useState<ItemKind>(item ? itemKind(item.kind) : initialKind ?? "bahan");
  const [unit, setUnit] = useState(item?.unit ?? "kg");
  const [sellPrice, setSellPrice] = useState(
    item && item.sell_price_rupiah > 0 ? item.sell_price_rupiah.toLocaleString("id-ID") : "");
  const [minStock, setMinStock] = useState(
    item && item.min_stock_milli > 0 ? fmtQty(item.min_stock_milli) : "");
  const [openingStock, setOpeningStock] = useState("");
  const [openingCost, setOpeningCost] = useState("");
  const [buyUnit, setBuyUnit] = useState("");
  const [buyFactor, setBuyFactor] = useState("");
  const [barcode, setBarcode] = useState(item?.barcode ?? "");
  const [wholesalePrice, setWholesalePrice] = useState(
    item && item.wholesale_price_rupiah > 0 ? item.wholesale_price_rupiah.toLocaleString("id-ID") : "");
  const [wholesaleMin, setWholesaleMin] = useState(
    item && item.wholesale_price_rupiah > 0 ? fmtQty(item.wholesale_min_qty_milli) : "10");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const operational = isOperationalName(name);
  const openingQty = parseQty(openingStock);

  const save = async () => {
    if (!name.trim()) return setError("Nama item wajib diisi");
    if (!unit.trim()) return setError("Satuan pakai wajib diisi, mis. kg atau pcs");
    const min = minStock.trim() ? parseQty(minStock) : 0;
    if (Number.isNaN(min) || min < 0) return setError("Ambang menipis tidak valid");
    setBusy(true); setError("");
    try {
      const wholesale = parseMoney(wholesalePrice) || 0;
      const wholesaleMinQty = parseQty(wholesaleMin);
      if (wholesale > 0 && (Number.isNaN(wholesaleMinQty) || wholesaleMinQty <= 0)) {
        throw new Error("Ambang grosir harus lebih dari nol");
      }
      let saved: Item;
      if (editing) {
        saved = await api.items.update(item.id, {
          name: name.trim(), kind, unit: unit.trim().toLowerCase(),
          sellPriceRupiah: parseMoney(sellPrice) || 0,
          minStockMilli: Math.round(min * 1000),
          barcode: barcode.trim() || null,
          wholesalePriceRupiah: wholesale,
          wholesaleMinQtyMilli: Math.round((wholesaleMinQty || 10) * 1000),
        });
      } else {
        const opening = openingStock.trim() ? openingQty : 0;
        if (Number.isNaN(opening) || opening < 0) throw new Error("Stok awal tidak valid");
        saved = await api.items.createFull({
          name: name.trim(), kind, unit: unit.trim().toLowerCase(),
          sellPriceRupiah: parseMoney(sellPrice) || 0,
          minStockMilli: Math.round(min * 1000),
          openingStockMilli: Math.round(opening * 1000),
          openingCostRupiah: opening > 0 ? parseMoney(openingCost) || 0 : 0,
          barcode: barcode.trim() || null,
          wholesalePriceRupiah: wholesale,
          wholesaleMinQtyMilli: Math.round((wholesaleMinQty || 10) * 1000),
        });
        const factor = parseQty(buyFactor);
        if (buyUnit.trim() && factor > 0) {
          saved = await api.items.addUnit(
            saved.id, buyUnit.trim().toLowerCase(), Math.round(factor * 1000));
        }
      }
      onSaved(saved);
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <Sheet title={editing ? "Edit Item" : "Tambah Item"} onClose={onClose}>
      <div className="space-y-3.5">
        <Field label="Nama item">
          <input className="input" autoFocus={!editing} value={name}
            onChange={(e) => setName(e.target.value)} placeholder="Mis. Beras" />
        </Field>
        {operational && (
          <WarnBox>
            Gas dan listrik adalah biaya operasional, bukan stok. Catat di
            menu <strong>Kas → Catat Biaya</strong>, bukan sebagai item.
          </WarnBox>
        )}
        <Field label="Jenis">
          <Segmented label="Jenis item" value={kind} onChange={setKind} options={[
            { id: "bahan", label: "Bahan" }, { id: "kemasan", label: "Kemasan" },
            { id: "menu", label: "Menu" },
          ]} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Satuan pakai" hint="Stok dihitung per satuan ini">
            <input className="input" value={unit} onChange={(e) => setUnit(e.target.value)}
              placeholder="kg" list="satuan-umum-stok" />
          </Field>
          <Field label={kind === "menu" ? "Harga jual" : "Harga jual (boleh kosong)"}>
            <MoneyInput value={sellPrice} onChange={setSellPrice} />
          </Field>
        </div>
        <datalist id="satuan-umum-stok">
          {["kg", "gram", "liter", "ml", "pcs", "porsi", "gelas", "bungkus", "butir", "ikat"].map((u) =>
            <option key={u} value={u} />)}
        </datalist>
        <Field label={`Ambang stok menipis (${unit.trim() || "satuan"})`}
          hint="Di bawah angka ini item masuk daftar belanja. Kosongkan bila tidak perlu.">
          <input className="input num" inputMode="decimal" value={minStock}
            onChange={(e) => setMinStock(e.target.value)} placeholder="Mis. 5" />
        </Field>
        {kind === "menu" && (
          <div className="rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
            <p className="text-[13px] font-semibold">Harga grosir & barcode (boleh kosong)</p>
            <p className="mt-0.5 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
              Harga grosir berlaku di Kasir saat jumlah mencapai ambang.
              Barcode dipakai pencarian kode manual di Kasir.
            </p>
            <div className="mt-2.5 grid grid-cols-2 gap-3">
              <Field label="Harga grosir">
                <MoneyInput value={wholesalePrice} onChange={setWholesalePrice} />
              </Field>
              <Field label={`Ambang grosir (${unit.trim() || "satuan"})`}>
                <input className="input num" inputMode="decimal" value={wholesaleMin}
                  onChange={(e) => setWholesaleMin(e.target.value)} placeholder="10" />
              </Field>
            </div>
            <div className="mt-3">
              <Field label="Kode barcode">
                <input className="input num" inputMode="numeric" value={barcode}
                  onChange={(e) => setBarcode(e.target.value)} placeholder="Mis. 8991001001" />
              </Field>
            </div>
          </div>
        )}

        {!editing && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label={`Stok awal (${unit.trim() || "satuan"})`}>
                <input className="input num" inputMode="decimal" value={openingStock}
                  onChange={(e) => setOpeningStock(e.target.value)} placeholder="0" />
              </Field>
              <Field label="Biaya total stok awal"
                hint={openingQty > 0 ? "Total yang dulu dibayar untuk stok ini" : "Isi bila stok awal > 0"}>
                <MoneyInput value={openingCost} onChange={setOpeningCost} />
              </Field>
            </div>
            <div className="rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
              <p className="text-[13px] font-semibold">Satuan beli (boleh kosong)</p>
              <p className="mt-0.5 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                Bila belinya per karung/dus tapi stok dihitung per {unit.trim() || "satuan pakai"}.
              </p>
              <div className="mt-2.5 grid grid-cols-2 gap-3">
                <Field label="Nama satuan beli">
                  <input className="input" value={buyUnit}
                    onChange={(e) => setBuyUnit(e.target.value)} placeholder="karung" />
                </Field>
                <Field label={`1 ${buyUnit.trim() || "satuan beli"} = … ${unit.trim() || "satuan"}`}>
                  <input className="input num" inputMode="decimal" value={buyFactor}
                    onChange={(e) => setBuyFactor(e.target.value)} placeholder="25" />
                </Field>
              </div>
            </div>
          </>
        )}
        {editing && (
          <p className="text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
            Mengubah nama/harga tidak mengubah stok. Koreksi stok lewat Opname di detail item.
          </p>
        )}
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button onClick={save} disabled={busy || operational}
          className="btn-primary flex w-full items-center justify-center text-[15px]">
          {busy ? "Menyimpan…" : editing ? "Simpan Perubahan" : "Tambah Item"}
        </button>
      </div>
    </Sheet>
  );
}

/* --------------------------- detail sheet -------------------------- */

type DetailMode = "detail" | "edit" | "opname" | "unit" | "deactivate" | "pricing" | "variants";

function ItemDetailSheet({ item: initial, onClose, onChanged, onToast }: {
  item: Item; onClose: () => void; onChanged: () => void; onToast: (m: string) => void;
}) {
  const [item, setItem] = useState(initial);
  const [mode, setMode] = useState<DetailMode>("detail");
  const [history, setHistory] = useState<StockMove[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const kind = itemKind(item.kind);

  const loadHistory = () => {
    api.items.history(item.id).then(setHistory).catch((e) => setError(errMsg(e)));
  };
  useEffect(loadHistory, [item.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = async () => {
    const list = await api.items.list(true);
    const fresh = list.find((i) => i.id === item.id);
    if (fresh) setItem(fresh);
    loadHistory();
    onChanged();
  };

  if (mode === "edit") {
    return (
      <ItemFormSheet item={item} onClose={() => setMode("detail")}
        onSaved={(saved) => { setItem(saved); setMode("detail"); onToast("Item diperbarui"); onChanged(); }} />
    );
  }

  const actionBtn = "btn-outline flex min-h-11 items-center justify-center gap-2 text-[13px]";

  return (
    <Sheet title={item.name} onClose={onClose}>
      <div className="space-y-3.5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="num text-[20px] leading-6 font-bold tracking-tight">
              {fmtQty(item.stock_milli)} <span className="text-[13px] font-semibold text-slate-500 dark:text-zinc-400">{item.unit}</span>
            </p>
            <p className="mt-0.5 text-[12px] text-slate-500 dark:text-zinc-400">Stok tercatat</p>
          </div>
          <div className="flex shrink-0 gap-1.5">
            <SoftBadge>{KIND_LABEL[kind]}</SoftBadge>
            {!item.active && <SoftBadge tone="rose">Nonaktif</SoftBadge>}
            {item.active && item.stock_milli <= 0 && kind !== "menu" && <SoftBadge tone="rose">Habis</SoftBadge>}
            {item.active && isLowStock(item) && item.stock_milli > 0 && <SoftBadge tone="amber">Menipis</SoftBadge>}
          </div>
        </div>

        <dl className="num space-y-1.5 text-[13px]">
          {item.avg_cost_rupiah > 0 && (
            <div className="flex justify-between"><dt className="text-slate-500 dark:text-zinc-400">Harga rata-rata</dt>
              <dd className="font-semibold">{rupiah(item.avg_cost_rupiah)}/{item.unit}</dd></div>
          )}
          {item.last_buy_price_rupiah > 0 && (
            <div className="flex justify-between"><dt className="text-slate-500 dark:text-zinc-400">Harga beli terakhir</dt>
              <dd className="font-semibold">{rupiah(item.last_buy_price_rupiah)}/{item.unit}</dd></div>
          )}
          {item.sell_price_rupiah > 0 && (
            <div className="flex justify-between"><dt className="text-slate-500 dark:text-zinc-400">Harga jual</dt>
              <dd className="font-semibold">{rupiah(item.sell_price_rupiah)}/{item.unit}</dd></div>
          )}
          {item.last_hpp_rupiah > 0 && (
            <div className="flex justify-between"><dt className="text-slate-500 dark:text-zinc-400">HPP terakhir</dt>
              <dd className="font-semibold">{rupiah(item.last_hpp_rupiah)}/{item.unit}</dd></div>
          )}
          {item.wholesale_price_rupiah > 0 && (
            <div className="flex justify-between"><dt className="text-slate-500 dark:text-zinc-400">Harga grosir</dt>
              <dd className="font-semibold">{rupiah(item.wholesale_price_rupiah)}/{item.unit} · ≥{fmtQty(item.wholesale_min_qty_milli)} {item.unit}</dd></div>
          )}
          {item.barcode && (
            <div className="flex justify-between"><dt className="text-slate-500 dark:text-zinc-400">Barcode</dt>
              <dd className="font-semibold">{item.barcode}</dd></div>
          )}
          {item.variants.length > 0 && (
            <div className="flex justify-between"><dt className="text-slate-500 dark:text-zinc-400">Varian</dt>
              <dd className="font-semibold">{item.variants.map((v) => `${v.name} ${rupiah(v.price_rupiah)}`).join(" · ")}</dd></div>
          )}
          {item.min_stock_milli > 0 && (
            <div className="flex justify-between"><dt className="text-slate-500 dark:text-zinc-400">Ambang menipis</dt>
              <dd className="font-semibold">{fmtQty(item.min_stock_milli)} {item.unit}</dd></div>
          )}
          {item.units.map((u) => (
            <div key={u.unit_name} className="flex justify-between">
              <dt className="text-slate-500 dark:text-zinc-400">Satuan beli</dt>
              <dd className="font-semibold">1 {u.unit_name} = {fmtQty(u.factor_milli)} {item.unit}</dd>
            </div>
          ))}
        </dl>

        {mode === "detail" && (
          <div className="grid grid-cols-2 gap-2.5">
            <button className={actionBtn} onClick={() => setMode("edit")}>
              <Icon name="pencil" size={17} /> Edit
            </button>
            <button className={actionBtn} onClick={() => setMode("opname")}>
              <Icon name="scale" size={17} /> Opname
            </button>
            <button className={actionBtn} onClick={() => setMode("unit")}>
              <Icon name="plus" size={17} /> Satuan Beli
            </button>
            {kind === "menu" && (
              <>
                <button className={actionBtn} onClick={() => setMode("pricing")}>
                  <Icon name="percent" size={17} /> Harga & Grosir
                </button>
                <button className={actionBtn} onClick={() => setMode("variants")}>
                  <Icon name="list" size={17} /> Varian ({item.variants.length})
                </button>
              </>
            )}
            {item.active ? (
              <button className={actionBtn} onClick={() => setMode("deactivate")}>
                <Icon name="ban" size={17} /> Nonaktifkan
              </button>
            ) : (
              <button className={actionBtn} disabled={busy} onClick={async () => {
                setBusy(true);
                try {
                  setItem(await api.items.setActive(item.id, true));
                  onToast(`“${item.name}” aktif lagi`);
                  onChanged();
                } catch (e) { setError(errMsg(e)); }
                setBusy(false);
              }}>
                <Icon name="check" size={17} /> Aktifkan
              </button>
            )}
          </div>
        )}

        {mode === "opname" && (
          <OpnameForm item={item} onCancel={() => setMode("detail")}
            onDone={async () => { setMode("detail"); onToast("Opname tercatat"); await refresh(); }} />
        )}
        {mode === "unit" && (
          <AddUnitForm item={item} onCancel={() => setMode("detail")}
            onDone={(saved) => { setItem(saved); setMode("detail"); onToast("Satuan beli ditambahkan"); onChanged(); }} />
        )}
        {mode === "pricing" && (
          <PricingForm item={item} onCancel={() => setMode("detail")}
            onDone={(saved) => { setItem(saved); setMode("detail"); onToast("Harga & grosir diperbarui"); onChanged(); }} />
        )}
        {mode === "variants" && (
          <VariantsForm item={item} onCancel={() => setMode("detail")}
            onDone={(saved) => { setItem(saved); onChanged(); }} onToast={onToast} />
        )}
        {mode === "deactivate" && (
          <div className="space-y-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5">
            <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
              “{item.name}” tidak muncul lagi di pilihan belanja. Stok dan riwayatnya
              tetap tersimpan dan bisa diaktifkan lagi kapan saja.
            </p>
            <div className="flex gap-2.5">
              <button onClick={() => setMode("detail")} disabled={busy}
                className="btn-outline flex-1 text-[14px]">Kembali</button>
              <button disabled={busy} className="btn-danger flex-[2] text-[14px]" onClick={async () => {
                setBusy(true);
                try {
                  setItem(await api.items.setActive(item.id, false));
                  setMode("detail");
                  onToast(`“${item.name}” dinonaktifkan`);
                  onChanged();
                } catch (e) { setError(errMsg(e)); }
                setBusy(false);
              }}>{busy ? "Memproses…" : "Ya, Nonaktifkan"}</button>
            </div>
          </div>
        )}

        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}

        <section>
          <SectionTitle>Riwayat Pergerakan</SectionTitle>
          {history === null ? <Loading label="Memuat riwayat…" />
            : history.length === 0 ? (
              <p className="mt-2 text-[13px] text-slate-500 dark:text-zinc-400">
                Belum ada pergerakan stok. Belanja dan opname akan tercatat di sini.
              </p>
            ) : (
              <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
                {history.map((m) => (
                  <div key={m.id} className="flex items-center gap-3 px-3.5 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{m.reason}</span>
                      <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                        {fmtDateTime(m.created_at)} · sisa {fmtQty(m.balance_milli)} {item.unit}
                      </span>
                    </span>
                    <span className={`num shrink-0 text-[13px] font-bold ${m.delta_milli < 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}`}>
                      {m.delta_milli > 0 ? "+" : ""}{fmtQty(m.delta_milli)} {item.unit}
                    </span>
                  </div>
                ))}
              </div>
            )}
        </section>
      </div>
    </Sheet>
  );
}

function OpnameForm({ item, onCancel, onDone }: {
  item: Item; onCancel: () => void; onDone: () => void;
}) {
  const [physical, setPhysical] = useState(fmtQty(item.stock_milli));
  const [reasonKind, setReasonKind] = useState("Rusak");
  const [reasonText, setReasonText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const phys = parseQty(physical);
  const deltaMilli = Number.isNaN(phys) ? null : Math.round(phys * 1000) - item.stock_milli;

  const save = async () => {
    if (Number.isNaN(phys) || phys < 0) return setError("Stok fisik tidak valid");
    const reason = reasonText.trim() ? `${reasonKind} — ${reasonText.trim()}` : reasonKind;
    setBusy(true); setError("");
    try {
      await api.items.opname(item.id, Math.round(phys * 1000), reason);
      onDone();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
      <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
        Hitung stok asli di dapur/gudang. Selisihnya tercatat sebagai penyesuaian
        beralasan — kas tidak berubah.
      </p>
      <Field label={`Stok fisik sekarang (${item.unit})`}
        hint={`Tercatat ${fmtQty(item.stock_milli)} ${item.unit}${deltaMilli !== null && deltaMilli !== 0
          ? ` · selisih ${deltaMilli > 0 ? "+" : ""}${fmtQty(deltaMilli)} ${item.unit}` : ""}`}>
        <input className="input num" inputMode="decimal" autoFocus value={physical}
          onChange={(e) => setPhysical(e.target.value)} />
      </Field>
      <Field label="Alasan selisih">
        <span className="relative block">
          <select className="input" value={reasonKind} onChange={(e) => setReasonKind(e.target.value)}>
            {["Rusak", "Hilang", "Salah catat", "Terpakai belum tercatat", "Lainnya"].map((r) =>
              <option key={r} value={r}>{r}</option>)}
          </select>
          <Icon name="chevronDown" size={18}
            className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-slate-500 dark:text-zinc-400" />
        </span>
      </Field>
      <Field label="Catatan (boleh kosong)">
        <input className="input" value={reasonText} onChange={(e) => setReasonText(e.target.value)}
          placeholder="Mis. tumpah saat masak" />
      </Field>
      {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex gap-2.5">
        <button onClick={onCancel} disabled={busy} className="btn-outline flex-1 text-[14px]">Kembali</button>
        <button onClick={save} disabled={busy} className="btn-primary flex-[2] text-[14px]">
          {busy ? "Menyimpan…" : "Simpan Opname"}
        </button>
      </div>
    </div>
  );
}

function AddUnitForm({ item, onCancel, onDone }: {
  item: Item; onCancel: () => void; onDone: (item: Item) => void;
}) {
  const [unitName, setUnitName] = useState("");
  const [factor, setFactor] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    const f = parseQty(factor);
    if (!unitName.trim()) return setError("Nama satuan beli wajib diisi, mis. karung");
    if (Number.isNaN(f) || f <= 0) return setError(`Isi konversi: 1 ${unitName.trim()} berapa ${item.unit}?`);
    setBusy(true); setError("");
    try {
      onDone(await api.items.addUnit(item.id, unitName.trim().toLowerCase(), Math.round(f * 1000)));
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
      <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
        Beli per karung/dus, stok tetap dihitung per {item.unit}. Konversi kamu yang
        menentukan — aplikasi tidak menebak.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Nama satuan beli">
          <input className="input" autoFocus value={unitName}
            onChange={(e) => setUnitName(e.target.value)} placeholder="karung" />
        </Field>
        <Field label={`1 ${unitName.trim() || "satuan beli"} = … ${item.unit}`}>
          <input className="input num" inputMode="decimal" value={factor}
            onChange={(e) => setFactor(e.target.value)} placeholder="25" />
        </Field>
      </div>
      {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex gap-2.5">
        <button onClick={onCancel} disabled={busy} className="btn-outline flex-1 text-[14px]">Kembali</button>
        <button onClick={save} disabled={busy} className="btn-primary flex-[2] text-[14px]">
          {busy ? "Menyimpan…" : "Tambah Satuan"}
        </button>
      </div>
    </div>
  );
}

/** Edit harga jual + grosir + barcode menu (dipakai Kasir: varian >
 *  grosir saat qty >= ambang > harga dasar). */
function PricingForm({ item, onCancel, onDone }: {
  item: Item; onCancel: () => void; onDone: (item: Item) => void;
}) {
  const [sellPrice, setSellPrice] = useState(
    item.sell_price_rupiah > 0 ? item.sell_price_rupiah.toLocaleString("id-ID") : "");
  const [wholesalePrice, setWholesalePrice] = useState(
    item.wholesale_price_rupiah > 0 ? item.wholesale_price_rupiah.toLocaleString("id-ID") : "");
  const [wholesaleMin, setWholesaleMin] = useState(fmtQty(item.wholesale_min_qty_milli || 10000));
  const [barcode, setBarcode] = useState(item.barcode ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sellNum = parseMoney(sellPrice) || 0;
  const margin = sellNum - item.last_hpp_rupiah;

  const save = async () => {
    const wholesale = parseMoney(wholesalePrice) || 0;
    const minQty = parseQty(wholesaleMin);
    if (wholesale > 0 && (Number.isNaN(minQty) || minQty <= 0)) {
      return setError("Ambang grosir harus lebih dari nol");
    }
    setBusy(true); setError("");
    try {
      onDone(await api.items.updatePricing(item.id, {
        sellPriceRupiah: sellNum,
        wholesalePriceRupiah: wholesale,
        wholesaleMinQtyMilli: Math.round((minQty || 10) * 1000),
        barcode: barcode.trim() || null,
      }));
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
      <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
        Di Kasir urutannya: harga varian, lalu harga grosir bila jumlah
        mencapai ambang, lalu harga dasar ini.
        {item.last_hpp_rupiah > 0 && <> HPP terakhir {rupiah(item.last_hpp_rupiah)}/{item.unit}.</>}
      </p>
      <Field label={`Harga jual dasar per ${item.unit}`}>
        <MoneyInput value={sellPrice} onChange={setSellPrice} />
      </Field>
      {item.last_hpp_rupiah > 0 && sellNum > 0 && (
        <p className={`num text-[13px] font-semibold ${margin >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
          Margin {rupiah(margin)}/{item.unit} ({Math.round((margin / sellNum) * 100)}%)
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Harga grosir" hint="Kosong = tidak ada grosir">
          <MoneyInput value={wholesalePrice} onChange={setWholesalePrice} />
        </Field>
        <Field label={`Ambang grosir (${item.unit})`}>
          <input className="input num" inputMode="decimal" value={wholesaleMin}
            onChange={(e) => setWholesaleMin(e.target.value)} placeholder="10" />
        </Field>
      </div>
      <Field label="Kode barcode" hint="Untuk pencarian kode manual di Kasir">
        <input className="input num" inputMode="numeric" value={barcode}
          onChange={(e) => setBarcode(e.target.value)} placeholder="Mis. 8991001001" />
      </Field>
      {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex gap-2.5">
        <button onClick={onCancel} disabled={busy} className="btn-outline flex-1 text-[14px]">Kembali</button>
        <button onClick={save} disabled={busy} className="btn-primary flex-[2] text-[14px]">
          {busy ? "Menyimpan…" : "Simpan Harga"}
        </button>
      </div>
    </div>
  );
}

/** Kelola varian menu: nama + harga varian penuh (selisih dari harga
 *  dasar dihitung di sini, core menyimpan delta). */
function VariantsForm({ item, onCancel, onDone, onToast }: {
  item: Item; onCancel: () => void; onDone: (item: Item) => void;
  onToast: (m: string) => void;
}) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    const priceNum = parseMoney(price);
    if (!name.trim()) return setError("Nama varian wajib diisi");
    if (Number.isNaN(priceNum) || priceNum < 0) return setError("Harga varian tidak valid");
    setBusy(true); setError("");
    try {
      const delta = priceNum - item.sell_price_rupiah;
      const saved = editingId !== null
        ? await api.items.updateVariant(item.id, editingId, name.trim(), delta)
        : await api.items.addVariant(item.id, name.trim(), delta);
      setName(""); setPrice(""); setEditingId(null);
      onDone(saved);
      onToast(editingId !== null ? "Varian diperbarui" : `Varian “${name.trim()}” ditambahkan`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (variantId: number, variantName: string) => {
    setBusy(true); setError("");
    try {
      onDone(await api.items.deleteVariant(item.id, variantId));
      onToast(`Varian “${variantName}” dihapus`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
      <p className="text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
        Varian terjual pada harga variannya sendiri di Kasir, mengalahkan
        harga grosir dan harga dasar {rupiah(item.sell_price_rupiah)}/{item.unit}.
      </p>
      {item.variants.length === 0 ? (
        <p className="text-[13px] text-slate-500 dark:text-zinc-400">
          Belum ada varian. Mis. “Pedas” atau “Jumbo” dengan harga berbeda.
        </p>
      ) : (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-zinc-800 dark:border-zinc-800">
          {item.variants.map((v) => (
            <div key={v.id} className="flex min-h-[52px] items-center gap-2 px-3.5 py-2">
              <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{v.name}</span>
              <span className="num shrink-0 text-[14px] font-bold">{rupiah(v.price_rupiah)}</span>
              <button aria-label={`Edit varian ${v.name}`} disabled={busy}
                onClick={() => {
                  setEditingId(v.id); setName(v.name);
                  setPrice(v.price_rupiah.toLocaleString("id-ID"));
                }}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-500 transition active:bg-slate-100 dark:text-zinc-400 dark:active:bg-zinc-800">
                <Icon name="pencil" size={17} />
              </button>
              <button aria-label={`Hapus varian ${v.name}`} disabled={busy}
                onClick={() => remove(v.id, v.name)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-rose-600 transition active:bg-rose-500/10 dark:text-rose-400">
                <Icon name="trash" size={17} />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label={editingId !== null ? "Edit nama varian" : "Nama varian baru"}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)}
            placeholder="Mis. Jumbo" />
        </Field>
        <Field label="Harga varian">
          <MoneyInput value={price} onChange={setPrice} />
        </Field>
      </div>
      {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex gap-2.5">
        <button onClick={onCancel} disabled={busy} className="btn-outline flex-1 text-[14px]">Selesai</button>
        <button onClick={save} disabled={busy} className="btn-primary flex-[2] text-[14px]">
          {busy ? "Menyimpan…" : editingId !== null ? "Simpan Varian" : "Tambah Varian"}
        </button>
      </div>
    </div>
  );
}
