import type { Screen } from "../lib/navigation";
import { Icon, type IconName } from "../components/icons";
import { BackRow, EmptyState } from "../components/ui";

/** Screens owned by later sprints (Kasir S5, Foto Struk, Produksi S4,
 *  Kas S6): honest empty states, no fake features. */

const PLACEHOLDERS: Partial<Record<Screen, { icon: IconName; title: string; body: string }>> = {
  kasir: { icon: "cart", title: "Kasir", body: "Pilih menu, atur keranjang, lalu bayar tunai, QRIS, campuran, atau bon." },
  "foto-struk": { icon: "camera", title: "Foto Struk Belanja", body: "Foto struk belanja, periksa hasil bacaannya, stok bertambah otomatis setelah disimpan." },
  produksi: { icon: "factory", title: "Produksi & HPP", body: "Input bahan yang dipakai, stok berkurang dan HPP per pcs terhitung otomatis. Gas dan listrik tetap di Kas, bukan HPP." },
};

export function PlaceholderScreen({ screen, onBack }: { screen: Screen; onBack: () => void }) {
  const p = PLACEHOLDERS[screen];
  if (!p) return null;
  return (
    <>
      <BackRow title={p.title} onBack={onBack} />
      <EmptyState notBuilt icon={p.icon} title={p.title} body={p.body} />
    </>
  );
}

export function Kas({ onToast }: { onToast: (m: string) => void }) {
  const btn = "flex h-[68px] items-center justify-center gap-2 whitespace-nowrap rounded-2xl px-3 text-[15px] font-bold text-white shadow-md transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2";
  const soon = (what: string) =>
    onToast(`${what} dibangun di sprint Kas — gas & listrik dicatat di sini nanti`);
  return (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        <button onClick={() => soon("Catat Biaya")} className={`${btn} bg-rose-600 focus-visible:outline-rose-600`}>
          <Icon name="trending" size={20} className="shrink-0 rotate-180" />Catat Biaya
        </button>
        <button onClick={() => soon("Catat Pendapatan")} className={`${btn} bg-emerald-600 focus-visible:outline-emerald-600`}>
          <Icon name="trending" size={20} className="shrink-0" />Catat Pendapatan
        </button>
      </div>
      <EmptyState notBuilt icon="wallet" title="Riwayat Kas"
        body="Biaya operasional (termasuk gas & listrik), pendapatan lain, prive, modal, tutup kas, piutang bon, dan hutang supplier akan tampil di sini." />
    </>
  );
}
