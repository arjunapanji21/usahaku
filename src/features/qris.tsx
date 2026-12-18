import { useCallback, useEffect, useRef, useState } from "react";
import { errMsg, isNative } from "../lib/api";
import { api79, type QrisDynamic, type QrisInfo, type QrisSettings } from "../lib/api-s79";
import { acquireWakeLock, decodeQrImage, maskMerchant, qrDataUrl } from "../lib/qris";
import { parseMoney, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import {
  BackRow, EmptyState, ErrorBox, Field, Loading, MoneyInput, SectionTitle,
  Sheet, SoftBadge, Toggle, WarnBox,
} from "../components/ui";

/** S9 Pembayaran QRIS. Upload the static merchant QR once -> decode
 *  on-device (jsQR) -> backend validates EMVCo/CRC -> at the till the
 *  dynamic QR carries the exact amount (split: QRIS portion only).
 *  Settlement is confirmed manually by the cashier; nothing here claims
 *  automatic detection. */

export function useQrisSettings() {
  const [settings, setSettings] = useState<QrisSettings | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(() => {
    api79.qris.settings()
      .then((s) => { setSettings(s); setError(""); })
      .catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(reload, [reload]);
  return { settings, error, reload };
}

export function QrisSettingsScreen({ onBack, onToast }: {
  onBack: () => void; onToast: (m: string) => void;
}) {
  const { settings, error, reload } = useQrisSettings();
  const [pending, setPending] = useState<QrisInfo | null>(null);
  const [busy, setBusy] = useState("");
  const [localError, setLocalError] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [testAmount, setTestAmount] = useState("25.000");
  const [testOpen, setTestOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const validatePayload = async (payload: string) => {
    setBusy("validasi"); setLocalError("");
    try {
      const info = await api79.qris.parse(payload);
      setPending(info);
    } catch (e) {
      setLocalError(errMsg(e));
    } finally {
      setBusy("");
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy("decode"); setLocalError("");
    try {
      const payload = await decodeQrImage(file);
      await validatePayload(payload);
    } catch (e) {
      setLocalError(errMsg(e));
      setBusy("");
    }
  };

  const save = async () => {
    if (!pending) return;
    setBusy("simpan"); setLocalError("");
    try {
      await api79.qris.saveStatic(pending.payload);
      setPending(null);
      reload();
      onToast("QRIS statis tersimpan — QR dinamis siap di kasir");
    } catch (e) {
      setLocalError(errMsg(e));
    } finally {
      setBusy("");
    }
  };

  const connected = Boolean(settings?.payload);
  const testNominal = parseMoney(testAmount) || 0;

  return (
    <>
      <BackRow title="Pembayaran QRIS" onBack={onBack} />
      <input ref={fileRef} type="file" accept="image/*" className="hidden"
        aria-label="Upload foto QRIS statis"
        onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />

      {!settings && !error && <Loading label="Memuat pengaturan QRIS…" />}
      {error && !settings && <ErrorBox message={error} onRetry={reload} />}

      {settings && !connected && !pending && (
        <EmptyState icon="qr" title="QRIS belum terhubung"
          body="Upload foto atau screenshot QRIS statis dari bank/e-wallet merchant Anda sekali saja. Setelah itu kasir bisa menampilkan QR dinamis dengan nominal pas, termasuk porsi QRIS pada pembayaran campuran."
          cta={busy === "decode" ? "Membaca gambar…" : "Upload Foto QRIS Statis"}
          onCta={() => fileRef.current?.click()} />
      )}

      {settings && connected && (
        <section className="card px-4 py-4">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
              <Icon name="qr" size={24} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[16px] font-bold">
                {maskMerchant(settings.merchant_name)}
              </p>
              <p className="truncate text-[12.5px] text-slate-500 dark:text-zinc-400">
                {settings.merchant_city ? `${settings.merchant_city} · ` : ""}
                Nama merchant tampil utuh di layar QR pembeli
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <SoftBadge tone="emerald">terhubung</SoftBadge>
                <SoftBadge tone={settings.enabled ? "emerald" : "amber"}>
                  {settings.enabled ? "QR dinamis aktif" : "QR dinamis mati"}
                </SoftBadge>
                {!isNative && <SoftBadge tone="amber">contoh pratinjau</SoftBadge>}
              </div>
            </div>
          </div>
          <div className="mt-3 border-t border-slate-100 pt-2 dark:border-zinc-800">
            <Toggle checked={settings.enabled}
              label="QRIS dinamis di kasir"
              hint="Nominal terkunci sesuai tagihan; matikan untuk kembali ke konfirmasi manual saja"
              onChange={(v) => {
                setBusy("toggle");
                api79.qris.setEnabled(v)
                  .then(() => { reload(); onToast(v ? "QRIS dinamis diaktifkan" : "QRIS dinamis dimatikan"); })
                  .catch((e) => onToast(errMsg(e)))
                  .finally(() => setBusy(""));
              }} />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <button onClick={() => fileRef.current?.click()} disabled={busy !== ""}
              className="btn-outline flex items-center justify-center gap-2 text-[14px]">
              <Icon name="camera" size={18} /> Ganti QRIS
            </button>
            <button onClick={() => setDeleteOpen(true)} disabled={busy !== ""}
              className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-rose-500/40 px-4 text-[14px] font-semibold text-rose-600 transition active:scale-[0.98] dark:text-rose-400">
              <Icon name="trash" size={18} /> Hapus
            </button>
          </div>
        </section>
      )}

      {pending && (
        <section className="card space-y-3 px-4 py-4" aria-label="Hasil validasi QRIS">
          <div className="flex items-start justify-between gap-2">
            <SectionTitle>QRIS Terbaca & Valid</SectionTitle>
            <SoftBadge tone="emerald">EMVCo + CRC cocok</SoftBadge>
          </div>
          <div className="rounded-xl bg-slate-50 px-3.5 py-3 text-[13.5px] dark:bg-zinc-800/60">
            <p className="font-bold">{pending.merchant_name ?? "Merchant QRIS"}</p>
            <p className="num mt-0.5 text-slate-500 dark:text-zinc-400">
              {pending.merchant_city ?? "—"} · {pending.country ?? "ID"} · IDR
              {" · "}{pending.is_dynamic
                ? `dinamis${pending.amount_rupiah ? ` ${rupiah(pending.amount_rupiah)}` : ""}`
                : "statis"}
            </p>
          </div>
          {pending.is_dynamic && (
            <WarnBox>
              QR ini sudah dinamis{pending.amount_rupiah
                ? ` dengan nominal ${rupiah(pending.amount_rupiah)}` : ""}.
              Sebaiknya pakai QRIS statis merchant; nominalnya akan diganti
              otomatis setiap pembayaran.
            </WarnBox>
          )}
          <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
            Pastikan nama merchant di atas adalah usaha Anda. Identitas
            merchant tidak berubah saat QR dinamis dibuat — hanya nominal
            yang dikunci.
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            <button onClick={() => setPending(null)} disabled={busy !== ""}
              className="btn-outline text-[14px]">Batal</button>
            <button onClick={() => void save()} disabled={busy !== ""}
              className="btn-primary flex items-center justify-center gap-2 text-[14px]">
              <Icon name="check" size={18} />
              {busy === "simpan" ? "Menyimpan…" : "Simpan QRIS Ini"}
            </button>
          </div>
        </section>
      )}

      {localError && (
        <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-3 text-[13.5px] leading-5 font-medium text-rose-700 dark:text-rose-300">
          {localError}
        </p>
      )}

      <section className="card px-3.5 py-3.5">
        <SectionTitle>Cara Kerja & Konfirmasi</SectionTitle>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[13px] leading-5 text-slate-600 dark:text-zinc-300">
          <li>Di kasir, pembeli memindai QR dinamis — nominal sudah terkunci persis, tidak perlu ketik manual.</li>
          <li>Pembayaran campuran: QR hanya berisi porsi QRIS, tunai tetap masuk laci.</li>
          <li>Uang masuk <strong>tidak terdeteksi otomatis</strong>. Kasir memeriksa notifikasi merchant, lalu menekan “Pembayaran Diterima”.</li>
          <li>QR yang bukan QRIS atau rusak ditolak di sini saat pengaturan, bukan saat pelanggan menunggu.</li>
        </ul>
        <button onClick={() => setPasteOpen((v) => !v)}
          className="mt-3 flex min-h-11 items-center gap-1.5 text-[13.5px] font-semibold text-emerald-700 dark:text-emerald-400"
          aria-expanded={pasteOpen}>
          Foto tidak terbaca? Tempel payload QRIS
          <Icon name="chevronDown" size={17} className={pasteOpen ? "rotate-180 transition" : "transition"} />
        </button>
        {pasteOpen && (
          <div className="space-y-2.5">
            <Field label="Payload QRIS statis"
              hint="Teks panjang yang diawali 000201… dari aplikasi merchant Anda">
              <textarea className="input min-h-[84px] py-2.5 font-mono text-[12px]"
                value={pasteText} onChange={(e) => setPasteText(e.target.value)}
                placeholder="0002010102112666…" autoCapitalize="off" autoCorrect="off" />
            </Field>
            <button disabled={!pasteText.trim() || busy !== ""}
              onClick={() => void validatePayload(pasteText.trim())}
              className="btn-outline flex w-full items-center justify-center text-[14px]">
              {busy === "validasi" ? "Memvalidasi…" : "Validasi Payload"}
            </button>
          </div>
        )}
      </section>

      {settings && connected && settings.enabled && (
        <section className="card space-y-3 px-3.5 py-3.5">
          <SectionTitle>Pratinjau QR Dinamis</SectionTitle>
          <Field label="Nominal contoh">
            <MoneyInput value={testAmount} onChange={setTestAmount} />
          </Field>
          <button disabled={testNominal <= 0} onClick={() => setTestOpen(true)}
            className="btn-primary flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="qr" size={19} /> Tampilkan QR Layar Penuh
          </button>
          <p className="text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
            Layar yang sama seperti yang dilihat pembeli di kasir. Jangan
            dibayar sungguhan saat pratinjau kecuali Anda memang menguji
            merchant sendiri.
          </p>
        </section>
      )}

      {deleteOpen && (
        <Sheet title="Hapus QRIS Statis?" onClose={() => setDeleteOpen(false)}>
          <div className="space-y-3.5">
            <p className="text-[13.5px] leading-5 text-slate-600 dark:text-zinc-300">
              QR dinamis di kasir berhenti sampai QRIS statis diupload lagi.
              Riwayat transaksi lama tidak berubah.
            </p>
            <div className="flex gap-2.5">
              <button onClick={() => setDeleteOpen(false)} className="btn-outline flex-1 text-[14px]">
                Batal
              </button>
              <button disabled={busy !== ""}
                onClick={() => {
                  setBusy("hapus");
                  api79.qris.clear()
                    .then(() => { setDeleteOpen(false); reload(); onToast("QRIS statis dihapus"); })
                    .catch((e) => onToast(errMsg(e)))
                    .finally(() => setBusy(""));
                }}
                className="btn-danger flex-[2] text-[14px]">
                {busy === "hapus" ? "Menghapus…" : "Ya, Hapus QRIS"}
              </button>
            </div>
          </div>
        </Sheet>
      )}

      {testOpen && (
        <QrisFullscreen amount={testNominal} testMode busy={false}
          onReceived={() => { setTestOpen(false); onToast("Pratinjau QR ditutup"); }}
          onCancel={() => setTestOpen(false)} />
      )}
    </>
  );
}

/* ---------------- kasir payment block ---------------- */

/** QRIS area inside the kasir payment sheet: dynamic QR preview (tap =
 *  fullscreen), honest not-connected CTA, and the manual-confirmation
 *  fallback. `onReceived` fires from the fullscreen confirm button. */
export function QrisPayBlock({ amount, confirmed, onConfirmed, onReceived,
  onSetup, busy }: {
  amount: number;
  confirmed: boolean;
  onConfirmed: (v: boolean) => void;
  onReceived: () => void;
  onSetup: () => void;
  busy: boolean;
}) {
  const { settings, error } = useQrisSettings();
  const [fullOpen, setFullOpen] = useState(false);
  const connected = Boolean(settings?.payload) && Boolean(settings?.enabled);

  if (!settings && !error) return <Loading label="Memeriksa QRIS…" />;

  return (
    <div className="space-y-2.5">
      {connected ? (
        <>
          <button onClick={() => setFullOpen(true)} disabled={amount <= 0 || busy}
            className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-center transition active:scale-[0.99] disabled:opacity-50 dark:border-zinc-700"
            aria-label={`Tampilkan QRIS ${rupiah(amount)} layar penuh untuk pembeli`}>
            <QrPreview amount={amount} />
            <span className="num mt-2 block text-[20px] leading-6 font-bold text-zinc-900">
              {rupiah(amount)}
            </span>
            <span className="mt-0.5 block text-[12.5px] font-medium text-slate-500">
              {maskMerchant(settings?.merchant_name ?? null)} · ketuk untuk layar penuh
            </span>
          </button>
          <p className="text-[12.5px] leading-4 text-slate-500 dark:text-zinc-400">
            Nominal terkunci di QR. Setelah uang masuk, tekan “Pembayaran
            Diterima” di layar QR — atau konfirmasi manual di bawah.
          </p>
        </>
      ) : (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-3.5 text-center">
          <Icon name="qr" size={36} className="mx-auto text-amber-600 dark:text-amber-400" />
          <p className="num mt-2 text-[20px] leading-6 font-bold">{rupiah(amount)}</p>
          <p className="mx-auto mt-1 max-w-[300px] text-[12.5px] leading-4 text-amber-800 dark:text-amber-300">
            {settings?.payload
              ? "QRIS dinamis sedang dimatikan. Pembeli bisa bayar ke QRIS cetak Anda, lalu konfirmasi manual."
              : "QRIS dinamis belum diatur. Pembeli bisa bayar ke QRIS cetak Anda, lalu konfirmasi manual — atau atur sekali di Pengaturan."}
          </p>
          <button onClick={onSetup}
            className="btn-primary mx-auto mt-3 flex w-full max-w-[300px] items-center justify-center gap-2 text-[14px]">
            <Icon name="settings" size={18} /> Atur Pembayaran QRIS
          </button>
        </div>
      )}
      <Toggle checked={confirmed} onChange={onConfirmed}
        label="Pembayaran QRIS sudah diterima"
        hint="Periksa mutasi e-wallet/bank sebelum mengonfirmasi" />
      {fullOpen && (
        <QrisFullscreen amount={amount} busy={busy}
          onReceived={() => { setFullOpen(false); onConfirmed(true); onReceived(); }}
          onCancel={() => setFullOpen(false)} />
      )}
    </div>
  );
}

/** Small dynamic-QR preview rendered from the backend payload. */
function QrPreview({ amount }: { amount: number }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    if (amount <= 0) { setSrc(""); return; }
    api79.qris.generateDynamic(amount)
      .then((d) => qrDataUrl(d.payload, 480))
      .then((url) => { if (live) setSrc(url); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [amount]);
  if (failed) {
    return (
      <span className="flex h-[168px] items-center justify-center text-[13px] font-medium text-rose-600">
        QR gagal dibuat — ketuk untuk coba layar penuh
      </span>
    );
  }
  return src ? (
    <img src={src} alt={`Kode QRIS ${rupiah(amount)}`} width={168} height={168}
      className="mx-auto h-[168px] w-[168px]" />
  ) : (
    <span className="flex h-[168px] items-center justify-center">
      <span aria-hidden className="h-6 w-6 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-600" />
    </span>
  );
}

/* ---------------- fullscreen customer QR ---------------- */

/** White, high-contrast customer screen: merchant + amount large, QR
 *  with quiet zone. While shown, the native plugin
 *  (plugins/tauri-plugin-printer) raises window brightness to max and
 *  holds FLAG_KEEP_SCREEN_ON; both are restored on close/unmount.
 *  The Web Wake Lock runs alongside as a fallback (and is the only
 *  mechanism in the browser preview, where brightness is a no-op). */
export function QrisFullscreen({ amount, busy, testMode, onReceived, onCancel }: {
  amount: number; busy: boolean; testMode?: boolean;
  onReceived: () => void; onCancel: () => void;
}) {
  const [dynamic, setDynamic] = useState<QrisDynamic | null>(null);
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    setError("");
    api79.qris.generateDynamic(amount)
      .then(async (d) => {
        const url = await qrDataUrl(d.payload, 880);
        if (live) { setDynamic(d); setSrc(url); }
      })
      .catch((e) => { if (live) setError(errMsg(e)); });
    return () => { live = false; };
  }, [amount, nonce]);

  useEffect(() => {
    let release: (() => void) | null = null;
    let cancelled = false;
    void acquireWakeLock().then((r) => {
      if (cancelled) r();
      else release = r;
    });
    // Native max brightness + keep-screen-on while the QR is shown;
    // restored in cleanup so closing/unmounting always returns the
    // phone to its system brightness. Failure is non-fatal: the QR
    // still shows, just without the boost.
    void api79.display.setBrightness(true);
    return () => {
      cancelled = true;
      release?.();
      void api79.display.setBrightness(false);
    };
  }, []);

  return (
    <div role="dialog" aria-modal="true" aria-label="QRIS untuk pembeli"
      className="pt-safe pb-safe fixed inset-0 z-[60] flex flex-col bg-white text-zinc-900">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center overflow-y-auto px-5 py-4">
        {testMode && (
          <span className="badge border-amber-500/40 bg-amber-500/15 text-amber-800">
            pratinjau — bukan pembayaran kasir
          </span>
        )}
        <p className="mt-2 text-center text-[13px] font-semibold tracking-wide text-slate-500 uppercase">
          Bayar dengan QRIS
        </p>
        <h2 className="mt-1 max-w-full truncate text-center text-[22px] leading-7 font-bold">
          {dynamic?.merchant_name ?? "Merchant QRIS"}
        </h2>
        <p className="num mt-1 text-center text-[40px] leading-[44px] font-bold tracking-tight">
          {rupiah(amount)}
        </p>

        <div className="mt-3 flex w-full flex-1 items-center justify-center">
          {error ? (
            <div className="text-center">
              <p role="alert" className="mx-auto max-w-[300px] text-[14px] leading-5 font-medium text-rose-600">
                QR gagal dibuat: {error}
              </p>
              <button onClick={() => setNonce((n) => n + 1)}
                className="btn-outline mt-3 px-5 text-[14px]">Coba Lagi</button>
            </div>
          ) : src ? (
            <img src={src} alt={`Kode QRIS ${rupiah(amount)} untuk dipindai pembeli`}
              className="aspect-square w-full max-w-[340px]" />
          ) : (
            <span aria-hidden className="h-8 w-8 animate-spin rounded-full border-[3px] border-slate-300 border-t-emerald-600" />
          )}
        </div>

        <p className="mt-2 text-center text-[13px] leading-5 text-slate-500">
          Pindai dengan e-wallet atau m-banking. Nominal sudah terkunci —
          tidak perlu diketik.
          {isNative
            ? " Kecerahan layar dinaikkan otomatis selama QR tampil."
            : " Naikkan kecerahan layar bila QR sulit dipindai."}
        </p>
      </div>
      <div className="pb-safe mx-auto w-full max-w-md space-y-2.5 px-5 pb-5">
        <button onClick={onReceived} disabled={busy || !src}
          className="btn-primary num flex w-full items-center justify-center gap-2 py-1.5 text-[16px]">
          <Icon name="check" size={21} />
          {busy ? "Memproses…" : testMode ? "Tutup Pratinjau" : "Pembayaran Diterima"}
        </button>
        {!testMode && (
          <button onClick={onCancel} disabled={busy}
            className="btn-outline flex w-full items-center justify-center text-[15px]">
            Batal — Kembali ke Kasir
          </button>
        )}
      </div>
    </div>
  );
}
