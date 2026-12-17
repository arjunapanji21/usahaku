import { useMemo, useState } from "react";
import {
  api, errMsg, isOperationalName, itemKind, KIND_LABEL,
  type Item, type ItemKind,
} from "../lib/api";
import { fmtQty, parseMoney, rupiah } from "../lib/format";
import { Icon } from "./icons";
import { Field, MoneyInput, Segmented, Sheet, SoftBadge, WarnBox } from "./ui";

/** Shared searchable item picker (DESIGN.md §5): frequently used first,
 *  stock + last price as meta, create-new from an empty result without
 *  leaving the flow. Used by Belanja Manual; Kasir/Produksi reuse it later. */
export function ItemPicker({ items, onClose, onSelect, onToast, title = "Pilih Item" }: {
  items: Item[];
  title?: string;
  onClose: () => void;
  onSelect: (item: Item) => void;
  onToast: (msg: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const active = useMemo(() => items.filter((i) => i.active), [items]);
  const q = query.trim().toLowerCase();
  const matches = q
    ? active.filter((i) => i.name.toLowerCase().includes(q))
    : active;
  const frequent = !q
    ? [...matches].filter((i) => i.usage_count > 0)
        .sort((a, b) => b.usage_count - a.usage_count).slice(0, 5)
    : [];
  const rest = [...matches]
    .filter((i) => !frequent.some((f) => f.id === i.id))
    .sort((a, b) => a.name.localeCompare(b.name, "id"));
  // S12 katalog besar: render awal dibatasi 60 baris agar sheet tetap ringan
  // di HP kelas bawah; pencarian menyaring dari seluruh katalog.
  const restShown = showAll ? rest : rest.slice(0, 60);
  const operational = isOperationalName(query);

  const row = (item: Item) => {
    const last = item.last_buy_price_rupiah || item.avg_cost_rupiah;
    return (
      <button key={item.id} onClick={() => onSelect(item)}
        className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-2 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-[15px] leading-5 font-medium">{item.name}</span>
            <SoftBadge>{KIND_LABEL[itemKind(item.kind)]}</SoftBadge>
          </span>
          <span className="num mt-0.5 block truncate text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
            Stok {fmtQty(item.stock_milli)} {item.unit}
            {last > 0 && <> · terakhir {rupiah(last)}/{item.unit}</>}
          </span>
        </span>
        <Icon name="chevronRight" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
      </button>
    );
  };
  const group = (label: string, list: Item[]) => list.length > 0 && (
    <div key={label}>
      <p className="px-3.5 pt-3 pb-1 text-[12px] font-bold tracking-wide text-slate-500 uppercase dark:text-zinc-400">{label}</p>
      <div className="divide-y divide-slate-100 dark:divide-zinc-800">{list.map(row)}</div>
    </div>
  );

  return (
    <Sheet title={title} onClose={onClose}>
      {creating ? (
        <CreateItemInline initialName={query.trim()}
          onCancel={() => setCreating(false)}
          onCreated={(item) => { onToast(`Item “${item.name}” ditambahkan`); onSelect(item); }} />
      ) : (
        <>
          <div className="relative">
            <Icon name="search" size={18}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-500 dark:text-zinc-400" />
            <input className="input pl-10" autoFocus value={query} placeholder="Cari nama item…"
              aria-label="Cari nama item" onChange={(e) => { setQuery(e.target.value); setShowAll(false); }} />
          </div>
          {operational && (
            <div className="mt-3">
              <WarnBox>
                Gas dan listrik adalah biaya operasional, bukan stok. Catat di
                menu <strong>Kas → Catat Biaya</strong>, bukan di belanja bahan.
              </WarnBox>
            </div>
          )}
          <div className="-mx-4 mt-1">
            {group("Sering dipakai", frequent)}
            {group(q ? "Hasil pencarian" : frequent.length ? "Semua item" : "Item", restShown)}
            {rest.length > restShown.length && (
              <button onClick={() => setShowAll(true)}
                className="btn-outline mx-4 mt-3 flex w-[calc(100%-2rem)] items-center justify-center text-[13px]">
                Tampilkan {rest.length - restShown.length} item lainnya
              </button>
            )}
            {matches.length === 0 && !operational && (
              <p className="px-4 pt-4 text-center text-[13px] text-slate-500 dark:text-zinc-400">
                {q ? `Tidak ada item bernama “${query.trim()}”.` : "Belum ada item. Tambahkan item pertamamu."}
              </p>
            )}
          </div>
          {!operational && (
            <button onClick={() => setCreating(true)}
              className="btn-outline mt-4 flex w-full items-center justify-center gap-2 text-[14px]">
              <Icon name="plus" size={18} />
              {q ? `Tambah item baru “${query.trim()}”` : "Tambah item baru"}
            </button>
          )}
        </>
      )}
    </Sheet>
  );
}

/** Minimal create form inside the picker; full fields live in Stok. */
function CreateItemInline({ initialName, onCancel, onCreated }: {
  initialName: string; onCancel: () => void; onCreated: (item: Item) => void;
}) {
  const [name, setName] = useState(initialName);
  const [kind, setKind] = useState<ItemKind>("bahan");
  const [unit, setUnit] = useState("kg");
  const [sellPrice, setSellPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const operational = isOperationalName(name);

  const save = async () => {
    if (!name.trim()) return setError("Nama item wajib diisi");
    if (!unit.trim()) return setError("Satuan pakai wajib diisi, mis. kg atau pcs");
    setBusy(true); setError("");
    try {
      const item = await api.items.createFull({
        name: name.trim(), kind, unit: unit.trim().toLowerCase(),
        sellPriceRupiah: parseMoney(sellPrice) || 0,
        minStockMilli: 0, openingStockMilli: 0, openingCostRupiah: 0,
      });
      onCreated(item);
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3.5">
      <Field label="Nama item">
        <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)}
          placeholder="Mis. Beras" />
      </Field>
      {operational && (
        <WarnBox>
          Gas dan listrik adalah biaya operasional, bukan stok. Catat di
          menu <strong>Kas → Catat Biaya</strong>.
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
            placeholder="kg" list="satuan-umum" />
        </Field>
        <Field label="Harga jual (boleh kosong)">
          <MoneyInput value={sellPrice} onChange={setSellPrice} />
        </Field>
      </div>
      <datalist id="satuan-umum">
        {["kg", "gram", "liter", "ml", "pcs", "porsi", "gelas", "bungkus", "butir", "ikat"].map((u) =>
          <option key={u} value={u} />)}
      </datalist>
      {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex gap-2.5 pt-1">
        <button onClick={onCancel} disabled={busy} className="btn-outline flex-1 text-[14px]">Kembali</button>
        <button onClick={save} disabled={busy || operational} className="btn-primary flex-[2] text-[14px]">
          {busy ? "Menyimpan…" : "Simpan & Pilih"}
        </button>
      </div>
    </div>
  );
}
