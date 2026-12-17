import { useCallback, useEffect, useState } from "react";
import { errMsg } from "../lib/api";
import { fmtDate } from "../lib/format";
import { Icon, type IconName } from "../components/icons";
import { BackRow, EmptyState, ErrorBox, Loading, SectionTitle } from "../components/ui";
import {
  loadNotifications, markAllNotificationsRead, markNotificationsRead,
  type AppNotification, type NotifTarget,
} from "./gelombang2";

/** Layar notifikasi dari lonceng (S11): badge unread di header, grup
 *  hari ini/sebelumnya, tandai semua dibaca, ketuk → layar terkait. */

const KIND_ICON: Record<string, IconName> = {
  stok: "package", stok_menipis: "package", bon: "users", hutang: "truck",
  dp: "receipt", margin: "trending", backup_lama: "backup", ringkasan: "chart",
};
const TONE_CLASS: Record<AppNotification["tone"], string> = {
  rose: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
  amber: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  emerald: "bg-emerald-600/10 text-emerald-700 dark:text-emerald-400",
  slate: "bg-slate-500/10 text-slate-500 dark:text-zinc-400",
};

export function NotifikasiScreen({ dataVersion, onBack, onGo }: {
  dataVersion: number;
  onBack: () => void;
  onGo: (target: NotifTarget) => void;
}) {
  const [list, setList] = useState<AppNotification[] | null>(null);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);

  const load = useCallback(() => {
    loadNotifications()
      .then((rows) => { setList(rows); setError(""); })
      .catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(load, [load, dataVersion, nonce]);

  if (!list) {
    return error
      ? <><BackRow title="Notifikasi" onBack={onBack} /><ErrorBox message={error} onRetry={() => setNonce((n) => n + 1)} /></>
      : <><BackRow title="Notifikasi" onBack={onBack} /><Loading label="Memuat notifikasi…" /></>;
  }

  const localToday = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  const hariIni = list.filter((n) => n.date >= localToday);
  const sebelumnya = list.filter((n) => n.date < localToday);
  const unread = list.filter((n) => !n.read).length;

  const open = async (n: AppNotification) => {
    if (!n.read) {
      setList((prev) => prev?.map((x) => (x.id === n.id ? { ...x, read: true } : x)) ?? prev);
      await markNotificationsRead([n.id]).catch(() => { /* tetap navigasi */ });
    }
    onGo(n.target);
  };

  const group = (label: string, rows: AppNotification[]) => rows.length > 0 && (
    <section key={label}>
      <SectionTitle>{label}</SectionTitle>
      <div className="card mt-2 divide-y divide-slate-100 p-0 dark:divide-zinc-800">
        {rows.map((n) => (
          <button key={n.id} onClick={() => void open(n)}
            className="flex min-h-[60px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition active:bg-slate-50 dark:active:bg-zinc-800">
            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${TONE_CLASS[n.tone]}`}>
              <Icon name={KIND_ICON[n.kind] ?? "bell"} size={19} />
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block truncate text-[14px] leading-5 ${n.read ? "font-medium" : "font-bold"}`}>
                {n.title}
              </span>
              <span className="mt-0.5 block text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
                {n.body}
              </span>
              <span className="num mt-0.5 block text-[11px] text-slate-500 dark:text-zinc-400">
                {fmtDate(n.date)}
              </span>
            </span>
            {!n.read && (
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-600" aria-label="Belum dibaca" />
            )}
            <Icon name="chevronRight" size={18} className="shrink-0 text-slate-500 dark:text-zinc-400" />
          </button>
        ))}
      </div>
    </section>
  );

  return (
    <>
      <BackRow title="Notifikasi" onBack={onBack} />
      {list.length === 0 ? (
        <EmptyState icon="bell" title="Tidak ada notifikasi"
          body="Stok menipis, bon/hutang jatuh tempo, DP, dan margin tipis akan muncul di sini." />
      ) : (
        <>
          {unread > 0 && (
            <button onClick={async () => {
              await markAllNotificationsRead(list).catch(() => { /* abaikan */ });
              setList(list.map((n) => ({ ...n, read: true })));
            }} className="btn-outline flex w-full items-center justify-center gap-2 text-[14px]">
              <Icon name="check" size={18} /> Tandai Semua Dibaca ({unread})
            </button>
          )}
          {group("Hari Ini", hariIni)}
          {group("Sebelumnya", sebelumnya)}
        </>
      )}
    </>
  );
}
