import { Component, type ReactNode } from "react";
import { Icon } from "./icons";
import { reportRenderError } from "../lib/global-errors";

/** ErrorBoundary (S12): layar yang crash saat render menampilkan layar
 *  pemulihan jujur (coba lagi / muat ulang aplikasi), bukan layar putih.
 *  Error dicatat ke log diagnostik lokal. Data tersimpan di SQLite tidak
 *  disentuh jalur ini. `resetKey` berubah (pindah layar) -> boundary reset. */

interface Props { children: ReactNode; resetKey?: string }
interface State { failed: boolean }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error): void {
    reportRenderError(error);
  }

  componentDidUpdate(prev: Props): void {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center px-5 py-10 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400">
          <Icon name="alert" size={28} />
        </div>
        <h1 className="mt-4 text-[18px] font-bold">Layar ini mengalami gangguan</h1>
        <p className="mt-2 max-w-[320px] text-[14px] leading-6 text-slate-600 dark:text-zinc-300">
          Data usaha yang sudah tersimpan tetap aman. Catatan teknis gangguan
          ini tersimpan di Pengaturan &gt; Bantuan &amp; Diagnostik.
        </p>
        <button onClick={() => this.setState({ failed: false })}
          className="btn-primary mt-5 flex w-full max-w-[320px] items-center justify-center text-[15px]">
          Coba Tampilkan Lagi
        </button>
        <button onClick={() => window.location.reload()}
          className="btn-outline mt-2.5 flex w-full max-w-[320px] items-center justify-center text-[15px]">
          Muat Ulang Aplikasi
        </button>
      </div>
    );
  }
}
