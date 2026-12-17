import { Icon, type IconName } from "./icons";
import type { Screen, Tab } from "../lib/navigation";

/** App shell: header, bottom nav, plus sheet. Safe-area handled in index.css
 *  (.pt-safe/.pb-safe): Tauri Android WebView is edge-to-edge and may report
 *  env(safe-area-inset-*) as 0, so native gets a status-bar-sized floor. */

export function Header({ subtitle, onBell, unreadCount = 0 }: {
  subtitle: string; onBell: () => void; unreadCount?: number;
}) {
  return (
    <header className="pt-safe shrink-0 border-b border-slate-200 bg-white/95 dark:border-zinc-800 dark:bg-zinc-950/95">
      <div className="flex h-12 items-center justify-between gap-2.5 px-3">
        <div className="min-w-0">
          <p className="truncate text-[16px] leading-[19px] font-bold tracking-tight">UsahaKu</p>
          <p className="truncate text-[11.5px] leading-[14px] text-slate-500 dark:text-zinc-400">{subtitle}</p>
        </div>
        <button onClick={onBell}
          aria-label={unreadCount > 0 ? `Notifikasi, ${unreadCount} belum dibaca` : "Notifikasi"}
          className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-600 transition active:bg-slate-100 focus-visible:outline-2 focus-visible:outline-emerald-600 dark:text-zinc-300 dark:active:bg-zinc-800">
          <Icon name="bell" size={20} />
          {unreadCount > 0 && (
            <span className="num absolute top-0.5 right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white ring-2 ring-white dark:ring-zinc-950" aria-hidden>
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
}

const NAV: { id: Tab; label: string; icon: IconName }[] = [
  { id: "beranda", label: "Beranda", icon: "home" },
  { id: "stok", label: "Stok", icon: "package" },
  { id: "kas", label: "Kas", icon: "wallet" },
  { id: "pengaturan", label: "Pengaturan", icon: "settings" },
];

export function BottomNav({ tab, onGo, onPlus }: {
  tab: Tab; onGo: (t: Tab) => void; onPlus: () => void;
}) {
  const item = (n: (typeof NAV)[number]) => (
    <button key={n.id} onClick={() => onGo(n.id)} aria-current={tab === n.id ? "page" : undefined}
      className={`flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 ${
        tab === n.id ? "text-emerald-700 dark:text-emerald-400" : "text-slate-500 dark:text-zinc-400"}`}>
      <Icon name={n.icon} size={20} strokeWidth={tab === n.id ? 2.4 : 2} />
      <span className="w-full truncate text-center text-[11px] leading-3.5 font-semibold">{n.label}</span>
    </button>
  );
  return (
    <nav aria-label="Navigasi utama"
      className="pb-safe fixed inset-x-0 bottom-0 z-10 mx-auto grid max-w-md grid-cols-5 border-t border-slate-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
      {item(NAV[0])}{item(NAV[1])}
      <div className="flex items-start justify-center">
        <button onClick={onPlus} aria-label="Tambah transaksi"
          className="-mt-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600 text-white shadow-md shadow-emerald-600/20 transition active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600">
          <Icon name="plus" size={24} strokeWidth={2.5} />
        </button>
      </div>
      {item(NAV[2])}{item(NAV[3])}
    </nav>
  );
}

export const PLUS_ACTIONS: { id: Screen; label: string; hint: string; icon: IconName }[] = [
  { id: "kasir", label: "Kasir", hint: "Jual menu, bayar tunai/QRIS/bon", icon: "cart" },
  { id: "foto-struk", label: "Foto Struk Belanja", hint: "Foto struk, cek bacaan, stok bertambah", icon: "camera" },
  { id: "belanja-manual", label: "Belanja Manual", hint: "Catat belanja tanpa struk", icon: "clipboard" },
  { id: "produksi", label: "Produksi", hint: "Bahan terpakai, HPP otomatis", icon: "factory" },
];

export function PlusSheet({ onGo, onClose }: { onGo: (s: Screen) => void; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-20 bg-black/40" onClick={onClose}>
      <div role="dialog" aria-label="Aksi cepat" onClick={(e) => e.stopPropagation()}
        className="pb-safe absolute inset-x-0 bottom-0 mx-auto max-w-md rounded-t-3xl bg-white px-3.5 pt-2.5 dark:bg-zinc-900">
        <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-slate-300 dark:bg-zinc-700" aria-hidden />
        <p className="mb-2 text-[15px] font-bold">Mau catat apa?</p>
        <div className="space-y-2 pb-2">
          {PLUS_ACTIONS.map((a) => (
            <button key={a.id} onClick={() => onGo(a.id)}
              className={a.id === "kasir"
                ? "btn-primary flex w-full items-center gap-2.5 py-1.5 text-left"
                : "btn-outline flex w-full items-center gap-2.5 py-1.5 text-left"}>
              <Icon name={a.icon} size={20} className="shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] leading-[18px] font-bold">{a.label}</span>
                <span className="block truncate text-[11.5px] leading-[14px] font-normal">{a.hint}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
