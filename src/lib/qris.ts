/* jsqr + qrcode are loaded lazily inside the functions below so the
 * initial bundle on a low-end phone does not carry QR codecs until a
 * QR screen is actually opened. */

/** S9 QRIS helpers (frontend side): decode a QR image on-device (jsQR),
 *  render a payload as a QR image (qrcode), and a local EMVCo mirror of
 *  the Rust core validation. The BACKEND command is always the authority
 *  on native (parse_qris / save_qris_static / generate_qris_dynamic);
 *  the local mirror exists for the browser-preview mock and for instant
 *  feedback before saving. It follows the same rules as core s789.rs:
 *  TLV structure, ID.CO.QRIS merchant account, IDR (360), ID, CRC16. */

export interface QrisInfo {
  payload: string;
  merchant_name: string | null;
  merchant_city: string | null;
  country: string | null;
  currency: string | null;
  initiation: string;
  is_dynamic: boolean;
  amount_rupiah: number | null;
}

/** CRC16-CCITT (poly 0x1021, init 0xFFFF) — EMVCo tag 63. */
export function crc16Ccitt(data: string): number {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

interface Tlv { tag: string; value: string }

function parseTlv(payload: string): Tlv[] {
  const out: Tlv[] = [];
  let i = 0;
  while (i < payload.length) {
    if (i + 4 > payload.length) throw new Error("QR tidak valid: TLV terpotong");
    const tag = payload.slice(i, i + 2);
    const lenS = payload.slice(i + 2, i + 4);
    if (!/^\d\d$/.test(tag) || !/^\d\d$/.test(lenS)) {
      throw new Error("QR tidak valid: tag/panjang TLV bukan angka");
    }
    const len = parseInt(lenS, 10);
    if (i + 4 + len > payload.length) {
      throw new Error("QR tidak valid: nilai TLV melebihi panjang payload");
    }
    out.push({ tag, value: payload.slice(i + 4, i + 4 + len) });
    i += 4 + len;
  }
  return out;
}

const tlvGet = (tlvs: Tlv[], tag: string) =>
  tlvs.find((t) => t.tag === tag)?.value ?? null;

/** Local mirror of core parse_qris — same rejection messages. */
export function parseQrisLocal(raw: string): QrisInfo {
  const payload = raw.trim();
  if (payload.length < 20) throw new Error("bukan QRIS: payload terlalu pendek");
  const tlvs = parseTlv(payload);
  if (tlvGet(tlvs, "00") !== "01") {
    throw new Error("bukan QRIS: format EMVCo (tag 00) tidak cocok");
  }
  const initiation = tlvGet(tlvs, "01");
  if (initiation === null) throw new Error("bukan QRIS: tag 01 tidak ada");
  if (initiation !== "11" && initiation !== "12") {
    throw new Error("bukan QRIS: initiation method harus 11 (statis) atau 12 (dinamis)");
  }
  let isQris = false;
  for (const t of tlvs) {
    const n = parseInt(t.tag, 10);
    if (n >= 26 && n <= 51) {
      try {
        const gui = tlvGet(parseTlv(t.value), "00");
        if (gui && gui.toUpperCase().includes("ID.CO.QRIS")) isQris = true;
      } catch { /* sub-TLV rusak: bukan merchant account QRIS */ }
    }
  }
  if (!isQris) {
    throw new Error("bukan QRIS: merchant account ID.CO.QRIS tidak ditemukan");
  }
  if (tlvGet(tlvs, "53") !== "360") {
    throw new Error("bukan QRIS IDR: mata uang (tag 53) harus 360");
  }
  if (tlvGet(tlvs, "58") !== "ID") {
    throw new Error("bukan QRIS: negara (tag 58) harus ID");
  }
  const last = tlvs[tlvs.length - 1];
  if (!last || last.tag !== "63" || last.value.length !== 4) {
    throw new Error("QRIS rusak: CRC (tag 63) harus di akhir");
  }
  const expected = crc16Ccitt(payload.slice(0, -4))
    .toString(16).toUpperCase().padStart(4, "0");
  if (last.value.toUpperCase() !== expected) {
    throw new Error("QRIS rusak: CRC tidak cocok, QR mungkin salah salin/rusak");
  }
  const amountS = tlvGet(tlvs, "54");
  let amount: number | null = null;
  if (amountS !== null) {
    amount = Number(amountS);
    if (!Number.isInteger(amount)) {
      throw new Error("nominal QRIS (tag 54) tidak valid");
    }
  }
  return {
    payload,
    merchant_name: tlvGet(tlvs, "59"),
    merchant_city: tlvGet(tlvs, "60"),
    country: tlvGet(tlvs, "58"),
    currency: tlvGet(tlvs, "53"),
    initiation,
    is_dynamic: initiation === "12",
    amount_rupiah: amount,
  };
}

/** Local mirror of core qris_dynamic_from (preview mock only; native
 *  always renders the payload returned by generate_qris_dynamic). */
export function qrisDynamicLocal(staticPayload: string, amountRupiah: number):
  { payload: string; merchant_name: string | null; amount_rupiah: number } {
  if (amountRupiah <= 0) throw new Error("nominal QRIS harus lebih dari nol");
  const info = parseQrisLocal(staticPayload);
  const tlvs = parseTlv(staticPayload.trim());
  const amountS = String(amountRupiah);
  const parts: string[] = [];
  let inserted = false;
  for (const t of tlvs) {
    if (t.tag === "63" || t.tag === "54") continue;
    if (t.tag === "01") { parts.push("010212"); continue; }
    if (!inserted && t.tag > "54") {
      parts.push(`54${String(amountS.length).padStart(2, "0")}${amountS}`);
      inserted = true;
    }
    parts.push(`${t.tag}${String(t.value.length).padStart(2, "0")}${t.value}`);
  }
  if (!inserted) {
    parts.push(`54${String(amountS.length).padStart(2, "0")}${amountS}`);
  }
  const body = `${parts.join("")}6304`;
  const payload = body + crc16Ccitt(body).toString(16).toUpperCase().padStart(4, "0");
  parseQrisLocal(payload); // validate own output, like core
  return { payload, merchant_name: info.merchant_name, amount_rupiah: amountRupiah };
}

/** "WARUNG MAKMUR" -> "WA••• MA••••" for the settings card (shoulder-surf
 *  guard; the full name still shows on the customer-facing QR screen). */
export function maskMerchant(name: string | null): string {
  if (!name) return "Merchant QRIS";
  return name.split(/\s+/).filter(Boolean).map((w) =>
    w.length <= 2 ? w : w.slice(0, 2) + "•".repeat(Math.min(4, w.length - 2)),
  ).join(" ");
}

/* ---------------- decode QR from an uploaded image ---------------- */

async function loadBitmap(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if ("createImageBitmap" in window) {
    try { return await createImageBitmap(file); } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("gambar tidak terbaca"));
      img.src = url;
    });
    return img;
  } finally {
    // Revoke after decode; the bitmap/element keeps its pixels.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

type JsQr = typeof import("jsqr").default;

function scanCanvas(
  jsQR: JsQr,
  src: ImageBitmap | HTMLImageElement, maxSide: number, boost: boolean,
): string | null {
  const sw = "naturalWidth" in src ? src.naturalWidth : src.width;
  const sh = "naturalHeight" in src ? src.naturalHeight : src.height;
  if (!sw || !sh) return null;
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(src, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  if (boost) {
    // Hard threshold: rescues low-contrast photos of printed QRIS stands.
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const v = g < 150 ? 0 : 255;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
  }
  const found = jsQR(img.data, w, h, { inversionAttempts: "attemptBoth" });
  return found?.data ?? null;
}

/** Decode the first QR code in an image file. Throws an Indonesian,
 *  user-ready message when no QR is found. */
export async function decodeQrImage(file: Blob): Promise<string> {
  const [{ default: jsQR }, bmp] = await Promise.all([
    import("jsqr"), loadBitmap(file),
  ]);
  for (const [maxSide, boost] of [[2000, false], [1200, false], [1600, true], [800, true]] as const) {
    const data = scanCanvas(jsQR, bmp, maxSide, boost);
    if (data) return data;
  }
  throw new Error(
    "Kode QR tidak ditemukan di gambar ini. Pakai foto/screenshot QRIS statis " +
    "yang jelas, tegak, dan tidak terpotong, lalu coba lagi.");
}

/* ---------------- render payload as QR image ---------------- */

/** QR as a PNG data URL on white with a proper quiet zone (margin 4). */
export async function qrDataUrl(payload: string, size = 720): Promise<string> {
  const { default: QRCode } = await import("qrcode");
  return QRCode.toDataURL(payload, {
    width: size, margin: 4, errorCorrectionLevel: "M",
    color: { dark: "#000000", light: "#ffffff" },
  });
}

/* ---------------- wakelock (fullscreen QR) ---------------- */

/** Keep the screen awake while the customer scans. Returns a release
 *  function; resolves to a no-op where the Wake Lock API is absent.
 *  Screen brightness cannot be raised from the web layer — that stays a
 *  native bridge item and is labelled as such in the UI. */
export async function acquireWakeLock(): Promise<() => void> {
  try {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav.wakeLock) return () => {};
    const lock = await nav.wakeLock.request("screen");
    return () => { void lock.release().catch(() => {}); };
  } catch {
    return () => {};
  }
}
