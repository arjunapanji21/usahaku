import { useEffect, useState } from "react";
import {
  api, errMsg, itemKind, type Item, type Package,
} from "../lib/api";
import { fmtQty, parseMoney, parseQty, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import { ItemPicker } from "../components/searchable-select";
import {
  EmptyState, ErrorBox, Field, Loading, MoneyInput, SectionTitle,
  Sheet, SoftBadge,
} from "../components/ui";
import { SearchBox, Stepper } from "./shared";

/** Kelola paket/bundel dari Stok (menu): harga paket, komponen dari
 *  searchable select, nonaktifkan. Di Kasir paket terjual pada harga
 *  paket dan stok semua komponen terpotong. */

export function PaketSection({ dataVersion, onChanged, onToast }: {
  dataVersion: number; onChanged: () => void; onToast: (m: string) => void;
}) {
  const [packages, setPackages] = useState<Package[] | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Package | "new" | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    Promise.all([api.packages.list(true), api.items.list(true)])
      .then(([pkgs, list]) => {
        if (live) { setPackages(pkgs); setItems(list); setError(""); }
      })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [dataVersion, nonce]);

  const toggleActive = async (pkg: Package) => {
    try {
      await api.packages.setActive(pkg.id, !pkg.active);
      onToast(pkg.active ? `Paket “${pkg.name}” dinonaktifkan` : `Paket “${pkg.name}” aktif lagi`);
      setNonce((n) => n + 1);
      onChanged();
    } catch (e) {
      onToast(errMsg(e));
    }
  };

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <SectionTitle>Paket / Bundel</SectionTitle>
        <button onClick={() => setEditing("new")}
          className="btn-outline flex items-center gap-1.5 px-3 text-[13px]">
          <Icon name="plus" size={16} /> Paket
        </button>
      </div>
      {packages === null && !error && <Loading label="Memuat paket…" />}
      {error && packages === null && (
        <div className="mt-2"><ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} /></div>
      )}
      {packages !== null && packages.length === 0 && (
        <div className="mt-2">
          <EmptyState icon="package" title="Belum ada paket"
            body="Paket menjual beberapa menu sekaligus pada satu harga paket, mis. Paket Hemat berisi nasi + lauk + minum."
            cta="Buat Paket" onCta={() => setEditing("new")} />
        </div>
      )}
      {packages !== null && packages.length > 0 && (
        <div className="card mt-2 divide-y divide-slate-100 p-0 dark:divide-zinc-800">
          {packages.map((pkg) => (
            <div key={pkg.id} className="flex min-h-[56px] items-center gap-2 px-3.5 py-2.5">
              <button onClick={() => setEditing(pkg)} className="min-h-11 min-w-0 flex-1 text-left">
                <span className="flex items-center gap-2">
                  <span className="truncate text-[15px] leading-5 font-medium">{pkg.name}</span>
                  {!pkg.active && <SoftBadge>Nonaktif</SoftBadge>}
                </span>
                <span className="num mt-0.5 block truncate text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                  {pkg.components.map((c) => `${fmtQty(c.qty_milli)} ${c.unit} ${c.item_name}`).join(" + ")}
                </span>
              </button>
              <span className="num shrink-0 text-[14px] font-bold">{rupiah(pkg.price_rupiah)}</span>
              <button onClick={() => toggleActive(pkg)}
                aria-label={pkg.active ? `Nonaktifkan paket ${pkg.name}` : `Aktifkan paket ${pkg.name}`}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-500 transition active:bg-slate-100 dark:text-zinc-400 dark:active:bg-zinc-800">
                <Icon name={pkg.active ? "ban" : "check"} size={19} />
              </button>
            </div>
          ))}
        </div>
      )}
      {editing !== null && (
        <PaketFormSheet pkg={editing === "new" ? undefined : editing} items={items}
          onClose={() => setEditing(null)} onToast={onToast}
          onSaved={() => {
            setEditing(null);
            setNonce((n) => n + 1);
            onChanged();
          }} />
      )}
    </section>
  );
}

interface CompDraft { item: Item; qtyMilli: number }

function PaketFormSheet({ pkg, items, onClose, onSaved, onToast }: {
  pkg?: Package; items: Item[];
  onClose: () => void; onSaved: () => void; onToast: (m: string) => void;
}) {
  const [name, setName] = useState(pkg?.name ?? "");
  const [price, setPrice] = useState(
    pkg && pkg.price_rupiah > 0 ? pkg.price_rupiah.toLocaleString("id-ID") : "");
  const [comps, setComps] = useState<CompDraft[]>(() =>
    (pkg?.components ?? []).flatMap((c) => {
      const item = items.find((i) => i.id === c.item_id);
      return item ? [{ item, qtyMilli: c.qty_milli }] : [];
    }));
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const menuItems = items.filter((i) => itemKind(i.kind) === "menu");
  const normalTotal = comps.reduce((sum, c) =>
    sum + Math.trunc((c.qtyMilli * c.item.sell_price_rupiah) / 1000), 0);
  const priceNum = parseMoney(price) || 0;

  const save = async () => {
    if (!name.trim()) return setError("Nama paket wajib diisi");
    if (comps.length === 0) return setError("Paket harus punya minimal satu komponen menu");
    setBusy(true); setError("");
    try {
      await api.packages.save({
        id: pkg?.id ?? null, name: name.trim(), priceRupiah: priceNum,
        components: comps.map((c) => ({ item_id: c.item.id, qty_milli: c.qtyMilli })),
      });
      onToast(pkg ? `Paket “${name.trim()}” diperbarui` : `Paket “${name.trim()}” dibuat`);
      onSaved();
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  if (picking) {
    return (
      <ItemPicker items={menuItems} onClose={() => setPicking(false)} onToast={onToast}
        onSelect={(item) => {
          setPicking(false);
          if (comps.some((c) => c.item.id === item.id)) {
            setError(`“${item.name}” sudah ada di paket ini — ubah jumlahnya`);
            return;
          }
          setComps([...comps, { item, qtyMilli: 1000 }]);
        }} />
    );
  }

  return (
    <Sheet title={pkg ? "Edit Paket" : "Buat Paket"} onClose={onClose}>
      <div className="space-y-3.5">
        <Field label="Nama paket">
          <input className="input" autoFocus={!pkg} value={name}
            onChange={(e) => setName(e.target.value)} placeholder="Mis. Paket Hemat" />
        </Field>
        <Field label="Harga paket"
          hint={normalTotal > 0
            ? `Harga normal komponen ${rupiah(normalTotal)}${priceNum > 0 && priceNum < normalTotal ? ` · hemat ${rupiah(normalTotal - priceNum)}` : ""}`
            : "Harga jual satu paket di Kasir"}>
          <MoneyInput value={price} onChange={setPrice} />
        </Field>
        <div>
          <p className="mb-1 text-[13px] font-semibold">Isi paket</p>
          {comps.length === 0 ? (
            <p className="text-[13px] text-slate-500 dark:text-zinc-400">
              Belum ada komponen. Tambahkan menu yang masuk paket ini.
            </p>
          ) : (
            <div className="space-y-2">
              {comps.map((c) => (
                <div key={c.item.id}
                  className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 dark:border-zinc-800">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium">{c.item.name}</span>
                    <span className="num block text-[12px] text-slate-500 dark:text-zinc-400">
                      stok {fmtQty(c.item.stock_milli)} {c.item.unit}
                      {c.item.sell_price_rupiah > 0 && <> · {rupiah(c.item.sell_price_rupiah)}/{c.item.unit}</>}
                    </span>
                  </span>
                  <Stepper qtyMilli={c.qtyMilli} unit={c.item.unit} minMilli={1000}
                    onChange={(q) => setComps(comps.map((x) =>
                      x.item.id === c.item.id ? { ...x, qtyMilli: q } : x))} />
                  <button aria-label={`Hapus ${c.item.name} dari paket`}
                    onClick={() => setComps(comps.filter((x) => x.item.id !== c.item.id))}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-rose-600 transition active:bg-rose-500/10 dark:text-rose-400">
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <button onClick={() => setPicking(true)}
            className="btn-outline mt-2.5 flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="plus" size={18} /> Tambah Komponen Menu
          </button>
        </div>
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button onClick={save} disabled={busy}
          className="btn-primary flex w-full items-center justify-center text-[15px]">
          {busy ? "Menyimpan…" : pkg ? "Simpan Perubahan" : "Buat Paket"}
        </button>
      </div>
    </Sheet>
  );
}

/** Qty bebas (desimal) untuk resep/komponen — dipakai Produksi. */
export function QtyField({ label, unit, value, onChange, hint }: {
  label: string; unit: string; value: string;
  onChange: (v: string) => void; hint?: string;
}) {
  const invalid = value.trim() !== "" && (Number.isNaN(parseQty(value)) || parseQty(value) <= 0);
  return (
    <Field label={label} hint={hint}
      error={invalid ? "Jumlah harus lebih dari nol" : undefined}>
      <span className="relative block">
        <input className="input num pr-14" inputMode="decimal" value={value}
          onChange={(e) => onChange(e.target.value)} placeholder="0" />
        <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[13px] font-semibold text-slate-500 dark:text-zinc-400">
          {unit}
        </span>
      </span>
    </Field>
  );
}

export { SearchBox };
