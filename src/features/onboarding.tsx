import { useState } from "react";
import { api, errMsg, isNative, type Profile } from "../lib/api";
import { parseMoney } from "../lib/format";
import { Icon } from "../components/icons";
import { Field, MoneyInput, SoftBadge } from "../components/ui";

/** Splash + first-run profile. No PIN yet (S8) — stated honestly in
 *  Pengaturan Toko. Sample data is an explicit, labelled choice. */

export const BUSINESS_TYPES = [
  "Warung makan", "Kedai kopi & minuman", "Toko kelontong",
  "Jajanan & snack", "Katering", "Lainnya",
];

export function Splash() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center" role="status" aria-label="UsahaKu dimuat">
      <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-emerald-600 text-white shadow-lg shadow-emerald-600/30">
        <Icon name="store" size={34} />
      </span>
      <p className="text-[24px] leading-7 font-bold tracking-tight">UsahaKu</p>
      <p className="text-[13px] text-slate-500 dark:text-zinc-400">Catatan usaha, tetap jalan tanpa internet</p>
      <span aria-hidden className="mt-2 h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-600 dark:border-zinc-700 dark:border-t-emerald-400" />
    </div>
  );
}

export function Onboarding({ onDone, onToast }: {
  onDone: (p: Profile) => void; onToast: (m: string) => void;
}) {
  const [owner, setOwner] = useState("");
  const [store, setStore] = useState("");
  const [businessType, setBusinessType] = useState(BUSINESS_TYPES[0]);
  const [openingCash, setOpeningCash] = useState("");
  const [busy, setBusy] = useState<"form" | "contoh" | null>(null);
  const [error, setError] = useState("");

  const submit = async () => {
    if (!owner.trim()) return setError("Nama pemilik wajib diisi");
    if (!store.trim()) return setError("Nama toko wajib diisi");
    setBusy("form"); setError("");
    try {
      const p = await api.profile.set(
        owner.trim(), store.trim(), businessType, parseMoney(openingCash) || 0);
      onToast(`Profil ${p.store_name} dibuat`);
      onDone(p);
    } catch (e) {
      setError(errMsg(e));
      setBusy(null);
    }
  };

  const contoh = async () => {
    setBusy("contoh"); setError("");
    try {
      const p = await seedContoh();
      onToast("Data contoh Warung Bu Sari siap — bisa dihapus di Pengaturan");
      onDone(p);
    } catch (e) {
      setError(errMsg(e));
      setBusy(null);
    }
  };

  return (
    <div className="pt-safe pb-safe mx-auto flex h-full max-w-md flex-col overflow-y-auto px-4">
      <div className="flex flex-col items-center pt-10 pb-5 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-3xl bg-emerald-600 text-white shadow-lg shadow-emerald-600/30">
          <Icon name="store" size={30} />
        </span>
        <h1 className="mt-3 text-[20px] leading-6 font-bold tracking-tight">Buat Profil Usaha</h1>
        <p className="mt-1 max-w-[300px] text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
          Sekali isi, tersimpan di HP ini. Tanpa akun, tanpa internet.
        </p>
        {!isNative && (
          <span className="mt-2.5"><SoftBadge tone="amber">Pratinjau browser — data tersimpan di browser ini</SoftBadge></span>
        )}
      </div>

      <form className="card space-y-3.5 px-4 py-4"
        onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Field label="Nama pemilik">
          <input className="input" autoFocus value={owner} autoComplete="name"
            onChange={(e) => setOwner(e.target.value)} placeholder="Mis. Sari" />
        </Field>
        <Field label="Nama toko">
          <input className="input" value={store}
            onChange={(e) => setStore(e.target.value)} placeholder="Mis. Warung Bu Sari" />
        </Field>
        <Field label="Jenis usaha">
          <span className="relative block">
            <select className="input" value={businessType}
              onChange={(e) => setBusinessType(e.target.value)}>
              {BUSINESS_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <Icon name="chevronDown" size={18}
              className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
          </span>
        </Field>
        <Field label="Kas awal (boleh 0)" hint="Uang tunai usaha saat mulai mencatat.">
          <MoneyInput value={openingCash} onChange={setOpeningCash} />
        </Field>
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button type="submit" disabled={busy !== null}
          className="btn-primary flex w-full items-center justify-center text-[15px]">
          {busy === "form" ? "Menyimpan…" : "Mulai"}
        </button>
      </form>

      <div className="flex items-center gap-3 py-4" aria-hidden>
        <span className="h-px flex-1 bg-slate-200 dark:bg-zinc-800" />
        <span className="text-[12px] font-medium text-slate-400 dark:text-zinc-500">atau</span>
        <span className="h-px flex-1 bg-slate-200 dark:bg-zinc-800" />
      </div>

      <button onClick={contoh} disabled={busy !== null}
        className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
        <Icon name="store" size={18} className="shrink-0" />
        {busy === "contoh" ? "Menyiapkan contoh…" : "Coba data contoh Warung Bu Sari"}
      </button>
      <p className="px-2 pt-2.5 pb-8 text-center text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
        Profil dan item berlabel <strong>(contoh)</strong> untuk mencoba alur.
        Hapus kapan saja lewat Pengaturan → Pengaturan Toko → Hapus Semua Data.
      </p>
    </div>
  );
}

/** Explicit sample seed through the same api as real data (works native
 *  and preview). Store name carries "(contoh)" so it can never pass as
 *  the user's own data. */
async function seedContoh(): Promise<Profile> {
  const profile = await api.profile.set("Bu Sari", "Warung Bu Sari (contoh)", "Warung makan", 500_000);
  const mk = (a: Parameters<typeof api.items.createFull>[0]) => api.items.createFull(a);
  const beras = await mk({ name: "Beras", kind: "bahan", unit: "kg", sellPriceRupiah: 0, minStockMilli: 5_000, openingStockMilli: 10_000, openingCostRupiah: 140_000 });
  await api.items.addUnit(beras.id, "karung", 25_000);
  await mk({ name: "Minyak goreng", kind: "bahan", unit: "liter", sellPriceRupiah: 0, minStockMilli: 2_000, openingStockMilli: 5_000, openingCostRupiah: 90_000 });
  await mk({ name: "Ayam", kind: "bahan", unit: "kg", sellPriceRupiah: 0, minStockMilli: 2_000, openingStockMilli: 3_000, openingCostRupiah: 105_000 });
  await mk({ name: "Bawang merah", kind: "bahan", unit: "kg", sellPriceRupiah: 0, minStockMilli: 1_000, openingStockMilli: 500, openingCostRupiah: 20_000 });
  await mk({ name: "Kotak nasi", kind: "kemasan", unit: "pcs", sellPriceRupiah: 0, minStockMilli: 20_000, openingStockMilli: 100_000, openingCostRupiah: 80_000 });
  await mk({ name: "Plastik kantong", kind: "kemasan", unit: "pcs", sellPriceRupiah: 0, minStockMilli: 50_000, openingStockMilli: 200_000, openingCostRupiah: 30_000 });
  await mk({ name: "Nasi Ayam Geprek", kind: "menu", unit: "porsi", sellPriceRupiah: 15_000, minStockMilli: 0, openingStockMilli: 0, openingCostRupiah: 0 });
  await mk({ name: "Es Teh", kind: "menu", unit: "gelas", sellPriceRupiah: 5_000, minStockMilli: 0, openingStockMilli: 0, openingCostRupiah: 0 });
  return profile;
}
