/** Parser struk belanja Indonesia — murni TS, tanpa dependensi, bisa diuji
 *  di node dengan fixture teks OCR. OCR hanya mengisi form; hasil parse
 *  selalu lewat layar cek sebelum simpan (S10).
 *
 *  Uang = integer rupiah, qty = integer mili-satuan (1000 = 1), sama
 *  seperti core. Parser tahan format umum struk warung/toko:
 *    Beras 5 kg            70.000
 *    Gula pasir 2 x 17.500 35.000
 *    2 x Minyak goreng @18.000 36.000
 *    Kopi sachet           Rp12.000
 *    Telur 1/2 kg          15.000
 *  plus baris dua tingkat (nama di baris sendiri, qty x harga di bawahnya),
 *  singkatan (mnyk grg), dan baris gas/listrik yang ditandai operasional
 *  (masuk Kas, bukan stok — DESIGN.md §3). */

export type OperationalKind = "gas" | "listrik" | null;

export interface StrukLine {
  /** Teks asli baris struk (untuk ditampilkan/diaudit di layar cek). */
  raw: string;
  /** Nama item seperti terbaca, dibersihkan seperlunya. */
  name: string;
  qtyMilli: number;
  /** Satuan terbaca ("kg", "pcs", …) atau null bila tidak ada. */
  unit: string | null;
  /** Harga satuan bila terbaca eksplisit, selain itu null. */
  unitPriceRupiah: number | null;
  /** Harga TOTAL baris ini (yang dibayar), integer rupiah. */
  totalRupiah: number;
  operational: OperationalKind;
}

export interface StrukParse {
  supplier: string;
  /** YYYY-MM-DD atau null bila tanggal tidak terbaca. */
  date: string | null;
  lines: StrukLine[];
  /** Total tercetak di struk, null bila tidak terbaca. */
  totalRupiah: number | null;
  subtotalRupiah: number | null;
  discountRupiah: number;
  taxRupiah: number;
  rawText: string;
  warnings: string[];
}

/* ------------------------------ util ------------------------------ */

const MONTHS: Record<string, number> = {
  jan: 1, januari: 1, feb: 2, februari: 2, mar: 3, maret: 3,
  apr: 4, april: 4, mei: 5, may: 5, jun: 6, juni: 6, jul: 7, juli: 7,
  agu: 8, ags: 8, agustus: 8, sep: 9, sept: 9, september: 9,
  okt: 10, oct: 10, oktober: 10, nov: 11, november: 11,
  des: 12, dec: 12, desember: 12,
};

/** Angka uang dari token OCR: "Rp12.000" / "12.000,00" / "12O00" (O→0). */
export function parseMoneyToken(token: string): number | null {
  let t = token.trim().toLowerCase()
    .replace(/^rp\.?\s*/, "")
    .replace(/[o]/g, "0").replace(/[li|]/g, "1")
    .replace(/,-$/, "").replace(/,00$/, "").replace(/\s/g, "");
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  else if (/^\d+([.,]\d{1,2})?$/.test(t)) t = t.replace(/[.,]\d{1,2}$/, "");
  else return null;
  const n = parseInt(t, 10);
  return Number.isFinite(n) ? n : null;
}

/** Qty dari token: "2" / "2,5" / "1/2" / "0.5" → mili-satuan. */
export function parseQtyToken(token: string): number | null {
  const t = token.trim().replace(/\s/g, "");
  const frac = t.match(/^(\d+)\/(\d+)$/);
  if (frac) {
    const den = parseInt(frac[2], 10);
    if (den === 0) return null;
    return Math.round((parseInt(frac[1], 10) / den) * 1000);
  }
  if (!/^\d+([.,]\d+)?$/.test(t)) return null;
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : null;
}

const ABBREV: Record<string, string> = {
  mnyk: "minyak", grg: "goreng", brs: "beras", tlr: "telur", aym: "ayam",
  bwg: "bawang", mrh: "merah", pth: "putih", kpi: "kopi", ssu: "susu",
  tpg: "tepung", cbe: "cabai", cabe: "cabai", grm: "garam", gl: "gula",
  psr: "pasir", kc: "kecap", mns: "manis", snt: "santan", krt: "kertas",
  plstk: "plastik", kntg: "kantong", btl: "botol", klg: "kaleng",
  bks: "bungkus", bgks: "bungkus", dgg: "daging", spi: "sapi",
  ikn: "ikan", syr: "sayur", syur: "sayur", tmpe: "tempe", thu: "tahu",
  mntga: "mentega", mrg: "margarin", sbr: "sabun", dtj: "deterjen",
};

/** Kunci pencocokan nama: huruf kecil, tanpa tanda baca, singkatan dibuka. */
export function normalizeItemName(name: string): string {
  return name.toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/).filter(Boolean)
    .map((w) => ABBREV[w] ?? w)
    .join(" ")
    .trim();
}

/** Nama tampilan saran dari singkatan struk ("MNYK GRG 1L" → "Minyak goreng 1l"). */
export function expandAbbreviations(name: string): string {
  const out = name.split(/\s+/).map((w) => {
    const hit = ABBREV[w.toLowerCase().replace(/[^a-z]/g, "")];
    return hit ?? w;
  }).join(" ");
  return out.charAt(0).toUpperCase() + out.slice(1);
}

export function detectOperational(name: string): OperationalKind {
  const n = ` ${normalizeItemName(name)} `;
  if (/\b(gas|elpiji|lpg|tabung)\b/.test(n)) return "gas";
  if (/\b(listrik|pln|token)\b/.test(n)) return "listrik";
  return null;
}

/** Sidik jari struk untuk peringatan dobel (supplier+tanggal+total+isi). */
export function strukFingerprint(p: {
  supplier: string; date: string | null; totalRupiah: number | null;
  lines: { name: string; qtyMilli: number; totalRupiah: number }[];
}): string {
  const body = p.lines
    .map((l) => `${normalizeItemName(l.name)}:${l.qtyMilli}:${l.totalRupiah}`)
    .sort().join("|");
  return [normalizeItemName(p.supplier), p.date ?? "", p.totalRupiah ?? "", body].join("#");
}

/* --------------------------- pencocokan item --------------------------- */

export interface MatchableItem { id: number; name: string }

/** Skor kemiripan nama 0..1 (token Dice + bonus awalan). */
export function nameSimilarity(a: string, b: string): number {
  const na = normalizeItemName(a), nb = normalizeItemName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = new Set(na.split(" ")), tb = new Set(nb.split(" "));
  let hit = 0;
  for (const t of ta) if (tb.has(t)) hit++;
  let score = (2 * hit) / (ta.size + tb.size);
  if (na.startsWith(nb) || nb.startsWith(na)) score = Math.max(score, 0.85);
  return score;
}

/** Item dikenal terbaik untuk nama struk, atau null. Alias (nama struk →
 *  item_id, diingat dari koreksi sebelumnya) menang atas kemiripan nama. */
export function matchItem<T extends MatchableItem>(
  name: string, items: T[], aliases: Record<string, number> = {},
): { item: T; score: number; viaAlias: boolean } | null {
  const key = normalizeItemName(name);
  const aliasId = aliases[key];
  if (aliasId != null) {
    const item = items.find((i) => i.id === aliasId);
    if (item) return { item, score: 1, viaAlias: true };
  }
  let best: { item: T; score: number; viaAlias: boolean } | null = null;
  for (const item of items) {
    const score = nameSimilarity(name, item.name);
    if (score >= 0.6 && (!best || score > best.score)) {
      best = { item, score, viaAlias: false };
    }
  }
  return best;
}

/* ------------------------------ parsing ------------------------------ */

const UNITS = [
  "kg", "gram", "gr", "g", "liter", "ltr", "l", "ml", "pcs", "pc", "porsi",
  "gelas", "bungkus", "bks", "butir", "ikat", "pack", "pak", "dus", "box",
  "karung", "sak", "botol", "kaleng", "lembar", "roll", "set", "buah", "bh",
];
const UNIT_RE = new RegExp(`^(${UNITS.join("|")})\\.?$`, "i");

const SKIP_RE = /terima kasih|selamat|datang|kasir|no\.?\s*(struk|nota|transaksi|trx)|^jl\.?\b|jalan\b|telp|telepon|^hp\b|www\.|http|harga.*(termasuk|sudah).*ppn|barang yang sudah dibeli|tidak dapat ditukar|^--+$|^==+$|^\*+$/i;
const TOTAL_RE = /^(grand\s*)?total\b|^jumlah\s*(bayar|belanja)?\s*[:.]?\s*(rp)?\s*[\d.,oOlI|]+$|^tagihan\b/i;
const SUBTOTAL_RE = /^sub\s*-?\s*total\b/i;
const DISCOUNT_RE = /^(diskon|potongan|hemat|discount)\b/i;
const TAX_RE = /^(ppn|pajak|tax)\b/i;
const PAY_RE = /^(tunai|cash|bayar|pembayaran|qris|debit|kredit|transfer|kembali|kembalian|change)\b/i;
const COUNT_RE = /^\d+\s*(item|barang|pcs)\s*$/i;

/** Token uang di akhir baris; mengembalikan [nominal, sisa baris]. */
function trailingMoney(line: string): [number, string] | null {
  const m = line.match(/(?:rp\.?\s*)?(\d[\d.,oOlI|]*\d|\d)\s*(?:,-)?\s*$/i);
  if (!m || m.index === undefined) return null;
  const amount = parseMoneyToken(m[1]);
  if (amount === null || amount <= 0) return null;
  // Angka polos kecil di akhir nama (mis. "Kopi 2") bukan harga.
  const hasSep = /[.,]/.test(m[1]) || /^rp/i.test(line.slice(m.index));
  if (!hasSep && amount < 500) return null;
  return [amount, line.slice(0, m.index).trim()];
}

function cleanName(s: string): string {
  return s.replace(/^[\s\-–—*•·:]+/, "").replace(/[\s\-–—*•·:@]+$/, "")
    .replace(/\s{2,}/g, " ").trim();
}

interface PartialLine {
  name: string; qtyMilli: number; unit: string | null;
  unitPriceRupiah: number | null; totalRupiah: number;
}

/** Uraikan sisa baris (tanpa total akhir) menjadi nama/qty/harga satuan. */
function parseItemBody(body: string, total: number): PartialLine | null {
  let rest = body.trim();
  let qtyMilli = 1000;
  let unit: string | null = null;
  let unitPrice: number | null = null;

  // "2 x Nama @17.500" / "Nama @17.500 x 2" — dicek sebelum pola qty x
  // harga supaya "@1.500 x 10" tidak terbaca qty 1,5 harga 10.
  let m: RegExpMatchArray | null = null;
  if (unitPrice === null) {
    m = rest.match(/^(\d+(?:[.,]\d+)?|\d+\/\d+)\s*[x×]\s*(.+?)\s*@\s*(?:rp\.?\s*)?([\d.,oOlI|]+)\s*$/i);
    if (m) {
      const q = parseQtyToken(m[1]); const p = parseMoneyToken(m[3]);
      if (q && p) { qtyMilli = q; unitPrice = p; rest = m[2]; }
    }
  }
  if (unitPrice === null) {
    m = rest.match(/^(.+?)\s*@\s*(?:rp\.?\s*)?([\d.,oOlI|]+)(?:\s*[x×]\s*(\d+(?:[.,]\d+)?))?\s*$/i);
    if (m) {
      const p = parseMoneyToken(m[2]);
      if (p) {
        unitPrice = p; rest = m[1];
        if (m[3]) qtyMilli = parseQtyToken(m[3]) ?? qtyMilli;
      }
    }
  }
  // "2 x 17.500" / "2x17.500" di akhir sisa → qty x harga satuan.
  if (unitPrice === null) {
    m = rest.match(/^(.*?)\s*(\d+(?:[.,]\d+)?|\d+\/\d+)\s*[x×]\s*(?:rp\.?\s*)?([\d.,oOlI|]+)\s*$/i);
    if (m) {
      const q = parseQtyToken(m[2]);
      const p = parseMoneyToken(m[3]);
      if (q && p && p >= 100) {
        qtyMilli = q; unitPrice = p; rest = m[1];
      }
    }
  }
  // Qty+satuan di akhir: "Beras 5 kg", "Minyak 2 liter", "Telur 1/2 kg",
  // atau qty saja: "Beras 5".
  if (unitPrice === null) {
    m = rest.match(/^(.+?)\s+(\d+(?:[.,]\d+)?|\d+\/\d+)\s*([a-zA-Z]+)?\.?\s*$/);
    if (m && (!m[3] || UNIT_RE.test(m[3]))) {
      const q = parseQtyToken(m[2]);
      if (q) {
        qtyMilli = q;
        unit = m[3] ? m[3].toLowerCase() : null;
        rest = m[1];
      }
    }
  }
  // Qty di awal: "2 Beras", "2x Beras", "2 kg Beras".
  if (qtyMilli === 1000 && unitPrice === null) {
    m = rest.match(/^(\d+(?:[.,]\d+)?|\d+\/\d+)\s*[x×]?\s+(?:([a-zA-Z]+)\.?\s+)?(.+)$/);
    if (m && (!m[2] || UNIT_RE.test(m[2]))) {
      const q = parseQtyToken(m[1]);
      if (q) {
        qtyMilli = q;
        unit = m[2] ? m[2].toLowerCase() : unit;
        rest = m[3];
      }
    }
  }
  // Satuan nempel di nama: "MNYK GRG 1L" → qty 1, satuan l (nama tetap utuh
  // untuk alias; satuan hanya petunjuk).
  if (!unit) {
    const um = rest.match(/\b(\d+(?:[.,]\d+)?)\s*(kg|liter|ltr|ml|l|gram|gr)\b/i);
    if (um) unit = um[2].toLowerCase();
  }

  const name = cleanName(rest);
  if (name.length < 2 || !/[a-zA-Z]/.test(name)) return null;
  if (TOTAL_RE.test(name) || SUBTOTAL_RE.test(name) || PAY_RE.test(name)) return null;
  // Bila qty x harga satuan tidak cocok dengan total tercetak, percaya
  // total tercetak (itu yang dibayar); harga satuan jadi petunjuk saja.
  return { name, qtyMilli, unit, unitPriceRupiah: unitPrice, totalRupiah: total };
}

function parseDateLine(line: string): string | null {
  let m = line.match(/\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})\b/);
  if (m) {
    const d = +m[1], mo = +m[2];
    let y = +m[3]; if (y < 100) y += 2000;
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  m = line.match(/\b(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\b/);
  if (m) {
    const mo = MONTHS[m[2].toLowerCase()];
    const d = +m[1];
    if (mo && d >= 1 && d <= 31) {
      return `${m[3]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  return null;
}

export function parseStruk(rawText: string): StrukParse {
  const rawLines = rawText.split(/\r?\n/)
    .map((l) => l.replace(/[|]/g, " ").replace(/\s{2,}/g, " ").trim())
    .filter(Boolean);
  const lines: StrukLine[] = [];
  const warnings: string[] = [];
  let supplier = "";
  let date: string | null = null;
  let total: number | null = null;
  let subtotal: number | null = null;
  let discount = 0;
  let tax = 0;
  // Nama item yang menunggu baris qty x harga di bawahnya (struk thermal).
  let pendingName = "";

  for (const raw of rawLines) {
    const foundDate = parseDateLine(raw);
    if (foundDate && !date) date = foundDate;

    if (SKIP_RE.test(raw) || COUNT_RE.test(raw)) { pendingName = ""; continue; }

    const money = trailingMoney(raw);
    const isSummary = TOTAL_RE.test(raw) || SUBTOTAL_RE.test(raw)
      || DISCOUNT_RE.test(raw) || TAX_RE.test(raw) || PAY_RE.test(raw);
    if (isSummary) {
      pendingName = "";
      if (money) {
        if (SUBTOTAL_RE.test(raw)) subtotal = money[0];
        else if (DISCOUNT_RE.test(raw)) discount = money[0];
        else if (TAX_RE.test(raw)) tax = money[0];
        else if (TOTAL_RE.test(raw)) total = money[0];
      }
      continue;
    }
    // Baris tanggal/jam murni bukan item (termasuk "17 Desember 2026"
    // yang angka tahunnya mirip harga).
    if (foundDate) {
      const rest = raw
        .replace(/\b\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}\b/, "")
        .replace(/\b\d{1,2}\s+[A-Za-z]+\s+\d{4}\b/, "")
        .replace(/\b\d{1,2}[:.]\d{2}([:.]\d{2})?\b/, "")
        .replace(/[^a-zA-Z]/g, "");
      if (rest.length < 3) { pendingName = ""; continue; }
    }
    if (/^\d{1,2}[:.]\d{2}([:.]\d{2})?$/.test(raw)) continue;

    if (!money) {
      // Calon nama supplier (baris awal) atau nama item dua tingkat.
      if (!supplier && lines.length === 0 && /[a-zA-Z]{3,}/.test(raw)
          && !foundDate) {
        supplier = cleanName(raw);
      } else if (/[a-zA-Z]{2,}/.test(raw) && raw.length <= 48) {
        pendingName = cleanName(raw);
      }
      continue;
    }

    const [amount, body] = money;
    // Baris "2 x 17.500 35.000" tanpa nama → pakai nama pending di atasnya.
    const qtyOnly = body.match(/^(\d+(?:[.,]\d+)?|\d+\/\d+)\s*[x×]\s*(?:rp\.?\s*)?([\d.,oOlI|]+)$/i);
    if (qtyOnly && pendingName) {
      const q = parseQtyToken(qtyOnly[1]);
      const p = parseMoneyToken(qtyOnly[2]);
      if (q && p) {
        lines.push({
          raw: `${pendingName} ${raw}`, name: pendingName, qtyMilli: q,
          unit: null, unitPriceRupiah: p, totalRupiah: amount,
          operational: detectOperational(pendingName),
        });
        pendingName = "";
        continue;
      }
    }
    // "2 x 5.000" saja (tanpa total tercetak) di bawah nama pending.
    const qtyPriceOnly = raw.match(/^(\d+(?:[.,]\d+)?|\d+\/\d+)\s*[x×]\s*(?:rp\.?\s*)?([\d.,oOlI|]+)$/i);
    if (qtyPriceOnly && pendingName) {
      const q = parseQtyToken(qtyPriceOnly[1]);
      const p = parseMoneyToken(qtyPriceOnly[2]);
      if (q && p) {
        lines.push({
          raw: `${pendingName} ${raw}`, name: pendingName, qtyMilli: q,
          unit: null, unitPriceRupiah: p,
          totalRupiah: Math.round((q / 1000) * p),
          operational: detectOperational(pendingName),
        });
        pendingName = "";
        continue;
      }
    }
    // "Gula 2 x 5.000" tanpa total tercetak: total = qty x harga satuan.
    const noTotal = body.match(/^(.+?)\s+(\d+(?:[.,]\d+)?|\d+\/\d+)\s*[x×]\s*$/i);
    if (noTotal) {
      const q = parseQtyToken(noTotal[2]);
      const name = cleanName(noTotal[1]);
      if (q && name.length >= 2 && /[a-zA-Z]/.test(name)) {
        lines.push({
          raw, name, qtyMilli: q, unit: null, unitPriceRupiah: amount,
          totalRupiah: Math.round((q / 1000) * amount),
          operational: detectOperational(name),
        });
        pendingName = "";
        continue;
      }
    }
    const parsed = parseItemBody(body, amount);
    if (parsed) {
      lines.push({ raw, ...parsed, operational: detectOperational(parsed.name) });
      pendingName = "";
    } else if (!supplier && lines.length === 0) {
      supplier = cleanName(body) || supplier;
    }
  }

  if (lines.length === 0) warnings.push("Tidak ada baris item terbaca — isi manual di layar cek.");
  const sum = lines.reduce((s, l) => s + l.totalRupiah, 0);
  if (total !== null && lines.length > 0 && Math.abs(sum - discount + tax - total) > 0) {
    warnings.push("Jumlah baris tidak sama dengan total tercetak — periksa lagi.");
  }
  return {
    supplier, date, lines, totalRupiah: total,
    subtotalRupiah: subtotal, discountRupiah: discount, taxRupiah: tax,
    rawText, warnings,
  };
}
