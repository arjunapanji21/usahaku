import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/icons";
import { Field, Sheet, WarnBox } from "../components/ui";
import { diagLog } from "./gelombang2";

/** Scan barcode kamera (S10): BarcodeDetector bawaan bila ada, fallback
 *  @zxing/browser (dibundel lokal, dimuat lazy), terakhir input manual.
 *  Izin kamera ditolak / tidak ada kamera → manual tetap jalan, tidak
 *  pernah jalan buntu. Dipakai Kasir (masuk keranjang) + Stok
 *  (cari/hubungkan). */

interface DetectedBarcode { rawValue: string }
interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => BarcodeDetectorLike;

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code"];

export function BarcodeScannerSheet({ title, hint, onClose, onCode }: {
  title: string;
  hint: string;
  onClose: () => void;
  onCode: (code: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<"mulai" | "jalan" | "gagal">("mulai");
  const [error, setError] = useState("");
  const [engine, setEngine] = useState("");
  const [manual, setManual] = useState("");
  const doneRef = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let zxingControls: { stop: () => void } | null = null;
    let cancelled = false;

    const finish = (code: string) => {
      if (doneRef.current || cancelled) return;
      doneRef.current = true;
      diagLog(`barcode scan ok engine=${engine || "?"}`);
      onCode(code.trim());
    };

    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Kamera tidak tersedia di perangkat/browser ini");
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" }, audio: false,
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play().catch(() => { /* autoplay muted biasanya jalan */ });
        setStatus("jalan");

        const Detector = (window as unknown as {
          BarcodeDetector?: BarcodeDetectorCtor;
        }).BarcodeDetector;
        if (Detector) {
          setEngine("BarcodeDetector perangkat");
          const detector = new Detector({ formats: FORMATS });
          const tick = async () => {
            if (cancelled || doneRef.current) return;
            try {
              const found = await detector.detect(video);
              if (found[0]?.rawValue) { finish(found[0].rawValue); return; }
            } catch { /* frame belum siap */ }
            raf = requestAnimationFrame(() => { void tick(); });
          };
          void tick();
          return;
        }
        // Fallback zxing lokal (chunk terpisah, offline).
        setEngine("ZXing lokal");
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        if (cancelled) return;
        const reader = new BrowserMultiFormatReader();
        zxingControls = await reader.decodeFromStream(stream, video, (result) => {
          if (result) finish(result.getText());
        });
      } catch (e) {
        if (cancelled) return;
        const name = e instanceof Error ? e.name : "";
        setStatus("gagal");
        setError(name === "NotAllowedError" || name === "SecurityError"
          ? "Izin kamera ditolak. Aktifkan izin kamera untuk UsahaKu di pengaturan HP, atau ketik kode manual di bawah."
          : `Kamera tidak bisa dibuka (${e instanceof Error ? e.message : "tidak diketahui"}). Ketik kode manual di bawah.`);
        diagLog(`barcode scan gagal ${name}`);
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      zxingControls?.stop();
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Sheet title={title} onClose={onClose}>
      <div className="space-y-3.5">
        <p className="text-[13px] leading-5 text-slate-500 dark:text-zinc-400">{hint}</p>
        {status !== "gagal" && (
          <div className="relative overflow-hidden rounded-2xl bg-zinc-950">
            <video ref={videoRef} playsInline muted
              className="aspect-[4/3] w-full object-cover" aria-label="Pratinjau kamera barcode" />
            <div aria-hidden
              className="pointer-events-none absolute inset-x-8 top-1/2 h-20 -translate-y-1/2 rounded-xl border-2 border-emerald-400/90" />
            <p className="num absolute inset-x-0 bottom-0 bg-black/55 px-3 py-2 text-center text-[12px] font-medium text-white" role="status">
              {status === "mulai" ? "Membuka kamera…" : `Arahkan barcode ke kotak hijau${engine ? ` · ${engine}` : ""}`}
            </p>
          </div>
        )}
        {status === "gagal" && <WarnBox>{error}</WarnBox>}
        <Field label="Atau ketik kode manual">
          <div className="flex gap-2.5">
            <input className="input num flex-1" inputMode="numeric" value={manual}
              placeholder="Mis. 8991001001" aria-label="Kode barcode manual"
              onChange={(e) => setManual(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && manual.trim()) onCode(manual.trim()); }} />
            <button disabled={!manual.trim()} onClick={() => onCode(manual.trim())}
              className="btn-primary flex shrink-0 items-center gap-1.5 px-4 text-[14px]">
              <Icon name="barcode" size={18} /> Pakai
            </button>
          </div>
        </Field>
        <button onClick={onClose} className="btn-outline flex w-full items-center justify-center text-[14px]">
          Batal
        </button>
      </div>
    </Sheet>
  );
}
