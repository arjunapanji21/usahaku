import { lazy, Suspense, useEffect, useState } from "react";
import { api, errMsg, isNative, type Profile } from "../lib/api";
import { parseMoney, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import { BackRow, Field, MoneyInput, SectionTitle, SoftBadge } from "../components/ui";
import {
  applyTemplate, loadTemplates, LOCAL_TEMPLATES, type BusinessTemplate,
} from "./gelombang2";
/* Restore backup lazy: chunk backup tidak ikut muatan awal onboarding. */
const RestoreBackupSheet = lazy(() => import("./backup").then((m) => ({ default: m.RestoreBackupSheet })));

/** Splash + first-run profile. After the profile, App runs the S8 PIN
 *  setup (BuatPinFlow). Restore-from-backup lives here (before a profile
 *  exists) and in Pengaturan after unlock — never on the lock screen.
 *  Sample data is an explicit, labelled choice. */

/** 7 jenis usaha (S11) — label sama dengan template core. */
export const BUSINESS_TYPES = [
  "Warung Makan", "Toko Kelontong / Sembako", "Kopi & Minuman",
  "Roti & Kue Rumahan", "Kios Buah & Sayur", "Frozen Food & Camilan",
  "Jasa Sederhana",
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
  /** restored=true: profile came from a backup; App must lock (old PIN). */
  onDone: (p: Profile, restored?: boolean) => void; onToast: (m: string) => void;
}) {
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [owner, setOwner] = useState("");
  const [store, setStore] = useState("");
  const [businessType, setBusinessType] = useState(BUSINESS_TYPES[0]);
  const [openingCash, setOpeningCash] = useState("");
  const [busy, setBusy] = useState<"form" | "contoh" | null>(null);
  const [error, setError] = useState("");
  // S11: template hanya untuk profil baru — pratinjau dulu, baru apply.
  const [step, setStep] = useState<"form" | "template">("form");
  const [templates, setTemplates] = useState<BusinessTemplate[]>(LOCAL_TEMPLATES);
  const [templateId, setTemplateId] = useState(LOCAL_TEMPLATES[0].id);
  const template = templates.find((t) => t.id === templateId) ?? templates[0];
  useEffect(() => {
    loadTemplates().then((rows) => {
      if (rows.length > 0) setTemplates(rows);
    }).catch(() => { /* fallback lokal */ });
  }, []);

  const openTemplate = () => {
    if (!owner.trim()) return setError("Nama pemilik wajib diisi");
    if (!store.trim()) return setError("Nama toko wajib diisi");
    const match = templates.find((t) => t.label === businessType)
      ?? templates[0];
    setTemplateId(match.id);
    setError("");
    setStep("template");
  };

  const submit = async (withTemplate: boolean) => {
    setBusy("form"); setError("");
    try {
      const p = await api.profile.set(
        owner.trim(), store.trim(), businessType, parseMoney(openingCash) || 0);
      if (withTemplate && template.items.length > 0) {
        const r = await applyTemplate(
          template, new Set(template.items.map((i) => i.name)));
        onToast(`Profil ${p.store_name} dibuat · ${r.created} item template masuk`);
      } else {
        onToast(`Profil ${p.store_name} dibuat`);
      }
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
          Setelah profil, kamu membuat PIN 6 digit untuk mengunci aplikasi.
        </p>
        {!isNative && (
          <span className="mt-2.5"><SoftBadge tone="amber">Pratinjau browser — data tersimpan di browser ini</SoftBadge></span>
        )}
      </div>

      {step === "template" ? (
        <TemplatePreview
          templates={templates} templateId={templateId} busy={busy !== null}
          error={error}
          onPick={setTemplateId}
          onBack={() => setStep("form")}
          onApply={() => void submit(true)}
          onSkip={() => void submit(false)}
        />
      ) : (
      <>
      <form className="card space-y-3.5 px-4 py-4"
        onSubmit={(e) => { e.preventDefault(); openTemplate(); }}>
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
              className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-slate-500 dark:text-zinc-400" />
          </span>
        </Field>
        <Field label="Kas awal (boleh 0)" hint="Uang tunai usaha saat mulai mencatat.">
          <MoneyInput value={openingCash} onChange={setOpeningCash} />
        </Field>
        {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
        <button type="submit" disabled={busy !== null}
          className="btn-primary flex w-full items-center justify-center text-[15px]">
          Lanjut: Pilih Template Usaha
        </button>
        <p className="text-center text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
          Template mengisi menu/bahan awal supaya langsung bisa dipakai —
          bisa diubah/dihapus kapan saja, dan bisa dilewati.
        </p>
      </form>

      <div className="flex items-center gap-3 py-4" aria-hidden>
        <span className="h-px flex-1 bg-slate-200 dark:bg-zinc-800" />
        <span className="text-[12px] font-medium text-slate-500 dark:text-zinc-400">atau</span>
        <span className="h-px flex-1 bg-slate-200 dark:bg-zinc-800" />
      </div>

      <button onClick={contoh} disabled={busy !== null}
        className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
        <Icon name="store" size={18} className="shrink-0" />
        {busy === "contoh" ? "Menyiapkan contoh…" : "Coba data contoh Warung Bu Sari"}
      </button>
      <p className="px-2 pt-2.5 text-center text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
        Profil dan item berlabel <strong>(contoh)</strong> untuk mencoba alur.
        Hapus kapan saja lewat Pengaturan → Pengaturan Toko → Hapus Semua Data.
      </p>

      <button onClick={() => setRestoreOpen(true)} disabled={busy !== null}
        className="btn-outline mt-4 flex w-full items-center justify-center gap-2 text-[14px]">
        <Icon name="backup" size={18} className="shrink-0" />
        Pulihkan dari Backup
      </button>
      <p className="px-2 pt-2.5 pb-8 text-center text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
        Pindah dari HP lama? Pulihkan file backup <span className="font-mono">.usahaku</span> di
        sini sebelum membuat profil baru.
      </p>

      </>
      )}
      {restoreOpen && (
        <Suspense fallback={null}><RestoreBackupSheet mode="onboarding" onClose={() => setRestoreOpen(false)}
          onRestored={() => {
            setRestoreOpen(false);
            api.profile.get()
              .then((p) => { onToast(`Data ${p.store_name} dipulihkan`); onDone(p, true); })
              .catch((e) => setError(errMsg(e)));
          }} /></Suspense>
      )}
    </div>
  );
}

/** Pratinjau template 7 jenis usaha sebelum apply (profil baru saja):
 *  contoh menu/bahan/kemasan + harga contoh, bisa dicentang keluar. */
function TemplatePreview({ templates, templateId, busy, error, onPick, onBack, onApply, onSkip }: {
  templates: BusinessTemplate[]; templateId: string; busy: boolean; error: string;
  onPick: (id: string) => void;
  onBack: () => void; onApply: () => void; onSkip: () => void;
}) {
  const template = templates.find((t) => t.id === templateId) ?? templates[0];
  const groups = (["menu", "bahan", "kemasan"] as const).map((kind) => ({
    kind, label: kind === "menu" ? "Contoh menu" : kind === "bahan" ? "Contoh bahan" : "Contoh kemasan",
    items: template.items.filter((i) => i.kind === kind),
  })).filter((g) => g.items.length > 0);
  return (
    <div className="space-y-3 pb-8">
      <BackRow title="Template Jenis Usaha" onBack={onBack} />
      <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Jenis usaha">
        {templates.map((t) => (
          <button key={t.id} role="radio" aria-checked={t.id === templateId}
            onClick={() => onPick(t.id)}
            className={`min-h-[56px] rounded-2xl border px-3 py-2 text-left transition active:scale-[0.98] ${
              t.id === templateId
                ? "border-emerald-600 bg-emerald-600/10"
                : "border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"}`}>
            <span className="block text-[14px] leading-5 font-bold">{t.label}</span>
            <span className="block text-[11px] leading-4 text-slate-500 dark:text-zinc-400">{t.hint}</span>
          </button>
        ))}
      </div>
      {template.items.length === 0 ? (
        <section className="card px-4 py-4 text-center">
          <p className="text-[14px] font-semibold">Mulai dari kosong</p>
          <p className="mt-1 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
            Tidak ada item awal. Tambah item sendiri dari Stok, atau import
            CSV data awal dari Stok setelah masuk.
          </p>
        </section>
      ) : (
        groups.map((g) => (
          <section key={g.kind}>
            <SectionTitle>{g.label}</SectionTitle>
            <div className="card mt-2 divide-y divide-slate-100 p-0 dark:divide-zinc-800">
              {g.items.map((item) => {
                return (
                  <div key={item.name}
                    className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-2 text-left">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-emerald-600 bg-emerald-600 text-white">
                      <Icon name="check" size={16} strokeWidth={2.6} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium">
                        {item.name}
                      </span>
                      <span className="num block truncate text-[12px] text-slate-500 dark:text-zinc-400">
                        per {item.unit}
                        {item.sellPriceRupiah > 0 && <> · harga contoh {rupiah(item.sellPriceRupiah)}</>}
                        {item.minStockMilli > 0 && <> · ambang menipis {item.minStockMilli / 1000} {item.unit}</>}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        ))
      )}
      <p className="px-0.5 text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
        Harga adalah contoh awal — ubah sesuai harga tokomu di Stok. Stok
        awal kosong; isi lewat Belanja/Foto Struk/Import CSV. Item template
        bisa diubah/dihapus kapan saja dan tidak mengunci apa pun.
      </p>
      {error && <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <button onClick={onApply} disabled={busy}
        className="btn-primary flex w-full items-center justify-center text-[15px]">
        {busy ? "Menyiapkan…" : template.items.length === 0
          ? "Mulai Kosong"
          : `Pakai Template Ini (${template.items.length} item)`}
      </button>
      {template.items.length > 0 && (
        <button onClick={onSkip} disabled={busy}
          className="btn-outline flex w-full items-center justify-center text-[14px]">
          Lewati — Mulai Kosong
        </button>
      )}
    </div>
  );
}

/** Explicit sample seed through the same api as real data (works native
 *  and preview). Store name carries "(contoh)" so it can never pass as
 *  the user's own data. */
async function seedContoh(): Promise<Profile> {
  const profile = await api.profile.set("Bu Sari", "Warung Bu Sari (contoh)", "Warung Makan", 500_000);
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
