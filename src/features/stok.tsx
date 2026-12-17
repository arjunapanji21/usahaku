import { useEffect, useMemo, useState } from "react";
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

export function Stok({ dataVersion, onChanged, onToast, onMakePurchase, onGoRiwayat }: {
  dataVersion: number;
  onChanged: () => void;
  onToast: (m: string) => void;
  onMakePurchase: (lines: ShoppingPrefill[]) => void;
  onGoRiwayat: () => void;
}) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [shopping, setShopping] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<ItemKind>("bahan");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    Promise.all([api.items.list(true), api.items.shoppingList().catch(() => [] as Item[])])
      .then(([list, shop]) => { if (live) { setItems(list); setShopping(shop); setError(""); } })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [dataVersion, nonce]);

  const q = query.trim().toLowerCase();
  const visible = useMemo(() => (items ?? []).filter((i) =>
    i.active && itemKind(i.kind) === tab && (!q || i.name.toLowerCase().includes(q))),
  [items, tab, q]);
  const inactive = useMemo(() => (items ?? []).filter((i) =>
    !i.active && (!q || i.name.toLowerCase().includes(q))), [items, q]);
  const detailItem = detailId !== null ? items?.find((i) => i.id === detailId) : undefined;
  const shopTotal = shopping.reduce((s, i) => s + suggestedBuy(i).estimateRupiah, 0);

  if (!items && !error) return <Loading label="Memuat Stok…" />;
  if (!items) return <ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} />;

  return (
    <>
      {shopping.length > 0 && (
        <section className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-3">
          <div className="flex items-center gap-2">
            <Icon name="list" size={18} className="shrink-0 text-amber-600 dark:text-amber-400" />
            <h2 className="text-[15px] font-semibold text-amber-800 dark:text-amber-300">
              Daftar Belanja ({shopping.length} item menipis)
            </h2>
          </div>
          <ul className="mt-2 space-y-1">
            {shopping.map((i) => {
              const s = suggestedBuy(i);
              return (
                <li key={i.id} className="num flex items-baseline justify-between gap-3 text-[13px] text-amber-900 dark:text-amber-200">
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
          <p className="num mt-1.5 text-[12px] text-amber-700/90 dark:text-amber-400/90">
            Estimasi dari harga beli terakhir{shopTotal > 0 && <> · total ±{rupiah(shopTotal)}</>}. Jumlah bisa diubah di form belanja.
          </p>
          <button
            onClick={() => onMakePurchase(shopping.map((i) => {
              const s = suggestedBuy(i);
              return { item: i, qtyMilli: s.qtyMilli, totalRupiah: s.estimateRupiah };
            }))}
            className="btn-primary mt-2.5 flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="clipboard" size={18} /> Jadikan Belanja Manual
          </button>
        </section>
      )}

      <div className="flex gap-2.5">
        <div className="relative flex-1">
          <Icon name="search" size={18}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
          <input className="input pl-10" value={query} placeholder="Cari item…"
            aria-label="Cari item" onChange={(e) => setQuery(e.target.value)} />
        </div>
        <button onClick={() => setAdding(true)}
          className="btn-primary flex shrink-0 items-center gap-1.5 text-[14px]">
          <Icon name="plus" size={18} /> Item
        </button>
      </div>

      <Segmented label="Jenis item" value={tab} onChange={setTab}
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
        <div className="card divide-y divide-slate-100 p-0 dark:divide-zinc-800">
          {visible.map((i) => <ItemRow key={i.id} item={i} onOpen={() => setDetailId(i.id)} />)}
        </div>
      )}

      {inactive.length > 0 && (
        <section>
          <SectionTitle>Nonaktif ({inactive.length})</SectionTitle>
          <div className="card mt-2 divide-y divide-slate-100 p-0 opacity-70 dark:divide-zinc-800">
            {inactive.map((i) => <ItemRow key={i.id} item={i} onOpen={() => setDetailId(i.id)} />)}
          </div>
          <p className="mt-1.5 px-0.5 text-[12px] text-slate-500 dark:text-zinc-400">
            Item nonaktif tidak muncul di pilihan belanja; riwayatnya tetap terbaca.
          </p>
        </section>
      )}

      <button onClick={onGoRiwayat}
        className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
        <Icon name="history" size={18} /> Riwayat Belanja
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
    </>
  );
}

function ItemRow({ item, onOpen }: { item: Item; onOpen: () => void }) {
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
    <button onClick={onOpen}
      className="flex min-h-[56px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[15px] leading-5 font-medium">{item.name}</span>
          {item.active && item.stock_milli <= 0 && kind !== "menu" && <SoftBadge tone="rose">Habis</SoftBadge>}
          {item.active && low && item.stock_milli > 0 && <SoftBadge tone="amber">Menipis</SoftBadge>}
          {!item.active && <SoftBadge>Nonaktif</SoftBadge>}
        </span>
        <span className="num mt-0.5 block truncate text-[12px] leading-4 text-slate-500 dark:text-zinc-400">{meta}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="num block text-[15px] leading-5 font-bold">
          {fmtQty(item.stock_milli)} <span className="text-[12px] font-semibold text-slate-500 dark:text-zinc-400">{item.unit}</span>
        </span>
        {item.min_stock_milli > 0 && (
          <span className="num block text-[11px] leading-4 text-slate-400 dark:text-zinc-500">
            ambang {fmtQty(item.min_stock_milli)}
          </span>
        )}
      </span>
    </button>
  );
}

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
      let saved: Item;
      if (editing) {
        saved = await api.items.update(item.id, {
          name: name.trim(), kind, unit: unit.trim().toLowerCase(),
          sellPriceRupiah: parseMoney(sellPrice) || 0,
          minStockMilli: Math.round(min * 1000),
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

type DetailMode = "detail" | "edit" | "opname" | "unit" | "deactivate";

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
            className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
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
