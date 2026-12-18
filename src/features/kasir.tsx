import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  api, errMsg, itemKind,
  type Customer, type DpOrder, type HeldOrder, type Item, type Package,
  type SaleInput, type TxDetail, type TxPayment, type TxSummary,
} from "../lib/api";
import { fmtDateTime, fmtQty, parseMoney, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import {
  BackRow, EmptyState, ErrorBox, Field, Loading, MoneyInput, SectionTitle,
  Segmented, Sheet, SoftBadge, Toggle, WarnBox,
} from "../components/ui";
import {
  CustomerPicker, DiscountControl, KvRow, SearchBox, Stepper,
  discountNominal, newIdemKey, noDiscount, plusDaysStr,
  type Discount,
} from "./shared";
import { TxDetailSheet, TxRow, paymentLabel } from "./transaksi";
import { QrisPayBlock } from "./qris";
import { api79, type StoreLogo } from "../lib/api-s79";
import { grayPreviewDataUrl } from "../lib/printer";
/* Sheet barcode lazy: ZXing/kamera hanya dimuat saat Scan diketuk. */
const BarcodeScannerSheet = lazy(() => import("./barcode").then((m) => ({ default: m.BarcodeScannerSheet })));
import { ItemPicker } from "../components/searchable-select";

/** S5 Kasir. Menu/paket dan keranjang terpisah; aturan harga core:
 *  varian > grosir (qty >= ambang) > dasar, paket = harga paket, lalu
 *  diskon baris, lalu diskon total (persen dikonversi ke nominal di sini).
 *  Draf keranjang autosave + pulih dengan banner; tahan pesanan bernama;
 *  bayar tunai/QRIS manual/bon/split tunai+QRIS; DP + pelunasan jadi
 *  penjualan; retur dari detail penjualan (transaksi.tsx). Scan barcode kamera S10 (BarcodeDetector/ZXing lokal/manual). S9: QRIS dinamis fullscreen (porsi QRIS saja saat
 *  split, konfirmasi settlement manual) + struk masuk antrean cetak
 *  setelah bayar; bridge Bluetooth printer native (plugin lokal). */

interface CartLine {
  key: string;
  itemId: number | null;
  packageId: number | null;
  variantId: number | null;
  variantName: string | null;
  name: string;
  unit: string;
  qtyMilli: number;
  discount: Discount;
}
interface CartPayload {
  v: 1; lines: CartLine[]; totalDiscount: Discount;
  heldId: number | null; heldName: string | null;
}

const lineKey = (itemId: number | null, packageId: number | null, variantId: number | null) =>
  `${itemId ?? ""}-${packageId ?? ""}-${variantId ?? ""}`;

export function Kasir({ dataVersion, storeName, onChanged, onToast, onBack,
  onSetupQris }: {
  dataVersion: number; storeName: string;
  onChanged: () => void; onToast: (m: string) => void; onBack: () => void;
  onSetupQris: () => void;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [packages, setPackages] = useState<Package[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [held, setHeld] = useState<HeldOrder[]>([]);
  const [dps, setDps] = useState<DpOrder[]>([]);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);

  const [cart, setCart] = useState<CartLine[]>([]);
  const [totalDiscount, setTotalDiscount] = useState<Discount>(noDiscount);
  const [heldId, setHeldId] = useState<number | null>(null);
  const [heldName, setHeldName] = useState<string | null>(null);
  const [settlingDp, setSettlingDp] = useState<DpOrder | null>(null);
  const [draftPending, setDraftPending] = useState<CartPayload | null>(null);
  const draftChecked = useRef(false);

  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [filter, setFilter] = useState<"semua" | "menu" | "paket">("semua");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [barcode, setBarcode] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [variantFor, setVariantFor] = useState<Item | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [heldOpen, setHeldOpen] = useState(false);
  const [dpOpen, setDpOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [receiptId, setReceiptId] = useState<number | null>(null);
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState("");
  const [idem, setIdem] = useState(() => newIdemKey("jual"));

  const refresh = () => { setNonce((n) => n + 1); onChanged(); };

  useEffect(() => {
    let live = true;
    Promise.all([
      api.items.list(), api.packages.list(), api.customers.list(),
      api.kasir.listHeld(), api.kasir.listDps(),
      draftChecked.current ? Promise.resolve(null) : api.kasir.getDraft().catch(() => null),
    ]).then(([list, pkgs, custs, heldList, dpList, draft]) => {
      if (!live) return;
      setItems(list); setPackages(pkgs); setCustomers(custs);
      setHeld(heldList); setDps(dpList); setError("");
      if (!draftChecked.current) {
        draftChecked.current = true;
        if (draft) {
          try {
            const payload = JSON.parse(draft) as CartPayload;
            if (payload.lines?.length > 0) setDraftPending(payload);
          } catch { /* draf rusak diabaikan, keranjang mulai kosong */ }
        }
      }
    }).catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [dataVersion, nonce]);

  /* Draf autosave: setiap keranjang berubah. Ditahan selama banner draf
   * lama belum diputuskan supaya draf lama tidak tertimpa diam-diam. */
  useEffect(() => {
    if (!draftChecked.current || draftPending) return;
    const t = setTimeout(() => {
      if (cart.length > 0) {
        const payload: CartPayload = { v: 1, lines: cart, totalDiscount, heldId, heldName };
        api.kasir.saveDraft(JSON.stringify(payload)).catch(() => { /* autosave diam */ });
      } else {
        api.kasir.clearDraft().catch(() => { /* autosave diam */ });
      }
    }, 350);
    return () => clearTimeout(t);
  }, [cart, totalDiscount, heldId, heldName, draftPending]);

  const itemOf = (id: number | null) => items?.find((i) => i.id === id);
  const pkgOf = (id: number | null) => packages.find((p) => p.id === id);

  const unitPrice = (line: CartLine): { price: number; tag: string | null } => {
    if (line.packageId != null) return { price: pkgOf(line.packageId)?.price_rupiah ?? 0, tag: "Harga paket" };
    const item = itemOf(line.itemId);
    if (!item) return { price: 0, tag: null };
    if (line.variantId != null) {
      const v = item.variants.find((x) => x.id === line.variantId);
      return { price: v?.price_rupiah ?? item.sell_price_rupiah, tag: "Varian" };
    }
    if (item.wholesale_price_rupiah > 0 && line.qtyMilli >= item.wholesale_min_qty_milli) {
      return { price: item.wholesale_price_rupiah, tag: "Harga grosir" };
    }
    return { price: item.sell_price_rupiah, tag: null };
  };
  const lineGross = (line: CartLine) =>
    Math.trunc((line.qtyMilli * unitPrice(line).price) / 1000);
  const lineDiscount = (line: CartLine) => discountNominal(line.discount, lineGross(line));
  const subtotal = cart.reduce((sum, l) => sum + lineGross(l), 0);
  const lineDiscounts = cart.reduce((sum, l) => sum + lineDiscount(l), 0);
  const totalDiscountNominal = discountNominal(totalDiscount, subtotal - lineDiscounts);
  const total = subtotal - lineDiscounts - totalDiscountNominal;
  const cartQty = cart.reduce((sum, l) => sum + l.qtyMilli, 0);
  const inCartQty = (key: string) => cart.find((l) => l.key === key)?.qtyMilli ?? 0;

  const stockWarn = (line: CartLine): string | null => {
    if (line.packageId != null) {
      const pkg = pkgOf(line.packageId);
      const short = pkg?.components.find((c) =>
        Math.trunc((c.qty_milli * line.qtyMilli) / 1000) > c.stock_milli);
      return short ? `Komponen ${short.item_name} stoknya kurang` : null;
    }
    const item = itemOf(line.itemId);
    if (item && line.qtyMilli > item.stock_milli) {
      return `Stok ${fmtQty(item.stock_milli)} ${item.unit}, keranjang ${fmtQty(line.qtyMilli)} ${item.unit}`;
    }
    return null;
  };

  const addLine = (partial: Omit<CartLine, "key" | "discount">) => {
    const key = lineKey(partial.itemId, partial.packageId, partial.variantId);
    setCart((prev) => {
      const found = prev.find((l) => l.key === key);
      if (found) {
        return prev.map((l) => l.key === key
          ? { ...l, qtyMilli: l.qtyMilli + partial.qtyMilli } : l);
      }
      return [...prev, { ...partial, key, discount: noDiscount }];
    });
  };
  const addItem = (item: Item, variantId: number | null, variantName: string | null, qtyMilli = 1000) => {
    addLine({ itemId: item.id, packageId: null, variantId, variantName,
      name: item.name, unit: item.unit, qtyMilli });
    const nextQty = inCartQty(lineKey(item.id, null, variantId)) + qtyMilli;
    if (nextQty > item.stock_milli) {
      onToast(`Stok ${item.name} tinggal ${fmtQty(item.stock_milli)} ${item.unit} — periksa sebelum bayar`);
    }
  };
  const tapItem = (item: Item) => {
    if (item.variants.length > 0) setVariantFor(item);
    else addItem(item, null, null);
  };
  const addPackage = (pkg: Package) => {
    addLine({ itemId: null, packageId: pkg.id, variantId: null, variantName: null,
      name: pkg.name, unit: "paket", qtyMilli: 1000 });
  };

  const findBarcode = async (rawCode?: string) => {
    const code = (rawCode ?? barcode).trim();
    if (!code) return onToast("Ketik kode barcode dulu");
    try {
      const item = await api.items.byBarcode(code);
      if (!item) {
        // Tak dikenal: tawarkan hubungkan, jangan buat item hantu.
        setUnknownBarcode(code);
        return;
      }
      setBarcode("");
      tapItem(item);
      onToast(`${item.name} masuk keranjang`);
    } catch (e) {
      onToast(errMsg(e));
    }
  };

  const applyPayload = (payload: CartPayload) => {
    setCart(payload.lines ?? []);
    setTotalDiscount(payload.totalDiscount ?? noDiscount);
    setHeldId(payload.heldId ?? null);
    setHeldName(payload.heldName ?? null);
  };
  const clearCart = () => {
    setCart([]); setTotalDiscount(noDiscount);
    setHeldId(null); setHeldName(null); setSettlingDp(null);
  };

  const checkout = async (input: Omit<SaleInput, "lines" | "discount_rupiah" | "idempotency_key">) => {
    setPayBusy(true); setPayError("");
    const saleInput: SaleInput = {
      ...input,
      lines: cart.map((l) => ({
        item_id: l.itemId, package_id: l.packageId, variant_id: l.variantId,
        qty_milli: l.qtyMilli, discount_rupiah: lineDiscount(l),
      })),
      discount_rupiah: totalDiscountNominal,
      idempotency_key: idem,
    };
    try {
      const result = settlingDp
        ? await api.kasir.settleDp(settlingDp.id, saleInput)
        : await api.kasir.checkout(saleInput);
      if (heldId != null) await api.kasir.deleteHeld(heldId).catch(() => { /* sudah terhapus */ });
      await api.kasir.clearDraft().catch(() => { /* autosave menyusul */ });
      const wasDp = settlingDp !== null;
      clearCart();
      setPayOpen(false); setCartOpen(false);
      setIdem(newIdemKey("jual"));
      setReceiptId(result.transaction_id);
      // S9: struk masuk antrean cetak. Kegagalan antre tidak pernah
      // membatalkan/menggandakan penjualan yang sudah tercatat.
      let printNote = "";
      try {
        const prefs = await api79.prefs.get();
        if (prefs.autoPrint) {
          const job = await api79.print.enqueue(result.transaction_id, prefs.paper);
          if (prefs.device) {
            try {
              await api79.print.sendJob(job.id, prefs.device.address);
              printNote = " · struk tercetak";
            } catch (e) {
              printNote = ` · cetak gagal, struk di antrean: ${errMsg(e)}`;
            }
          } else {
            printNote = " · struk masuk antrean cetak";
          }
        }
      } catch (e) {
        printNote = ` · antrean cetak gagal: ${errMsg(e)}`;
      }
      onToast((wasDp ? "DP dilunasi jadi penjualan" : "Penjualan tercatat") + printNote);
      refresh();
    } catch (e) {
      setPayError(errMsg(e));
    } finally {
      setPayBusy(false);
    }
  };

  const menus = useMemo(() => (items ?? []).filter((i) =>
    itemKind(i.kind) === "menu"
    && (!query.trim() || i.name.toLowerCase().includes(query.trim().toLowerCase()))),
  [items, query]);
  const visiblePackages = useMemo(() => packages.filter((p) =>
    !query.trim() || p.name.toLowerCase().includes(query.trim().toLowerCase())),
  [packages, query]);
  const showMenus = filter !== "paket";
  const showPackages = filter !== "menu";
  // S12 katalog besar: render awal 60 menu/paket; pencarian dari seluruh katalog.
  const menusShown = showAll ? menus : menus.slice(0, 60);
  const packagesShown = showAll ? visiblePackages : visiblePackages.slice(0, 60);

  if (!items && !error) return <><BackRow title="Kasir" onBack={onBack} /><Loading label="Memuat Kasir…" /></>;
  if (!items) return <><BackRow title="Kasir" onBack={onBack} /><ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} /></>;

  return (
    <>
      <BackRow title="Kasir" onBack={onBack} />

      {draftPending && (
        <section className="rounded-[14px] border border-amber-500/30 bg-amber-500/10 p-3">
          <p className="text-[13.5px] leading-5 font-semibold text-amber-800 dark:text-amber-300">
            Ada draf keranjang tersimpan
          </p>
          <p className="num mt-0.5 text-[12px] leading-4 text-amber-800 dark:text-amber-300">
            {draftPending.lines.length} baris · {draftPending.lines.map((l) => `${fmtQty(l.qtyMilli)} ${l.name}`).join(", ")}
            {draftPending.heldName && <> · pesanan “{draftPending.heldName}”</>}
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button className="btn-outline h-11 rounded-[14px] text-[13px] whitespace-nowrap" onClick={async () => {
              setDraftPending(null);
              await api.kasir.clearDraft().catch(() => { /* abaikan */ });
              onToast("Draf keranjang dihapus");
            }}>Hapus Draf</button>
            <button className="btn-primary h-11 rounded-[14px] text-[13px] whitespace-nowrap" onClick={() => {
              applyPayload(draftPending);
              setDraftPending(null);
              onToast("Draf keranjang dilanjutkan");
            }}>Lanjutkan Draf</button>
          </div>
        </section>
      )}

      {settlingDp && (
        <section className="rounded-[14px] border border-emerald-600/30 bg-emerald-600/10 p-3">
          <p className="num text-[13px] leading-5 text-emerald-800 dark:text-emerald-300">
            Melunasi DP <strong>{settlingDp.order_name || settlingDp.customer_name}</strong> —
            sudah dibayar {rupiah(settlingDp.paid_rupiah)} dari {rupiah(settlingDp.total_rupiah)}.
            Isi keranjang sesuai pesanan, lalu bayar sisanya.
          </p>
          <button onClick={() => setSettlingDp(null)}
            className="btn-outline mt-2 flex h-11 w-full items-center justify-center rounded-[14px] text-[13px] whitespace-nowrap">
            Batalkan Pelunasan DP
          </button>
        </section>
      )}

      <div className="grid grid-cols-3 gap-2">
        <button onClick={() => setHeldOpen(true)}
          className="btn-outline relative flex h-11 items-center justify-center gap-1 rounded-[14px] px-1.5 text-[13px] whitespace-nowrap">
          <Icon name="pause" size={15} /> Tahan
          {held.length > 0 && (
            <span className="num absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-700 px-1 text-[11px] font-bold text-white">
              {held.length}
            </span>
          )}
        </button>
        <button onClick={() => setDpOpen(true)}
          className="btn-outline relative flex h-11 items-center justify-center gap-1 rounded-[14px] px-1.5 text-[13px] whitespace-nowrap">
          <Icon name="receipt" size={15} /> DP
          {dps.length > 0 && (
            <span className="num absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-700 px-1 text-[11px] font-bold text-white">
              {dps.length}
            </span>
          )}
        </button>
        <button onClick={() => setHistoryOpen(true)}
          className="btn-outline flex h-11 items-center justify-center gap-1 rounded-[14px] px-1.5 text-[13px] whitespace-nowrap">
          <Icon name="history" size={15} /> Riwayat
        </button>
      </div>

      <SearchBox value={query} onChange={(v) => { setQuery(v); setShowAll(false); }}
        placeholder="Cari menu / paket…" label="Cari menu atau paket" />
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Icon name="barcode" size={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-500 dark:text-zinc-400" />
          <input className="input num h-11 rounded-[14px] pl-10 text-[13px]" value={barcode} inputMode="numeric"
            placeholder="Barcode" aria-label="Kode barcode manual"
            onChange={(e) => setBarcode(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void findBarcode(); }} />
        </div>
        <button onClick={() => void findBarcode()}
          className="btn-outline h-11 shrink-0 rounded-[14px] px-2.5 text-[13px] whitespace-nowrap">Cari Kode</button>
        <button onClick={() => setScanOpen(true)}
          className="btn-primary flex h-11 shrink-0 items-center gap-1 rounded-[14px] px-2.5 text-[13px] whitespace-nowrap">
          <Icon name="camera" size={15} /> Scan
        </button>
      </div>

      <div className="flex items-center gap-2">
        <div className="flex-1">
          <Segmented label="Jenis jualan" value={filter} onChange={setFilter} options={[
            { id: "semua", label: "Semua" }, { id: "menu", label: "Menu" },
            { id: "paket", label: "Paket" },
          ]} />
        </div>
        <div className="flex shrink-0 rounded-[14px] bg-slate-200/70 p-1 dark:bg-zinc-800" role="group" aria-label="Tampilan menu">
          <button aria-label="Tampilan grid" aria-pressed={layout === "grid"}
            onClick={() => setLayout("grid")}
            className={`flex h-11 w-11 items-center justify-center rounded-lg ${layout === "grid" ? "bg-white shadow-sm dark:bg-zinc-900" : "text-slate-500 dark:text-zinc-400"}`}>
            <Icon name="grid" size={19} />
          </button>
          <button aria-label="Tampilan daftar" aria-pressed={layout === "list"}
            onClick={() => setLayout("list")}
            className={`flex h-11 w-11 items-center justify-center rounded-lg ${layout === "list" ? "bg-white shadow-sm dark:bg-zinc-900" : "text-slate-500 dark:text-zinc-400"}`}>
            <Icon name="list" size={19} />
          </button>
        </div>
      </div>

      {showMenus && menus.length === 0 && showPackages && visiblePackages.length === 0 ? (
        <EmptyState icon="cart"
          title={query.trim() ? `Tidak ada “${query.trim()}”` : "Belum ada menu / paket"}
          body="Menu siap jual dibuat di Stok → Menu, paket di Stok → Menu → Paket. Setelah ada, ketuk untuk masuk keranjang." />
      ) : (
        <>
          {showPackages && visiblePackages.length > 0 && (
            <section>
              <SectionTitle>Paket</SectionTitle>
              <div className={layout === "grid" ? "mt-2 grid grid-cols-2 gap-2" : "card mt-2 divide-y divide-slate-100 rounded-[14px] p-0 dark:divide-zinc-800"}>
                {packagesShown.map((pkg) => layout === "grid" ? (
                  <button key={pkg.id} onClick={() => addPackage(pkg)}
                    className="card relative rounded-[14px] p-3 text-left transition active:scale-[0.98]">
                    {inCartQty(lineKey(null, pkg.id, null)) > 0 && (
                      <span className="num absolute top-2 right-2 flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-emerald-700 px-1 text-[11.5px] font-bold text-white">
                        {fmtQty(inCartQty(lineKey(null, pkg.id, null)))}
                      </span>
                    )}
                    <span className={`line-clamp-2 text-[14.5px] leading-[19px] font-semibold ${inCartQty(lineKey(null, pkg.id, null)) > 0 ? "pr-6" : ""}`}>{pkg.name}</span>
                    <span className="num mt-0.5 line-clamp-2 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                      {pkg.components.map((c) => `${fmtQty(c.qty_milli)} ${c.item_name}`).join(" + ")}
                    </span>
                    <span className="num mt-1 block text-[15px] leading-5 font-bold text-emerald-700 dark:text-emerald-400">
                      {rupiah(pkg.price_rupiah)}
                    </span>
                    <span className="mt-1 block"><SoftBadge tone="emerald">Paket</SoftBadge></span>
                  </button>
                ) : (
                  <div key={pkg.id} className="flex min-h-[52px] items-center gap-2.5 px-3 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="line-clamp-2 min-w-0 text-[14.5px] leading-[19px] font-medium">{pkg.name}</span>
                        <SoftBadge tone="emerald">Paket</SoftBadge>
                      </span>
                      <span className="num mt-0.5 block truncate text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                        {pkg.components.map((c) => `${fmtQty(c.qty_milli)} ${c.item_name}`).join(" + ")}
                      </span>
                    </span>
                    <span className="num shrink-0 text-[15px] font-bold">{rupiah(pkg.price_rupiah)}</span>
                    <button onClick={() => addPackage(pkg)} aria-label={`Tambah paket ${pkg.name}`}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white shadow transition active:scale-95">
                      <Icon name="plus" size={20} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {showMenus && (
            <section>
              <SectionTitle>Menu</SectionTitle>
              {menus.length === 0 ? (
                <p className="mt-2 text-[13px] text-slate-500 dark:text-zinc-400">
                  {query.trim() ? `Tidak ada menu “${query.trim()}”.` : "Belum ada menu siap jual — buat di Stok → Menu."}
                </p>
              ) : layout === "grid" ? (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {menusShown.map((item) => {
                    const qty = cart.filter((l) => l.itemId === item.id)
                      .reduce((sum, l) => sum + l.qtyMilli, 0);
                    return (
                      <button key={item.id} onClick={() => tapItem(item)}
                        className="card relative rounded-[14px] p-3 text-left transition active:scale-[0.98]">
                        {qty > 0 && (
                          <span className="num absolute top-2 right-2 flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-emerald-700 px-1 text-[11.5px] font-bold text-white">
                            {fmtQty(qty)}
                          </span>
                        )}
                        <span className={`line-clamp-2 text-[14.5px] leading-[19px] font-semibold ${qty > 0 ? "pr-6" : ""}`}>{item.name}</span>
                        <span className="num mt-0.5 block text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                          Stok {fmtQty(item.stock_milli)} {item.unit}
                          {item.stock_milli <= 0 && <span className="font-bold text-rose-600 dark:text-rose-400"> · habis</span>}
                        </span>
                        <span className="num mt-1 block text-[15px] leading-5 font-bold text-emerald-700 dark:text-emerald-400">
                          {item.variants.length > 0 ? "mulai " : ""}{rupiah(item.sell_price_rupiah)}
                        </span>
                        {(item.variants.length > 0 || item.wholesale_price_rupiah > 0) && (
                          <span className="mt-1 flex flex-wrap gap-1">
                            {item.variants.length > 0 && <SoftBadge>{item.variants.length} varian</SoftBadge>}
                            {item.wholesale_price_rupiah > 0 && (
                              <SoftBadge tone="amber">
                                Grosir {rupiah(item.wholesale_price_rupiah)} ≥{fmtQty(item.wholesale_min_qty_milli)}
                              </SoftBadge>
                            )}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="card mt-2 divide-y divide-slate-100 rounded-[14px] p-0 dark:divide-zinc-800">
                  {menusShown.map((item) => (
                    <div key={item.id} className="flex min-h-[52px] items-center gap-2.5 px-3 py-2.5">
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="line-clamp-2 min-w-0 text-[14.5px] leading-[19px] font-medium">{item.name}</span>
                          {item.variants.length > 0 && <SoftBadge>{item.variants.length} varian</SoftBadge>}
                          {item.stock_milli <= 0 && <SoftBadge tone="rose">Habis</SoftBadge>}
                        </span>
                        <span className="num mt-0.5 block truncate text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                          Stok {fmtQty(item.stock_milli)} {item.unit}
                          {item.wholesale_price_rupiah > 0 && <> · grosir {rupiah(item.wholesale_price_rupiah)} ≥{fmtQty(item.wholesale_min_qty_milli)}</>}
                        </span>
                      </span>
                      <span className="num shrink-0 text-[15px] font-bold">
                        {item.variants.length > 0 ? "mulai " : ""}{rupiah(item.sell_price_rupiah)}
                      </span>
                      <button onClick={() => tapItem(item)} aria-label={`Tambah ${item.name}`}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white shadow transition active:scale-95">
                        <Icon name="plus" size={20} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {(menus.length > menusShown.length || visiblePackages.length > packagesShown.length) && (
        <button onClick={() => setShowAll(true)}
          className="btn-outline flex h-11 w-full items-center justify-center rounded-[14px] text-[13px]">
          Tampilkan semua ({menus.length} menu{visiblePackages.length ? `, ${visiblePackages.length} paket` : ""})
        </button>
      )}
      {cart.length > 0 && <div className="h-14" aria-hidden />}
      {cart.length > 0 && !cartOpen && !payOpen && (
        <div className="fixed inset-x-0 bottom-[68px] z-10 mx-auto max-w-md px-3">
          <button onClick={() => setCartOpen(true)}
            className="btn-primary flex h-[52px] w-full items-center gap-2.5 rounded-[14px] px-3.5 text-left shadow-lg">
            <Icon name="cart" size={20} className="shrink-0" />
            <span className="num min-w-0 flex-1 truncate text-[14px] font-bold">
              Keranjang · {fmtQty(cartQty)} item
              {heldName && <> · “{heldName}”</>}
            </span>
            <span className="num shrink-0 text-[15px] font-bold">{rupiah(total)}</span>
          </button>
        </div>
      )}

      {scanOpen && (
        <Suspense fallback={null}>
        <BarcodeScannerSheet title="Scan Barcode Kasir"
          hint="Item yang terdaftar langsung masuk keranjang. Barcode tak dikenal bisa dihubungkan ke menu yang ada."
          onClose={() => setScanOpen(false)}
          onCode={(code) => { setScanOpen(false); void findBarcode(code); }} />
        </Suspense>
      )}
      {unknownBarcode && items && (
        <ItemPicker items={items.filter((i) => itemKind(i.kind) === "menu")}
          title={`Barcode ${unknownBarcode} Belum Dikenal`}
          onToast={onToast} onClose={() => setUnknownBarcode(null)}
          onSelect={async (item) => {
            const code = unknownBarcode;
            setUnknownBarcode(null);
            try {
              await api.receipt.linkBarcode(item.id, code);
              onToast(`Barcode terhubung ke ${item.name} — masuk keranjang`);
              tapItem(item);
              onChanged();
            } catch (e) { onToast(errMsg(e)); }
          }} />
      )}

      {variantFor && (
        <VariantSheet item={variantFor} onClose={() => setVariantFor(null)}
          onAdd={(variantId, variantName, qtyMilli) => {
            addItem(variantFor, variantId, variantName, qtyMilli);
            setVariantFor(null);
          }} />
      )}

      {cartOpen && (
        <CartSheet
          cart={cart} setCart={setCart}
          unitPrice={unitPrice} lineGross={lineGross} lineDiscount={lineDiscount}
          stockWarn={stockWarn}
          subtotal={subtotal} lineDiscounts={lineDiscounts}
          totalDiscount={totalDiscount} setTotalDiscount={setTotalDiscount}
          totalDiscountNominal={totalDiscountNominal} total={total}
          heldName={heldName} settlingDp={settlingDp}
          onClose={() => setCartOpen(false)}
          onClear={() => { clearCart(); setCartOpen(false); onToast("Keranjang dikosongkan"); }}
          onHold={async (name) => {
            const payload: CartPayload = { v: 1, lines: cart, totalDiscount,
              heldId, heldName: name };
            if (heldId != null) {
              await api.kasir.updateHeld(heldId, {
                name, payloadJson: JSON.stringify(payload), totalRupiah: total });
            } else {
              await api.kasir.hold({ name, payloadJson: JSON.stringify(payload),
                totalRupiah: total, idempotencyKey: newIdemKey("tahan") });
            }
            clearCart();
            setCartOpen(false);
            onToast(`Pesanan “${name}” ditahan`);
            refresh();
          }}
          onCreateDp={() => { setCartOpen(false); setDpOpen(true); }}
          onPay={() => { setPayError(""); setCartOpen(false); setPayOpen(true); }}
          onToast={onToast}
        />
      )}

      {payOpen && (
        <PaymentSheet
          total={total} settlingDp={settlingDp} customers={customers}
          busy={payBusy} error={payError}
          onClose={() => setPayOpen(false)}
          onSetupQris={() => { setPayOpen(false); onSetupQris(); }}
          onCustomerCreated={(c) => setCustomers((prev) =>
            [...prev.filter((x) => x.id !== c.id), c].sort((a, b) => a.name.localeCompare(b.name)))}
          onSubmit={checkout}
          onToast={onToast}
        />
      )}

      {heldOpen && (
        <HeldSheet held={held} cartHasItems={cart.length > 0}
          onClose={() => setHeldOpen(false)} onToast={onToast}
          onResume={(order) => {
            try {
              const payload = JSON.parse(order.payload_json) as CartPayload;
              applyPayload({ ...payload, heldId: order.id, heldName: order.name });
              setHeldOpen(false);
              setCartOpen(true);
              onToast(`Pesanan “${order.name}” dilanjutkan`);
            } catch {
              onToast("Isi pesanan tertahan tidak terbaca");
            }
          }}
          onDelete={async (order) => {
            await api.kasir.deleteHeld(order.id);
            if (heldId === order.id) { setHeldId(null); setHeldName(null); }
            onToast(`Pesanan “${order.name}” dihapus`);
            refresh();
          }} />
      )}

      {dpOpen && (
        <DpSheet dps={dps} customers={customers}
          cartTotal={cart.length > 0 ? total : 0}
          onClose={() => setDpOpen(false)} onToast={onToast}
          onCustomerCreated={(c) => setCustomers((prev) =>
            [...prev.filter((x) => x.id !== c.id), c].sort((a, b) => a.name.localeCompare(b.name)))}
          onCreatedFromCart={async (dp) => {
            const payload: CartPayload = { v: 1, lines: cart, totalDiscount,
              heldId: null, heldName: dp.order_name || dp.customer_name };
            await api.kasir.hold({
              name: dp.order_name || dp.customer_name || "Pesanan DP",
              payloadJson: JSON.stringify(payload), totalRupiah: total,
              idempotencyKey: newIdemKey("tahan-dp"),
            }).catch(() => { /* DP tetap tercatat walau tahan gagal */ });
            clearCart();
            refresh();
          }}
          onChanged={refresh}
          onSettle={(dp) => {
            setSettlingDp(dp);
            setDpOpen(false);
            if (cart.length > 0) setCartOpen(true);
            else onToast("Isi keranjang sesuai pesanan DP, lalu bayar sisanya");
          }} />
      )}

      {historyOpen && (
        <SaleHistorySheet onClose={() => setHistoryOpen(false)}
          onChanged={refresh} onToast={onToast} />
      )}

      {receiptId !== null && (
        <ReceiptSheet txId={receiptId} storeName={storeName}
          onClose={() => setReceiptId(null)} onToast={onToast} />
      )}
    </>
  );
}

/* --------------------------- varian sheet --------------------------- */

function VariantSheet({ item, onClose, onAdd }: {
  item: Item; onClose: () => void;
  onAdd: (variantId: number | null, variantName: string | null, qtyMilli: number) => void;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const [qtyMilli, setQtyMilli] = useState(1000);
  const options = [
    { id: null as number | null, name: "Biasa", price: item.sell_price_rupiah },
    ...item.variants.map((v) => ({ id: v.id as number | null, name: v.name, price: v.price_rupiah })),
  ];
  const chosen = options.find((o) => o.id === selected) ?? options[0];
  return (
    <Sheet title={item.name} onClose={onClose}>
      <div className="space-y-3.5">
        <p className="num text-[13px] text-slate-500 dark:text-zinc-400">
          Stok {fmtQty(item.stock_milli)} {item.unit} · pilih varian
        </p>
        <div className="space-y-2">
          {options.map((o) => (
            <button key={String(o.id)} onClick={() => setSelected(o.id)}
              aria-pressed={selected === o.id}
              className={`flex min-h-[52px] w-full items-center gap-3 rounded-xl border px-3.5 text-left transition active:scale-[0.99] ${
                selected === o.id
                  ? "border-emerald-600 bg-emerald-600/10"
                  : "border-slate-200 dark:border-zinc-800"}`}>
              <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{o.name}</span>
              <span className="num shrink-0 text-[15px] font-bold">{rupiah(o.price)}</span>
              {selected === o.id && <Icon name="check" size={19} className="shrink-0 text-emerald-700 dark:text-emerald-400" />}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-[14px] font-semibold">Jumlah</span>
          <Stepper qtyMilli={qtyMilli} unit={item.unit} minMilli={1000} onChange={setQtyMilli} />
        </div>
        <button onClick={() => onAdd(chosen.id, chosen.id === null ? null : chosen.name, qtyMilli)}
          className="btn-primary num flex w-full items-center justify-center text-[15px]">
          Masuk Keranjang · {rupiah(Math.trunc((qtyMilli * chosen.price) / 1000))}
        </button>
      </div>
    </Sheet>
  );
}

/* --------------------------- keranjang --------------------------- */

function CartSheet(props: {
  cart: CartLine[]; setCart: (c: CartLine[]) => void;
  unitPrice: (l: CartLine) => { price: number; tag: string | null };
  lineGross: (l: CartLine) => number; lineDiscount: (l: CartLine) => number;
  stockWarn: (l: CartLine) => string | null;
  subtotal: number; lineDiscounts: number;
  totalDiscount: Discount; setTotalDiscount: (d: Discount) => void;
  totalDiscountNominal: number; total: number;
  heldName: string | null; settlingDp: DpOrder | null;
  onClose: () => void; onClear: () => void;
  onHold: (name: string) => Promise<void>;
  onCreateDp: () => void; onPay: () => void; onToast: (m: string) => void;
}) {
  const { cart, setCart } = props;
  const [discountFor, setDiscountFor] = useState<string | null>(null);
  const [holding, setHolding] = useState(false);
  const [holdName, setHoldName] = useState(props.heldName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const update = (key: string, patch: Partial<CartLine>) =>
    setCart(cart.map((l) => l.key === key ? { ...l, ...patch } : l));

  return (
    <Sheet title={props.heldName ? `Keranjang · “${props.heldName}”` : "Keranjang"}
      onClose={props.onClose}>
      {cart.length === 0 ? (
        <EmptyState icon="cart" title="Keranjang kosong"
          body="Ketuk menu atau paket untuk memasukkannya ke keranjang."
          cta="Lihat Menu" onCta={props.onClose} />
      ) : (
        <div className="space-y-3.5">
          {props.settlingDp && (
            <p className="num rounded-xl bg-emerald-600/10 px-3 py-2.5 text-[13px] leading-5 text-emerald-800 dark:text-emerald-300">
              Pelunasan DP {props.settlingDp.order_name || props.settlingDp.customer_name}:
              DP terbayar {rupiah(props.settlingDp.paid_rupiah)} dipotong dari total saat bayar.
            </p>
          )}
          <div className="space-y-2.5">
            {cart.map((line) => {
              const { price, tag } = props.unitPrice(line);
              const gross = props.lineGross(line);
              const disc = props.lineDiscount(line);
              const warn = props.stockWarn(line);
              return (
                <div key={line.key}
                  className="rounded-xl border border-slate-200 px-3 py-2.5 dark:border-zinc-800">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[15px] leading-5 font-medium">
                          {line.name}{line.variantName ? ` · ${line.variantName}` : ""}
                        </span>
                        {tag && <SoftBadge tone={tag === "Harga grosir" ? "amber" : "slate"}>{tag}</SoftBadge>}
                      </span>
                      <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                        {rupiah(price)}/{line.unit}
                        {disc > 0 && <> · diskon −{rupiah(disc)}</>}
                      </span>
                      {warn && (
                        <span className="num block text-[12px] font-semibold text-rose-600 dark:text-rose-400">
                          {warn}
                        </span>
                      )}
                    </span>
                    <span className="num shrink-0 text-[15px] font-bold">{rupiah(gross - disc)}</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <Stepper qtyMilli={line.qtyMilli} unit={line.unit}
                      onChange={(q) => q <= 0
                        ? setCart(cart.filter((l) => l.key !== line.key))
                        : update(line.key, { qtyMilli: q })} />
                    <div className="flex shrink-0 gap-1">
                      <button onClick={() => setDiscountFor(discountFor === line.key ? null : line.key)}
                        aria-expanded={discountFor === line.key}
                        className="flex min-h-11 items-center gap-1 rounded-xl px-2.5 text-[13px] font-semibold text-emerald-700 transition active:bg-emerald-600/10 dark:text-emerald-400">
                        <Icon name="percent" size={16} /> Diskon
                      </button>
                      <button aria-label={`Hapus ${line.name} dari keranjang`}
                        onClick={() => setCart(cart.filter((l) => l.key !== line.key))}
                        className="flex h-11 w-11 items-center justify-center rounded-full text-rose-600 transition active:bg-rose-500/10 dark:text-rose-400">
                        <Icon name="trash" size={18} />
                      </button>
                    </div>
                  </div>
                  {discountFor === line.key && (
                    <div className="mt-2 border-t border-slate-100 pt-2.5 dark:border-zinc-800">
                      <DiscountControl label={`Diskon ${line.name}`}
                        discount={line.discount} baseRupiah={gross}
                        onChange={(d) => update(line.key, { discount: d })} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <DiscountControl label="Diskon total" discount={props.totalDiscount}
            baseRupiah={props.subtotal - props.lineDiscounts}
            onChange={props.setTotalDiscount} />

          <div className="space-y-1 rounded-xl bg-slate-50 px-3.5 py-3 text-[13px] dark:bg-zinc-800/60">
            <KvRow label="Subtotal" value={rupiah(props.subtotal)} />
            {props.lineDiscounts > 0 && (
              <KvRow label="Diskon item" value={`−${rupiah(props.lineDiscounts)}`} tone="rose" />
            )}
            {props.totalDiscountNominal > 0 && (
              <KvRow label="Diskon total" value={`−${rupiah(props.totalDiscountNominal)}`} tone="rose" />
            )}
            <KvRow label="Total bayar" value={rupiah(props.total)} strong />
          </div>

          {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}

          {holding ? (
            <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-zinc-800">
              <Field label="Nama / nomor pesanan"
                hint="Pesanan ditahan bisa dilanjutkan kapan saja dari tombol Tahan">
                <input className="input" autoFocus value={holdName}
                  onChange={(e) => setHoldName(e.target.value)}
                  placeholder="Mis. Meja 3 / Bu Sari" />
              </Field>
              <div className="flex gap-2.5">
                <button onClick={() => setHolding(false)} disabled={busy}
                  className="btn-outline flex-1 text-[14px]">Kembali</button>
                <button disabled={busy || !holdName.trim()} className="btn-primary flex-[2] text-[14px]"
                  onClick={async () => {
                    setBusy(true); setError("");
                    try { await props.onHold(holdName.trim()); }
                    catch (e) { setError(errMsg(e)); setBusy(false); }
                  }}>
                  {busy ? "Menahan…" : "Tahan Pesanan"}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <button onClick={() => setHolding(true)}
                  className="btn-outline flex items-center justify-center gap-2 text-[14px]">
                  <Icon name="pause" size={18} /> Tahan Pesanan
                </button>
                <button onClick={props.onCreateDp}
                  className="btn-outline flex items-center justify-center gap-2 text-[14px]">
                  <Icon name="receipt" size={18} /> Buat DP
                </button>
              </div>
              <button onClick={props.onPay}
                className="btn-primary num flex w-full items-center justify-center gap-2 py-1 text-[16px]">
                <Icon name="banknote" size={20} /> Bayar {rupiah(props.total)}
              </button>
              <button onClick={props.onClear}
                className="flex min-h-11 w-full items-center justify-center gap-2 text-[13px] font-semibold text-rose-600 dark:text-rose-400">
                <Icon name="trash" size={16} /> Kosongkan Keranjang
              </button>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

/* --------------------------- pembayaran --------------------------- */

type PayMode = "tunai" | "qris" | "bon" | "split";
const DENOMS = [5000, 10000, 20000, 50000, 100000];

function CashChips({ due, received, setReceived }: {
  due: number; received: number; setReceived: (n: number) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <button onClick={() => setReceived(due)}
        className="btn-outline num px-3 text-[13px]">Uang Pas</button>
      {DENOMS.map((d) => (
        <button key={d} onClick={() => setReceived(received + d)}
          className="btn-outline num px-3 text-[13px]">
          +{d / 1000}rb
        </button>
      ))}
      {received > 0 && (
        <button onClick={() => setReceived(0)}
          className="flex min-h-11 items-center px-2 text-[13px] font-semibold text-rose-600 dark:text-rose-400">
          Hapus
        </button>
      )}
    </div>
  );
}

function PaymentSheet({ total, settlingDp, customers, busy, error, onClose,
  onCustomerCreated, onSubmit, onToast, onSetupQris }: {
  total: number; settlingDp: DpOrder | null; customers: Customer[];
  busy: boolean; error: string; onClose: () => void;
  onCustomerCreated: (c: Customer) => void;
  onSubmit: (input: Omit<SaleInput, "lines" | "discount_rupiah" | "idempotency_key">) => Promise<void>;
  onToast: (m: string) => void;
  onSetupQris: () => void;
}) {
  const dpPaid = settlingDp?.paid_rupiah ?? 0;
  const due = total - dpPaid;
  const [mode, setMode] = useState<PayMode>("tunai");
  const [received, setReceived] = useState(0);
  const [qrisConfirmed, setQrisConfirmed] = useState(false);
  const [splitQrisConfirmed, setSplitQrisConfirmed] = useState(false);
  const [splitTunai, setSplitTunai] = useState("");
  const [splitQris, setSplitQris] = useState("");
  const [splitReceived, setSplitReceived] = useState(0);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [pickingCustomer, setPickingCustomer] = useState(false);
  const [dueDate, setDueDate] = useState(plusDaysStr(7));
  const [override, setOverride] = useState("");
  const [localError, setLocalError] = useState("");

  const splitTunaiNum = parseMoney(splitTunai) || 0;
  const splitQrisNum = parseMoney(splitQris) || 0;
  const splitSum = splitTunaiNum + splitQrisNum;
  const bonOverLimit = customer !== null && customer.bon_limit_rupiah > 0
    && customer.outstanding_rupiah + due > customer.bon_limit_rupiah;

  // forceQrisConfirmed: kasir menekan "Pembayaran Diterima" di layar QR
  // fullscreen — itu konfirmasi settlement manualnya.
  const submit = (forceQrisConfirmed = false) => {
    setLocalError("");
    if (due < 0) {
      return setLocalError(`Total keranjang ${rupiah(total)} lebih kecil dari DP terbayar ${rupiah(dpPaid)} — sesuaikan isi keranjang`);
    }
    const payments: TxPayment[] = [];
    if (dpPaid > 0) payments.push({ method: "dp", amount_rupiah: dpPaid });
    const base: Omit<SaleInput, "lines" | "discount_rupiah" | "idempotency_key"> =
      { payments };
    if (due === 0) {
      void onSubmit(base);
      return;
    }
    if (mode === "tunai") {
      if (received < due) return setLocalError("Uang diterima kurang dari total bayar");
      payments.push({ method: "tunai", amount_rupiah: due });
      void onSubmit({ ...base, cash_received_rupiah: received });
    } else if (mode === "qris") {
      if (!qrisConfirmed && !forceQrisConfirmed) return setLocalError("Konfirmasi dulu bahwa pembayaran QRIS sudah diterima");
      payments.push({ method: "qris", amount_rupiah: due });
      void onSubmit(base);
    } else if (mode === "bon") {
      if (!customer) return setLocalError("Bon wajib atas nama pelanggan — pilih atau tambah pelanggan");
      if (bonOverLimit && !override.trim()) {
        return setLocalError("Bon melewati batas pelanggan — isi alasan override untuk melanjutkan");
      }
      payments.push({ method: "bon", amount_rupiah: due });
      void onSubmit({ ...base, customer_id: customer.id,
        bon_due_date: dueDate || null,
        bon_override_reason: bonOverLimit ? override.trim() : null });
    } else {
      if (splitTunaiNum <= 0 || splitQrisNum <= 0) {
        return setLocalError("Split harus ada porsi tunai dan QRIS, keduanya lebih dari nol");
      }
      if (splitSum !== due) {
        return setLocalError(`Jumlah split harus sama persis dengan sisa bayar ${rupiah(due)} (sekarang ${rupiah(splitSum)})`);
      }
      if (splitReceived < splitTunaiNum) {
        return setLocalError("Uang tunai diterima kurang dari porsi tunai");
      }
      if (!splitQrisConfirmed && !forceQrisConfirmed) {
        return setLocalError("Konfirmasi dulu bahwa porsi QRIS sudah diterima");
      }
      payments.push({ method: "tunai", amount_rupiah: splitTunaiNum });
      payments.push({ method: "qris", amount_rupiah: splitQrisNum });
      void onSubmit({ ...base, cash_received_rupiah: splitReceived });
    }
  };

  if (pickingCustomer) {
    return (
      <CustomerPicker customers={customers} onClose={() => setPickingCustomer(false)}
        onSelect={(c) => { setCustomer(c); setPickingCustomer(false); }}
        onCreated={(c) => {
          onCustomerCreated(c);
          setCustomer(c);
          setPickingCustomer(false);
          onToast(`Pelanggan “${c.name}” ditambahkan`);
        }} />
    );
  }

  return (
    <Sheet title="Pembayaran" onClose={onClose}>
      <div className="space-y-3.5">
        <div className="space-y-1 rounded-xl bg-slate-50 px-3.5 py-3 text-[13px] dark:bg-zinc-800/60">
          <KvRow label="Total keranjang" value={rupiah(total)} />
          {dpPaid > 0 && <KvRow label="DP sudah dibayar" value={`−${rupiah(dpPaid)}`} tone="emerald" />}
          <KvRow label="Sisa bayar" value={rupiah(Math.max(0, due))} strong />
        </div>
        {due < 0 && (
          <WarnBox>
            Total keranjang lebih kecil dari DP terbayar. Tambah item sampai
            minimal {rupiah(dpPaid)} sebelum melunasi.
          </WarnBox>
        )}
        {due > 0 && (
          <>
            <Segmented label="Metode pembayaran" value={mode} onChange={setMode} options={[
              { id: "tunai", label: "Tunai" }, { id: "qris", label: "QRIS" },
              { id: "split", label: "Campuran" }, { id: "bon", label: "Bon" },
            ]} />

            {mode === "tunai" && (
              <div className="space-y-2.5">
                <Field label="Uang diterima">
                  <MoneyInput value={received > 0 ? received.toLocaleString("id-ID") : ""}
                    onChange={(v) => setReceived(parseMoney(v) || 0)} />
                </Field>
                <CashChips due={due} received={received} setReceived={setReceived} />
                <p className={`num text-[15px] font-bold ${received >= due ? "text-emerald-700 dark:text-emerald-400" : "text-slate-500 dark:text-zinc-400"}`}>
                  {received >= due
                    ? `Kembalian ${rupiah(received - due)}`
                    : `Kurang ${rupiah(due - received)}`}
                </p>
              </div>
            )}

            {mode === "qris" && (
              <QrisPayBlock amount={due} busy={busy}
                confirmed={qrisConfirmed} onConfirmed={setQrisConfirmed}
                onReceived={() => submit(true)} onSetup={onSetupQris} />
            )}

            {mode === "split" && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Porsi tunai">
                    <MoneyInput value={splitTunai} onChange={(v) => {
                      setSplitTunai(v);
                      const t = parseMoney(v) || 0;
                      setSplitQris(due - t > 0 ? (due - t).toLocaleString("id-ID") : "");
                      setSplitReceived(t);
                    }} />
                  </Field>
                  <Field label="Porsi QRIS">
                    <MoneyInput value={splitQris} onChange={setSplitQris} />
                  </Field>
                </div>
                <p className={`num text-[13px] font-semibold ${splitSum === due ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}`}>
                  {splitSum === due
                    ? `Pas ${rupiah(due)} — tunai masuk laci, QRIS masuk saldo QRIS`
                    : `Jumlah split ${rupiah(splitSum)} dari sisa bayar ${rupiah(due)} — harus sama persis`}
                </p>
                <Field label="Uang tunai diterima">
                  <MoneyInput value={splitReceived > 0 ? splitReceived.toLocaleString("id-ID") : ""}
                    onChange={(v) => setSplitReceived(parseMoney(v) || 0)} />
                </Field>
                <CashChips due={splitTunaiNum} received={splitReceived} setReceived={setSplitReceived} />
                {splitReceived >= splitTunaiNum && splitTunaiNum > 0 && (
                  <p className="num text-[15px] font-bold text-emerald-700 dark:text-emerald-400">
                    Kembalian {rupiah(splitReceived - splitTunaiNum)}
                  </p>
                )}
                {splitSum === due && splitQrisNum > 0 ? (
                  <QrisPayBlock amount={splitQrisNum} busy={busy}
                    confirmed={splitQrisConfirmed}
                    onConfirmed={setSplitQrisConfirmed}
                    onReceived={() => submit(true)} onSetup={onSetupQris} />
                ) : (
                  <p className="text-[12.5px] leading-4 text-slate-500 dark:text-zinc-400">
                    QR dinamis porsi QRIS tampil setelah jumlah split pas
                    dengan sisa bayar.
                  </p>
                )}
              </div>
            )}

            {mode === "bon" && (
              <div className="space-y-2.5">
                <button onClick={() => setPickingCustomer(true)}
                  className="btn-outline flex w-full items-center gap-3 text-left">
                  <Icon name="users" size={20} className="shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-bold">
                      {customer ? customer.name : "Pilih / tambah pelanggan"}
                    </span>
                    <span className="num block truncate text-[12px] font-normal text-slate-500 dark:text-zinc-400">
                      {customer
                        ? `Bon berjalan ${rupiah(customer.outstanding_rupiah)}${customer.bon_limit_rupiah > 0 ? ` · batas ${rupiah(customer.bon_limit_rupiah)}` : " · tanpa batas"}`
                        : "Bon tercatat atas nama pelanggan, saldo tidak berubah sampai dibayar"}
                    </span>
                  </span>
                  <Icon name="chevronRight" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
                </button>
                <Field label="Jatuh tempo bon">
                  <input className="input num" type="date" value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)} />
                </Field>
                {bonOverLimit && customer && (
                  <>
                    <WarnBox>
                      Bon ini melewati batas {customer.name}: berjalan{" "}
                      {rupiah(customer.outstanding_rupiah)} + baru {rupiah(due)} &gt; batas{" "}
                      {rupiah(customer.bon_limit_rupiah)}. Isi alasan untuk tetap melanjutkan.
                    </WarnBox>
                    <Field label="Alasan melewati batas bon">
                      <input className="input" value={override}
                        onChange={(e) => setOverride(e.target.value)}
                        placeholder="Mis. pelanggan lama, selalu lunas" />
                    </Field>
                  </>
                )}
              </div>
            )}
          </>
        )}

        {(localError || error) && (
          <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">
            {localError || error}
          </p>
        )}
        <button onClick={() => submit()} disabled={busy || due < 0}
          className="btn-primary num flex w-full items-center justify-center gap-2 py-1 text-[16px]">
          <Icon name="check" size={20} />
          {busy ? "Memproses…" : due === 0 ? "Selesaikan Penjualan (DP Lunas)" : `Selesaikan · ${rupiah(due)}`}
        </button>
      </div>
    </Sheet>
  );
}

/* ------------------------- pesanan tertahan ------------------------- */

function HeldSheet({ held, cartHasItems, onClose, onResume, onDelete, onToast }: {
  held: HeldOrder[]; cartHasItems: boolean;
  onClose: () => void; onResume: (o: HeldOrder) => void;
  onDelete: (o: HeldOrder) => Promise<void>; onToast: (m: string) => void;
}) {
  const [confirmResume, setConfirmResume] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title="Pesanan Tertahan" onClose={onClose}>
      {held.length === 0 ? (
        <EmptyState icon="pause" title="Tidak ada pesanan tertahan"
          body="Tahan keranjang dari layar keranjang bila pembeli belum selesai memilih, lalu lanjutkan di sini." />
      ) : (
        <div className="space-y-2.5">
          {held.map((order) => (
            <div key={order.id}
              className="rounded-xl border border-slate-200 px-3.5 py-3 dark:border-zinc-800">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[15px] leading-5 font-semibold">{order.name}</p>
                  <p className="num mt-0.5 text-[12px] text-slate-500 dark:text-zinc-400">
                    {fmtDateTime(order.updated_at)}
                  </p>
                </div>
                <span className="num shrink-0 text-[15px] font-bold">{rupiah(order.total_rupiah)}</span>
              </div>
              {confirmResume === order.id ? (
                <div className="mt-2.5 space-y-2">
                  <p className="text-[13px] leading-5 text-amber-700 dark:text-amber-400">
                    Keranjang sekarang berisi — melanjutkannya mengganti isi keranjang.
                  </p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button className="btn-outline text-[13px]"
                      onClick={() => setConfirmResume(null)}>Batal</button>
                    <button className="btn-primary text-[13px]"
                      onClick={() => onResume(order)}>Ya, Lanjutkan</button>
                  </div>
                </div>
              ) : confirmDelete === order.id ? (
                <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                  <button className="btn-outline text-[13px]"
                    onClick={() => setConfirmDelete(null)}>Batal</button>
                  <button disabled={busy} className="btn-danger text-[13px]"
                    onClick={async () => {
                      setBusy(true);
                      try { await onDelete(order); setConfirmDelete(null); }
                      catch (e) { onToast(errMsg(e)); }
                      setBusy(false);
                    }}>Ya, Hapus</button>
                </div>
              ) : (
                <div className="mt-2.5 grid grid-cols-[1fr_auto] gap-2.5">
                  <button className="btn-primary text-[13px]"
                    onClick={() => cartHasItems ? setConfirmResume(order.id) : onResume(order)}>
                    Lanjutkan Pesanan
                  </button>
                  <button aria-label={`Hapus pesanan ${order.name}`}
                    onClick={() => setConfirmDelete(order.id)}
                    className="flex h-11 w-11 items-center justify-center rounded-xl border border-rose-500/40 text-rose-600 dark:text-rose-400">
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}

/* ------------------------------- DP ------------------------------- */

function DpSheet({ dps, customers, cartTotal, onClose, onToast,
  onCustomerCreated, onCreatedFromCart, onChanged, onSettle }: {
  dps: DpOrder[]; customers: Customer[]; cartTotal: number;
  onClose: () => void; onToast: (m: string) => void;
  onCustomerCreated: (c: Customer) => void;
  onCreatedFromCart: (dp: DpOrder) => Promise<void>;
  onChanged: () => void; onSettle: (dp: DpOrder) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [payFor, setPayFor] = useState<DpOrder | null>(null);
  return (
    <Sheet title="DP Pesanan" onClose={onClose}>
      {creating ? (
        <CreateDpForm customers={customers} cartTotal={cartTotal}
          onCancel={() => setCreating(false)} onToast={onToast}
          onCustomerCreated={onCustomerCreated}
          onCreated={async (dp, fromCart) => {
            setCreating(false);
            if (fromCart) await onCreatedFromCart(dp);
            else onChanged();
            onToast(`DP ${dp.customer_name ?? ""} tercatat — sisa ${rupiah(dp.remaining_rupiah)}`);
          }} />
      ) : payFor ? (
        <PayDpForm dp={payFor} onCancel={() => setPayFor(null)}
          onDone={(dp) => {
            setPayFor(null);
            onChanged();
            onToast(dp.remaining_rupiah === 0
              ? "DP lunas dibayar — selesaikan jadi penjualan untuk memotong stok"
              : `Pelunasan DP tercatat — sisa ${rupiah(dp.remaining_rupiah)}`);
          }} />
      ) : (
        <div className="space-y-3.5">
          <button onClick={() => setCreating(true)}
            className="btn-primary flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="plus" size={18} />
            {cartTotal > 0 ? `Buat DP dari Keranjang (${rupiah(cartTotal)})` : "Buat DP Baru"}
          </button>
          {dps.length === 0 ? (
            <EmptyState icon="receipt" title="Belum ada DP berjalan"
              body="DP mencatat uang muka pesanan. Sisa dibayar bertahap, lalu pesanan diselesaikan jadi penjualan agar stok terpotong." />
          ) : (
            <div className="space-y-2.5">
              {dps.map((dp) => (
                <div key={dp.id}
                  className="rounded-xl border border-slate-200 px-3.5 py-3 dark:border-zinc-800">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-[15px] leading-5 font-semibold">
                        {dp.order_name || "Pesanan DP"}
                      </p>
                      <p className="num mt-0.5 truncate text-[12px] text-slate-500 dark:text-zinc-400">
                        {dp.customer_name ?? "—"} · {fmtDateTime(dp.created_at)}
                        {dp.due_date && <> · ambil {dp.due_date}</>}
                      </p>
                    </div>
                    <span className="num shrink-0 text-right">
                      <span className="block text-[15px] font-bold">{rupiah(dp.remaining_rupiah)}</span>
                      <span className="block text-[11px] text-slate-500 dark:text-zinc-400">sisa bayar</span>
                    </span>
                  </div>
                  <div className="num mt-2 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-zinc-800" aria-hidden>
                    <div className="h-full rounded-full bg-emerald-600"
                      style={{ width: `${dp.total_rupiah > 0 ? Math.min(100, Math.round((dp.paid_rupiah / dp.total_rupiah) * 100)) : 0}%` }} />
                  </div>
                  <p className="num mt-1 text-[12px] text-slate-500 dark:text-zinc-400">
                    Dibayar {rupiah(dp.paid_rupiah)} dari {rupiah(dp.total_rupiah)}
                  </p>
                  <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                    <button onClick={() => setPayFor(dp)} disabled={dp.remaining_rupiah <= 0}
                      className="btn-outline text-[13px]">Bayar Sisa</button>
                    <button onClick={() => onSettle(dp)}
                      className="btn-primary text-[13px]">Selesaikan Jadi Penjualan</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}

function CreateDpForm({ customers, cartTotal, onCancel, onCreated,
  onCustomerCreated, onToast }: {
  customers: Customer[]; cartTotal: number;
  onCancel: () => void; onCreated: (dp: DpOrder, fromCart: boolean) => Promise<void>;
  onCustomerCreated: (c: Customer) => void; onToast: (m: string) => void;
}) {
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [picking, setPicking] = useState(false);
  const [orderName, setOrderName] = useState("");
  const [total, setTotal] = useState(cartTotal > 0 ? cartTotal.toLocaleString("id-ID") : "");
  const [dpAmount, setDpAmount] = useState("");
  const [method, setMethod] = useState<"tunai" | "qris">("tunai");
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idem] = useState(() => newIdemKey("dp"));
  const totalNum = parseMoney(total) || 0;
  const dpNum = parseMoney(dpAmount) || 0;

  const submit = async () => {
    if (!customer) return setError("DP wajib atas nama pelanggan");
    if (totalNum <= 0) return setError("Total pesanan harus lebih dari nol");
    if (dpNum <= 0 || dpNum >= totalNum) {
      return setError("DP harus lebih dari nol dan kurang dari total pesanan");
    }
    setBusy(true); setError("");
    try {
      const dp = await api.kasir.createDp({
        customer_id: customer.id, order_name: orderName.trim(),
        total_rupiah: totalNum, dp_rupiah: dpNum, method,
        due_date: dueDate || null, idempotency_key: idem,
      });
      await onCreated(dp, cartTotal > 0 && totalNum === cartTotal);
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  if (picking) {
    return (
      <CustomerPicker customers={customers} onClose={() => setPicking(false)}
        onSelect={(c) => { setCustomer(c); setPicking(false); }}
        onCreated={(c) => {
          onCustomerCreated(c); setCustomer(c); setPicking(false);
          onToast(`Pelanggan “${c.name}” ditambahkan`);
        }} />
    );
  }

  return (
    <div className="space-y-3.5">
      {cartTotal > 0 && (
        <p className="num rounded-xl bg-emerald-600/10 px-3 py-2.5 text-[13px] leading-5 text-emerald-800 dark:text-emerald-300">
          Dari keranjang {rupiah(cartTotal)} — isi keranjang otomatis ditahan
          sebagai pesanan agar bisa dilanjutkan saat pelunasan.
        </p>
      )}
      <button onClick={() => setPicking(true)}
        className="btn-outline flex w-full items-center gap-3 text-left">
        <Icon name="users" size={20} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate text-[15px] font-bold">
          {customer ? customer.name : "Pilih / tambah pelanggan"}
        </span>
        <Icon name="chevronRight" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
      </button>
      <Field label="Nama pesanan (boleh kosong)">
        <input className="input" value={orderName} onChange={(e) => setOrderName(e.target.value)}
          placeholder="Mis. Nasi box 50 untuk arisan" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Total pesanan">
          <MoneyInput value={total} onChange={setTotal} />
        </Field>
        <Field label="DP dibayar sekarang">
          <MoneyInput value={dpAmount} onChange={setDpAmount} />
        </Field>
      </div>
      {totalNum > 0 && dpNum > 0 && dpNum < totalNum && (
        <p className="num text-[13px] font-semibold text-slate-600 dark:text-zinc-300">
          Sisa bayar nanti {rupiah(totalNum - dpNum)}
        </p>
      )}
      <Field label="DP lewat">
        <Segmented label="Metode DP" value={method} onChange={setMethod} options={[
          { id: "tunai", label: "Tunai" }, { id: "qris", label: "QRIS" },
        ]} />
      </Field>
      <Field label="Tanggal ambil / jatuh tempo (boleh kosong)">
        <input className="input num" type="date" value={dueDate}
          onChange={(e) => setDueDate(e.target.value)} />
      </Field>
      {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex gap-2.5">
        <button onClick={onCancel} disabled={busy} className="btn-outline flex-1 text-[14px]">Kembali</button>
        <button onClick={submit} disabled={busy} className="btn-primary flex-[2] text-[14px]">
          {busy ? "Menyimpan…" : "Simpan DP"}
        </button>
      </div>
    </div>
  );
}

function PayDpForm({ dp, onCancel, onDone }: {
  dp: DpOrder; onCancel: () => void; onDone: (dp: DpOrder) => void;
}) {
  const [amount, setAmount] = useState(dp.remaining_rupiah.toLocaleString("id-ID"));
  const [method, setMethod] = useState<"tunai" | "qris">("tunai");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idem] = useState(() => newIdemKey("bayar-dp"));
  const amountNum = parseMoney(amount) || 0;

  const submit = async () => {
    if (amountNum <= 0) return setError("Nominal pelunasan harus lebih dari nol");
    if (amountNum > dp.remaining_rupiah) {
      return setError(`Nominal melebihi sisa DP ${rupiah(dp.remaining_rupiah)}`);
    }
    setBusy(true); setError("");
    try {
      onDone(await api.kasir.payDp(dp.id, amountNum, method, idem));
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3.5">
      <div className="space-y-1 text-[13px]">
        <KvRow label="Pesanan" value={dp.order_name || dp.customer_name || "DP"} />
        <KvRow label="Total pesanan" value={rupiah(dp.total_rupiah)} />
        <KvRow label="Sudah dibayar" value={rupiah(dp.paid_rupiah)} />
        <KvRow label="Sisa" value={rupiah(dp.remaining_rupiah)} strong />
      </div>
      <Field label="Bayar sekarang" hint="Boleh sebagian; sisanya dibayar lagi nanti">
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <Field label="Bayar lewat">
        <Segmented label="Metode pelunasan DP" value={method} onChange={setMethod} options={[
          { id: "tunai", label: "Tunai" }, { id: "qris", label: "QRIS" },
        ]} />
      </Field>
      {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex gap-2.5">
        <button onClick={onCancel} disabled={busy} className="btn-outline flex-1 text-[14px]">Kembali</button>
        <button onClick={submit} disabled={busy} className="btn-primary num flex-[2] text-[14px]">
          {busy ? "Memproses…" : `Bayar ${rupiah(amountNum)}`}
        </button>
      </div>
    </div>
  );
}

/* ------------------------- riwayat penjualan ------------------------- */

function SaleHistorySheet({ onClose, onChanged, onToast }: {
  onClose: () => void; onChanged: () => void; onToast: (m: string) => void;
}) {
  const [tab, setTab] = useState<"penjualan" | "retur">("penjualan");
  const [rows, setRows] = useState<TxSummary[] | null>(null);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    setRows(null);
    api.transactions.list(tab)
      .then((list) => { if (live) { setRows(list); setError(""); } })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [tab, nonce]);

  return (
    <Sheet title="Riwayat Penjualan" onClose={onClose}>
      <div className="space-y-3.5">
        <Segmented label="Riwayat" value={tab} onChange={setTab} options={[
          { id: "penjualan", label: "Penjualan" }, { id: "retur", label: "Retur" },
        ]} />
        {rows === null && !error && <Loading label="Memuat riwayat…" />}
        {error && rows === null && <ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} />}
        {rows !== null && rows.length === 0 && (
          <EmptyState icon="history"
            title={tab === "penjualan" ? "Belum ada penjualan" : "Belum ada retur"}
            body={tab === "penjualan"
              ? "Penjualan dari Kasir tercatat di sini. Ketuk untuk detail, retur, atau pembatalan."
              : "Retur diajukan dari detail penjualan dan tercatat di sini."} />
        )}
        {rows !== null && rows.length > 0 && (
          <div className="-mx-4 divide-y divide-slate-100 dark:divide-zinc-800">
            {rows.map((tx) => <TxRow key={tx.id} tx={tx} onOpen={setOpenId} />)}
          </div>
        )}
      </div>
      {openId !== null && (
        <TxDetailSheet id={openId} onClose={() => setOpenId(null)}
          onChanged={() => { setNonce((n) => n + 1); onChanged(); }}
          onToast={onToast} />
      )}
    </Sheet>
  );
}

/* ------------------------------ struk ------------------------------ */

function ReceiptSheet({ txId, storeName, onClose, onToast }: {
  txId: number; storeName: string;
  onClose: () => void; onToast: (m: string) => void;
}) {
  const [tx, setTx] = useState<TxDetail | null>(null);
  const [error, setError] = useState("");
  const [logo, setLogo] = useState<StoreLogo | null>(null);
  const [queued, setQueued] = useState(false);
  const [queueBusy, setQueueBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.transactions.get(txId)
      .then((t) => { if (live) setTx(t); })
      .catch((e) => { if (live) setError(errMsg(e)); });
    api79.logo.get()
      .then((lg) => { if (live) setLogo(lg); })
      .catch(() => { /* struk tetap tampil tanpa logo */ });
    return () => { live = false; };
  }, [txId]);

  const enqueuePrint = async () => {
    setQueueBusy(true);
    try {
      const prefs = await api79.prefs.get();
      const job = await api79.print.enqueue(txId, prefs.paper);
      if (prefs.device) {
        await api79.print.sendJob(job.id, prefs.device.address);
        setQueued(true);
        onToast(job.is_reprint ? "Cetak ulang terkirim ke printer" : "Struk terkirim ke printer");
      } else {
        setQueued(true);
        onToast("Struk masuk antrean — pilih printer di Pengaturan > Printer Thermal");
      }
    } catch (e) {
      onToast(`Cetak gagal, struk tetap di antrean: ${errMsg(e)}`);
    } finally {
      setQueueBusy(false);
    }
  };

  return (
    <Sheet title="Struk Penjualan" onClose={onClose}>
      {!tx && !error && <Loading label="Menyiapkan struk…" />}
      {error && !tx && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      {tx && (
        <div className="space-y-3.5">
          <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-4 dark:border-zinc-700">
            <div className="text-center">
              {logo && logo.show_on_receipt ? (
                <img alt="Logo toko"
                  src={grayPreviewDataUrl(logo.width, logo.height, logo.gray_base64, 200)}
                  className="mx-auto max-h-[72px] w-auto max-w-[200px] rounded bg-white object-contain px-2 py-1" />
              ) : (
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
                  <Icon name="store" size={22} />
                </div>
              )}
              <p className="mt-2 text-[16px] font-bold">{storeName}</p>
              <p className="num mt-1 text-[12px] text-slate-500 dark:text-zinc-400">
                {fmtDateTime(tx.created_at)} · #{tx.id}
                {tx.customer_name && <> · {tx.customer_name}</>}
              </p>
            </div>
            <div className="mt-3 space-y-2 border-t border-dashed border-slate-300 pt-3 dark:border-zinc-700">
              {tx.lines.map((l, i) => {
                const gross = Math.trunc((l.qty_milli * l.unit_price_rupiah) / 1000);
                return (
                  <div key={i} className="flex items-baseline justify-between gap-3 text-[13px]">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">
                        {l.item_name}{l.variant_name ? ` · ${l.variant_name}` : ""}
                      </span>
                      <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                        {fmtQty(l.qty_milli)} {l.unit} × {rupiah(l.unit_price_rupiah)}
                        {l.discount_rupiah > 0 && <> · diskon −{rupiah(l.discount_rupiah)}</>}
                      </span>
                    </span>
                    <span className="num shrink-0 font-semibold">{rupiah(gross - l.discount_rupiah)}</span>
                  </div>
                );
              })}
            </div>
            <div className="mt-3 space-y-1 border-t border-dashed border-slate-300 pt-3 text-[13px] dark:border-zinc-700">
              {tx.discount_rupiah > 0 && (
                <>
                  <KvRow label="Subtotal" value={rupiah(tx.subtotal_rupiah)} />
                  <KvRow label="Diskon" value={`−${rupiah(tx.discount_rupiah)}`} tone="rose" />
                </>
              )}
              <KvRow label="Total" value={rupiah(tx.total_rupiah)} strong />
              {tx.payments.map((p, i) => (
                <KvRow key={i} label={paymentLabel(p.method)} value={rupiah(p.amount_rupiah)} />
              ))}
              {tx.cash_received_rupiah > 0 && (
                <>
                  <KvRow label="Uang diterima" value={rupiah(tx.cash_received_rupiah)} />
                  <KvRow label="Kembalian" value={rupiah(tx.change_rupiah)} tone="emerald" />
                </>
              )}
            </div>
            <p className="mt-3 text-center text-[12px] text-slate-500 dark:text-zinc-400">
              Terima kasih sudah belanja
            </p>
          </div>
          <button onClick={() => void enqueuePrint()} disabled={queueBusy || queued}
            className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="printer" size={18} />
            {queued ? "Sudah Diproses Cetak"
              : queueBusy ? "Mengirim ke printer…"
                : "Cetak Struk"}
          </button>
          <button onClick={onClose}
            className="btn-primary flex w-full items-center justify-center text-[15px]">
            Selesai
          </button>
        </div>
      )}
    </Sheet>
  );
}
