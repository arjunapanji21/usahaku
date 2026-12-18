import { useCallback, useEffect, useRef, useState } from "react";
import { errMsg, isNative } from "../lib/api";
import {
  api79, type BluetoothState, type PairedDevice, type PrintJob,
  type Receipt, type StoreLogo,
} from "../lib/api-s79";
import {
  grayPreviewDataUrl, imageToGray, jobStatusLabel, paperChars, paperDots,
  receiptLines, type GrayImage, type PaperWidth,
} from "../lib/printer";
import { fmtDateTimeShort, rupiah } from "../lib/format";
import { Icon } from "../components/icons";
import {
  BackRow, EmptyState, ErrorBox, Loading, SectionTitle, Segmented, Sheet,
  SoftBadge, Toggle, WarnBox,
} from "../components/ui";

/** Printer Thermal + logo struk. ESC/POS bytes + antrean dari core,
 *  transport Bluetooth nyata lewat plugin lokal
 *  (plugins/tauri-plugin-printer): perangkat yang sudah terpasang
 *  (paired) saja, tanpa scan. Status job hanya "tercetak" setelah
 *  bytes benar-benar terkirim; gagal tercatat dengan alasan aslinya
 *  dan penjualan tidak pernah batal/dobel karena cetak gagal.
 *  Pratinjau browser tetap jujur: tidak bisa mencetak fisik. */

export function PrinterScreen({ onBack, onToast }: {
  onBack: () => void; onToast: (m: string) => void;
}) {
  const [paper, setPaper] = useState<PaperWidth>(58);
  const [autoPrint, setAutoPrint] = useState(true);
  const [jobs, setJobs] = useState<PrintJob[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"semua" | "pending" | "failed" | "printed">("semua");
  const [busy, setBusy] = useState("");
  const [preview, setPreview] = useState<PrintJob | null>(null);
  const [logo, setLogo] = useState<StoreLogo | null>(null);
  const [bt, setBt] = useState<BluetoothState | null>(null);
  const [devices, setDevices] = useState<PairedDevice[] | null>(null);
  const [device, setDevice] = useState<PairedDevice | null>(null);
  const [btError, setBtError] = useState("");

  const reload = useCallback(() => {
    Promise.all([api79.prefs.get(), api79.print.list(), api79.logo.get()])
      .then(([prefs, list, lg]) => {
        setPaper(prefs.paper); setAutoPrint(prefs.autoPrint);
        setDevice(prefs.device);
        setJobs(list); setLogo(lg); setError("");
      })
      .catch((e) => setError(errMsg(e)));
  }, []);
  useEffect(reload, [reload]);

  const loadBluetooth = useCallback(async () => {
    if (!isNative) return;
    try {
      const st = await api79.printerBridge.state();
      setBt(st); setBtError("");
      if (st.supported && st.enabled && st.permission_granted) {
        setDevices(await api79.printerBridge.listPaired());
      } else {
        setDevices(null);
      }
    } catch (e) {
      setBtError(errMsg(e));
    }
  }, []);
  useEffect(() => { void loadBluetooth(); }, [loadBluetooth]);

  const visible = (jobs ?? []).filter((j) => filter === "semua" || j.status === filter);
  const count = (s: string) => (jobs ?? []).filter((j) => j.status === s).length;
  const canPrint = isNative && device !== null && busy === "";

  const requestPermission = async () => {
    setBusy("izin");
    try {
      const granted = await api79.printerBridge.requestPermission();
      await loadBluetooth();
      onToast(granted
        ? "Izin Bluetooth diberikan"
        : "Izin Bluetooth belum diberikan — printer belum bisa dipakai");
    } catch (e) {
      onToast(errMsg(e));
    } finally {
      setBusy("");
    }
  };

  const selectDevice = async (d: PairedDevice) => {
    setDevice(d);
    try {
      await api79.prefs.setDevice(d);
      onToast(`Printer dipilih: ${d.name}`);
    } catch (e) {
      onToast(errMsg(e));
    }
  };

  /** Kirim satu job ke printer terpilih; status antrean mengikuti
   *  hasil socket yang sebenarnya (lihat api79.print.sendJob). */
  const sendJob = async (job: PrintJob) => {
    if (!device) {
      onToast("Pilih printer terpasang dulu di atas");
      return;
    }
    setBusy(`job-${job.id}`);
    try {
      await api79.print.sendJob(job.id, device.address);
      onToast(`Struk tercetak di ${device.name}`);
    } catch (e) {
      onToast(errMsg(e));
    } finally {
      setBusy("");
      reload();
    }
  };

  const testPrint = async () => {
    setBusy("tes");
    try {
      const job = await api79.print.enqueueTest(paper);
      if (device && isNative) {
        await api79.print.sendJob(job.id, device.address);
        onToast(`Struk tes ${paper}mm tercetak di ${device.name}`);
        reload();
      } else {
        onToast(isNative
          ? "Struk tes masuk antrean — pilih printer untuk mencetaknya"
          : `Struk tes ${paper}mm masuk antrean (pratinjau browser tidak mencetak fisik)`);
        reload();
        setPreview(job);
      }
    } catch (e) {
      onToast(errMsg(e));
      reload();
    } finally {
      setBusy("");
    }
  };

  const printAllPending = async () => {
    if (!device) return;
    setBusy("semua");
    try {
      const r = await api79.print.sendPending(device.address);
      onToast(r.failedJobId === null
        ? `${r.printed} struk tercetak di ${device.name}`
        : `${r.printed} tercetak, lalu gagal: ${r.error ?? "cetak gagal"} — sisanya tetap antre`);
    } catch (e) {
      onToast(errMsg(e));
    } finally {
      setBusy("");
      reload();
    }
  };

  const reprint = async (job: PrintJob) => {
    setBusy(`job-${job.id}`);
    try {
      let target: PrintJob;
      if (job.status === "failed") {
        target = await api79.print.retry(job.id);
      } else if (job.transaction_id !== null) {
        target = await api79.print.enqueue(job.transaction_id, paper);
      } else {
        target = await api79.print.enqueueTest(paper);
      }
      if (device && isNative) {
        await api79.print.sendJob(target.id, device.address);
        onToast(`Cetak ulang tercetak di ${device.name}`);
      } else {
        onToast("Cetak ulang masuk antrean — pilih printer untuk mencetaknya");
      }
    } catch (e) {
      onToast(errMsg(e));
    } finally {
      setBusy("");
      reload();
    }
  };

  const disconnect = async () => {
    setBusy("putus");
    try {
      const r = await api79.printerBridge.disconnect();
      onToast(r.disconnected
        ? "Koneksi printer diputus"
        : "Tidak ada koneksi printer yang aktif");
    } catch (e) {
      onToast(errMsg(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <>
      <BackRow title="Printer Thermal" onBack={onBack} />

      <section className="card space-y-3 px-3.5 py-3.5" aria-label="Perangkat printer Bluetooth">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
            <Icon name="printer" size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold">Printer Bluetooth</p>
            <p className="mt-1 text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
              Pasangkan printer thermal sekali di Pengaturan Bluetooth
              Android, lalu pilih di sini. Aplikasi hanya memakai
              perangkat yang sudah terpasang — tidak memindai sekitar.
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {!isNative && <SoftBadge tone="slate">pratinjau browser — tidak mencetak fisik</SoftBadge>}
              {isNative && bt === null && !btError && <SoftBadge tone="slate">memeriksa Bluetooth…</SoftBadge>}
              {bt && !bt.supported && <SoftBadge tone="rose">Bluetooth tidak didukung HP ini</SoftBadge>}
              {bt?.supported && !bt.enabled && <SoftBadge tone="amber">Bluetooth mati</SoftBadge>}
              {bt?.supported && bt.enabled && !bt.permission_granted && (
                <SoftBadge tone="amber">izin Bluetooth belum diberikan</SoftBadge>
              )}
              {bt?.supported && bt.enabled && bt.permission_granted && (
                <SoftBadge tone="emerald">Bluetooth siap</SoftBadge>
              )}
              {device && <SoftBadge tone="emerald">terpilih: {device.name}</SoftBadge>}
            </div>
          </div>
        </div>

        {btError && (
          <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">
            {btError}
          </p>
        )}

        {isNative && bt?.supported && bt.enabled && !bt.permission_granted && (
          <button onClick={() => void requestPermission()} disabled={busy !== ""}
            className="btn-primary flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="check" size={18} />
            {busy === "izin" ? "Meminta izin…" : "Izinkan Bluetooth"}
          </button>
        )}
        {isNative && bt?.supported && !bt.enabled && (
          <WarnBox>
            Nyalakan Bluetooth di pengaturan HP, pasangkan printer
            thermal, lalu kembali ke layar ini dan ketuk Muat Ulang.
          </WarnBox>
        )}

        {isNative && devices !== null && (
          devices.length === 0 ? (
            <WarnBox>
              Belum ada perangkat Bluetooth terpasang. Pasangkan printer
              di Pengaturan Android &gt; Bluetooth (PIN printer umumnya
              0000 atau 1234), lalu ketuk Muat Ulang.
            </WarnBox>
          ) : (
            <div className="space-y-2" role="radiogroup" aria-label="Pilih printer terpasang">
              {devices.map((d) => {
                const selected = device?.address === d.address;
                return (
                  <button key={d.address} role="radio" aria-checked={selected}
                    onClick={() => void selectDevice(d)} disabled={busy !== ""}
                    className={`flex min-h-11 w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition active:scale-[0.99] ${
                      selected
                        ? "border-emerald-600/60 bg-emerald-600/10"
                        : "border-slate-200 dark:border-zinc-700"}`}>
                    <Icon name="printer" size={20}
                      className={selected ? "text-emerald-700 dark:text-emerald-400" : "text-slate-400"} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-semibold">{d.name}</span>
                      <span className="num block truncate text-[12px] text-slate-500 dark:text-zinc-400">
                        {d.address}
                      </span>
                    </span>
                    {selected && <SoftBadge tone="emerald">dipakai</SoftBadge>}
                  </button>
                );
              })}
            </div>
          )
        )}

        {isNative && (
          <div className="grid grid-cols-2 gap-2.5">
            <button onClick={() => { setBusy("muat"); void loadBluetooth().finally(() => setBusy("")); }}
              disabled={busy !== ""}
              className="btn-outline flex items-center justify-center gap-2 text-[13.5px]">
              <Icon name="history" size={17} /> Muat Ulang
            </button>
            <button onClick={() => void disconnect()} disabled={busy !== ""}
              className="btn-outline flex items-center justify-center gap-2 text-[13.5px]">
              <Icon name="x" size={17} /> Putuskan
            </button>
          </div>
        )}
        <button onClick={() => void testPrint()} disabled={busy !== ""}
          className="btn-primary flex w-full items-center justify-center gap-2 text-[14px]">
          <Icon name="printer" size={19} />
          {busy === "tes"
            ? "Mencetak…"
            : device && isNative
              ? `Tes Cetak ${paper}mm ke ${device.name}`
              : `Tes Pratinjau Struk ${paper}mm`}
        </button>
      </section>

      <section className="card space-y-3 px-3.5 py-3.5">
        <SectionTitle>Ukuran Kertas</SectionTitle>
        <Segmented label="Lebar kertas printer" value={String(paper)}
          onChange={(v) => {
            const next = (v === "80" ? 80 : 58) as PaperWidth;
            setPaper(next);
            api79.prefs.setPaper(next)
              .then(() => onToast(`Kertas printer ${next}mm`))
              .catch((e) => onToast(errMsg(e)));
          }}
          options={[{ id: "58", label: "58 mm" }, { id: "80", label: "80 mm" }]} />
        <p className="num text-[12.5px] text-slate-500 dark:text-zinc-400">
          {paper}mm = {paperDots(paper)} titik lebar · {paperChars(paper)} karakter
          per baris. Logo diskalakan otomatis mengikuti lebar kertas.
        </p>
        <Toggle checked={autoPrint}
          label="Masukkan struk ke antrean setelah bayar"
          hint="Setiap penjualan selesai langsung antre cetak"
          onChange={(v) => {
            setAutoPrint(v);
            api79.prefs.setAutoPrint(v)
              .then(() => onToast(v ? "Antrean otomatis diaktifkan" : "Antrean otomatis dimatikan"))
              .catch((e) => onToast(errMsg(e)));
          }} />
        <p className="text-[12px] leading-4 text-slate-500 dark:text-zinc-400">
          Logo kepala struk: {logo
            ? `terpasang (${logo.width}×${logo.height}px, ${logo.show_on_receipt ? "ditampilkan" : "disembunyikan"})`
            : "belum ada"} — diatur di Pengaturan Toko.
        </p>
      </section>

      <section className="space-y-2.5" aria-label="Antrean cetak">
        <div className="flex items-baseline justify-between gap-2 px-0.5">
          <SectionTitle>Antrean Cetak</SectionTitle>
          {jobs && (
            <span className="num text-[12px] text-slate-500 dark:text-zinc-400">
              {count("pending")} menunggu · {count("failed")} gagal · {count("printed")} tercetak
            </span>
          )}
        </div>
        <Segmented label="Saring antrean cetak" value={filter} onChange={setFilter}
          options={[
            { id: "semua", label: "Semua" }, { id: "pending", label: "Menunggu" },
            { id: "failed", label: "Gagal" }, { id: "printed", label: "Tercetak" },
          ]} />
        {count("pending") > 0 && (
          <button onClick={() => void printAllPending()} disabled={!canPrint}
            className="btn-primary flex w-full items-center justify-center gap-2 text-[14px] disabled:opacity-50">
            <Icon name="printer" size={18} />
            {busy === "semua"
              ? "Mencetak antrean…"
              : device
                ? `Cetak Semua Menunggu (${count("pending")})`
                : "Pilih printer dulu untuk mencetak antrean"}
          </button>
        )}

        {!jobs && !error && <Loading label="Memuat antrean cetak…" />}
        {error && !jobs && <ErrorBox message={error} onRetry={reload} />}
        {jobs && visible.length === 0 && (
          <EmptyState icon="printer" title="Antrean kosong"
            body={filter === "semua"
              ? "Belum ada struk yang antre. Struk penjualan selesai akan masuk ke sini, atau buat struk tes di atas."
              : "Tidak ada struk dengan status ini."}
            cta={filter === "semua" ? "Buat Struk Tes" : undefined}
            onCta={filter === "semua" ? () => void testPrint() : undefined} />
        )}
        {visible.map((job) => (
          <article key={job.id} className="card px-3.5 py-3">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
                <Icon name={job.kind === "tes" ? "printer" : "receipt"} size={19} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14.5px] font-semibold">
                  {job.kind === "tes" ? "Struk tes" : `Struk penjualan #${job.transaction_id ?? "—"}`}
                  {job.is_reprint && (
                    <span className="ml-2 align-middle"><SoftBadge tone="amber">cetak ulang</SoftBadge></span>
                  )}
                </p>
                <p className="num truncate text-[12px] text-slate-500 dark:text-zinc-400">
                  {fmtDateTimeShort(job.created_at)} · kertas {job.paper_width_mm}mm
                  {job.receipt.total_rupiah > 0 && <> · {rupiah(job.receipt.total_rupiah)}</>}
                  {job.attempts > 0 && <> · {job.attempts}× percobaan</>}
                </p>
                {job.status === "failed" && job.last_error && (
                  <p className="mt-1 text-[12.5px] leading-4 font-medium text-rose-600 dark:text-rose-400">
                    {job.last_error}
                  </p>
                )}
                {job.status === "printed" && job.printed_at && (
                  <p className="num mt-1 text-[12px] text-slate-500 dark:text-zinc-400">
                    Tercetak {fmtDateTimeShort(job.printed_at)}
                  </p>
                )}
              </div>
              <SoftBadge tone={job.status === "printed" ? "emerald"
                : job.status === "failed" ? "rose" : "amber"}>
                {jobStatusLabel(job)}
              </SoftBadge>
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2.5">
              <button onClick={() => setPreview(job)}
                className="btn-outline flex items-center justify-center gap-2 text-[13.5px]">
                <Icon name="receipt" size={17} /> Pratinjau
              </button>
              {job.status === "pending" ? (
                <button onClick={() => void sendJob(job)} disabled={!canPrint}
                  className="btn-outline flex items-center justify-center gap-2 text-[13.5px] disabled:opacity-50">
                  <Icon name="printer" size={17} />
                  {busy === `job-${job.id}` ? "Mencetak…" : "Cetak Sekarang"}
                </button>
              ) : (
                <button onClick={() => void reprint(job)} disabled={busy !== ""}
                  className="btn-outline flex items-center justify-center gap-2 text-[13.5px]">
                  <Icon name="printer" size={17} />
                  {busy === `job-${job.id}` ? "Mencetak…" : "Cetak Ulang"}
                </button>
              )}
            </div>
          </article>
        ))}
      </section>

      {preview && (
        <ReceiptPreviewSheet job={preview} logo={logo}
          canPrint={canPrint && preview.status === "pending"}
          onPrint={() => { const j = preview; setPreview(null); void sendJob(j); }}
          onClose={() => setPreview(null)} />
      )}
    </>
  );
}

/* ---------------- receipt paper preview ---------------- */

export function ReceiptPaper({ receipt, logo }: {
  receipt: Receipt; logo: StoreLogo | null;
}) {
  const showLogo = receipt.show_logo && logo !== null;
  return (
    <div className="mx-auto w-full max-w-[320px] rounded-md bg-white px-4 py-4 shadow-md ring-1 ring-slate-200 dark:ring-zinc-700">
      {showLogo && (
        <img alt="Logo toko hitam-putih di kepala struk"
          src={grayPreviewDataUrl(logo.width, logo.height, logo.gray_base64, 240)}
          className="mx-auto mb-2 max-h-[96px] w-auto max-w-[240px] object-contain" />
      )}
      <pre aria-label="Pratinjau isi struk"
        className="overflow-hidden font-mono text-[10.5px] leading-[15px] whitespace-pre text-zinc-900">
        {receiptLines(receipt).join("\n")}
      </pre>
    </div>
  );
}

function ReceiptPreviewSheet({ job, logo, canPrint, onPrint, onClose }: {
  job: PrintJob; logo: StoreLogo | null;
  canPrint?: boolean; onPrint?: () => void; onClose: () => void;
}) {
  const [escposBytes, setEscposBytes] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    api79.print.getJob(job.id)
      .then((d) => {
        // base64 -> byte count without decoding the whole payload.
        const b64 = d.escpos_base64;
        const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
        if (live) setEscposBytes(Math.floor((b64.length * 3) / 4) - pad);
      })
      .catch(() => { if (live) setEscposBytes(null); });
    return () => { live = false; };
  }, [job.id]);

  return (
    <Sheet title={job.kind === "tes" ? "Pratinjau Struk Tes" : "Pratinjau Struk"}
      onClose={onClose}>
      <div className="space-y-3.5">
        <div className="rounded-2xl bg-slate-100 px-3 py-4 dark:bg-zinc-800/70">
          <ReceiptPaper receipt={job.receipt} logo={logo} />
        </div>
        <p className="num text-center text-[12.5px] leading-5 text-slate-500 dark:text-zinc-400">
          Kertas {job.paper_width_mm}mm · {paperChars(job.paper_width_mm)} karakter/baris
          {escposBytes !== null && <> · data ESC/POS siap {escposBytes.toLocaleString("id-ID")} byte</>}
          <br />
          {job.status === "printed"
            ? "Sudah tercetak."
            : job.status === "failed"
              ? `Gagal cetak${job.last_error ? `: ${job.last_error}` : ""}`
              : "Belum tercetak — masih di antrean; isi struk tidak berubah."}
        </p>
        {canPrint && onPrint && (
          <button onClick={onPrint} className="btn-primary flex w-full items-center justify-center gap-2 text-[14px]">
            <Icon name="printer" size={18} /> Cetak Sekarang
          </button>
        )}
        <button onClick={onClose} className="btn-outline flex w-full items-center justify-center text-[14px]">
          Tutup Pratinjau
        </button>
      </div>
    </Sheet>
  );
}

/* ---------------- logo toko (Pengaturan Toko section) ---------------- */

export function LogoSection({ storeName, onToast }: {
  storeName: string; onToast: (m: string) => void;
}) {
  const [logo, setLogo] = useState<StoreLogo | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState<GrayImage | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const reload = useCallback(() => {
    api79.logo.get()
      .then((lg) => { setLogo(lg); setLoaded(true); })
      .catch((e) => { setError(errMsg(e)); setLoaded(true); });
  }, []);
  useEffect(reload, [reload]);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy("proses"); setError("");
    try {
      setPending(await imageToGray(file));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy("");
    }
  };

  const save = async () => {
    if (!pending) return;
    setBusy("simpan"); setError("");
    try {
      await api79.logo.set(pending.width, pending.height, pending.grayBase64);
      setPending(null);
      reload();
      onToast("Logo toko tersimpan untuk kepala struk");
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy("");
    }
  };

  const sampleReceipt: Receipt = {
    transaction_id: 128, store_name: storeName || "Nama Toko", owner_name: "",
    created_at: new Date().toISOString().slice(0, 16),
    lines: [
      { name: "Contoh item", qty_milli: 1000, unit_price_rupiah: 15000, amount_rupiah: 15000 },
    ],
    subtotal_rupiah: 15000, discount_rupiah: 0, total_rupiah: 15000,
    payments: [{ method: "tunai", amount_rupiah: 15000 }],
    cash_received_rupiah: 20000, change_rupiah: 5000,
    customer_name: null, paper_width_mm: 58, is_reprint: false,
    show_logo: logo?.show_on_receipt ?? true,
  };
  const previewLogo: StoreLogo | null = pending
    ? { width: pending.width, height: pending.height,
        gray_base64: pending.grayBase64, show_on_receipt: true }
    : logo;

  return (
    <section className="card space-y-3 px-4 py-3.5" aria-label="Logo toko untuk struk">
      <input ref={fileRef} type="file" accept="image/*" className="hidden"
        aria-label="Upload logo toko"
        onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
      <div className="flex items-center justify-between gap-2">
        <SectionTitle>Logo Toko di Struk</SectionTitle>
        {logo && !pending && <SoftBadge tone="emerald">terpasang</SoftBadge>}
        {!isNative && <SoftBadge tone="slate">pratinjau</SoftBadge>}
      </div>
      <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">
        Logo dicetak hitam-putih (1-bit) di kepala struk thermal. Pratinjau
        di bawah persis seperti hasil cetak: piksel gelap jadi hitam, sisanya
        putih. Logo sederhana kontras tinggi paling terbaca.
      </p>

      {!loaded && <Loading label="Memuat logo…" />}

      {loaded && previewLogo && (
        <div className="rounded-2xl bg-slate-100 px-3 py-4 dark:bg-zinc-800/70">
          <ReceiptPaper receipt={sampleReceipt} logo={previewLogo} />
          <p className="num mt-2.5 text-center text-[12px] text-slate-500 dark:text-zinc-400">
            {pending ? "Pratinjau logo baru — belum disimpan" : "Pratinjau struk 58mm (contoh item)"}
            {" · "}{previewLogo.width}×{previewLogo.height}px
          </p>
        </div>
      )}

      {loaded && !logo && !pending && (
        <EmptyState icon="store" title="Belum ada logo"
          body="Upload logo toko agar kepala struk thermal menampilkan identitas usaha Anda."
          cta={busy === "proses" ? "Memproses gambar…" : "Upload Logo"}
          onCta={() => fileRef.current?.click()} />
      )}

      {pending ? (
        <div className="grid grid-cols-2 gap-2.5">
          <button onClick={() => setPending(null)} disabled={busy !== ""}
            className="btn-outline text-[14px]">Batal</button>
          <button onClick={() => void save()} disabled={busy !== ""}
            className="btn-primary flex items-center justify-center gap-2 text-[14px]">
            <Icon name="check" size={18} />
            {busy === "simpan" ? "Menyimpan…" : "Simpan Logo"}
          </button>
        </div>
      ) : logo && (
        <>
          <Toggle checked={logo.show_on_receipt}
            label="Tampilkan logo di struk"
            hint="Matikan untuk struk teks saja; logo tetap tersimpan"
            onChange={(v) => {
              setLogo({ ...logo, show_on_receipt: v });
              api79.logo.setToggle(v)
                .then(() => onToast(v ? "Logo ditampilkan di struk" : "Logo disembunyikan dari struk"))
                .catch((e) => { onToast(errMsg(e)); reload(); });
            }} />
          <div className="grid grid-cols-2 gap-2.5">
            <button onClick={() => fileRef.current?.click()} disabled={busy !== ""}
              className="btn-outline flex items-center justify-center gap-2 text-[14px]">
              <Icon name="camera" size={18} /> Ganti Logo
            </button>
            <button onClick={() => setDeleteOpen(true)} disabled={busy !== ""}
              className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-rose-500/40 px-4 text-[14px] font-semibold text-rose-600 transition active:scale-[0.98] dark:text-rose-400">
              <Icon name="trash" size={18} /> Hapus Logo
            </button>
          </div>
        </>
      )}

      {error && (
        <p role="alert" className="text-[13px] font-medium text-rose-600 dark:text-rose-400">{error}</p>
      )}
      {pending && (
        <WarnBox>
          Bila logo jadi gumpalan hitam, pakai gambar yang lebih sederhana
          dengan latar putih dan garis tebal, lalu upload ulang.
        </WarnBox>
      )}

      {deleteOpen && (
        <Sheet title="Hapus Logo Toko?" onClose={() => setDeleteOpen(false)}>
          <div className="space-y-3.5">
            <p className="text-[13.5px] leading-5 text-slate-600 dark:text-zinc-300">
              Kepala struk kembali teks saja. Antrean cetak lama tidak berubah.
            </p>
            <div className="flex gap-2.5">
              <button onClick={() => setDeleteOpen(false)} className="btn-outline flex-1 text-[14px]">
                Batal
              </button>
              <button disabled={busy !== ""}
                onClick={() => {
                  setBusy("hapus");
                  api79.logo.clear()
                    .then(() => { setDeleteOpen(false); reload(); onToast("Logo toko dihapus"); })
                    .catch((e) => onToast(errMsg(e)))
                    .finally(() => setBusy(""));
                }}
                className="btn-danger flex-[2] text-[14px]">
                {busy === "hapus" ? "Menghapus…" : "Ya, Hapus Logo"}
              </button>
            </div>
          </div>
        </Sheet>
      )}
    </section>
  );
}
