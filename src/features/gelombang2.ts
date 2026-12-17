import {
  api, errMsg, itemKind,
  type BusinessTemplate as CoreTemplate, type Item,
} from "../lib/api";
import { normalizeItemName, strukFingerprint } from "./struk-parser";

/** Lapisan data S10+S11 untuk UI — memakai kontrak core nyata di
 *  lib/api.ts (anak core, batch yang sama):
 *    api.receipt.{matchByName,suggestMatches,linkAlias,listAliases,
 *      linkBarcode,savePhoto,listPhotos,photoStats,cleanupOldPhotos,
 *      checkDuplicate,savePurchase}
 *    api.templates.{list,apply}        api.importCsv.{preview,import,example}
 *    api.pricing.{suggestions,targetMarginBp,setTargetMarginBp,
 *      snooze,dismiss,clearSnooze}
 *    api.shopping.{suggestions,setPlan,getPlan,setChecked,
 *      clearChecked,listText}
 *    api.notifications.{generate,list,unreadCount,markRead,markAllRead}
 *    api.diagnostics.{storageStats,info,logs,exportLog,log}
 *    api.bon.{limitMode,setLimitMode,reminder}
 *  Template/CSV/saran lokal di file ini hanya fallback pratinjau bila
 *  daftar core gagal dimuat; simpan/import/apply selalu lewat core. */

/* ------------------------- settings JSON ------------------------- */

export async function getSettingJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await api.settings.get(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch { return fallback; }
}
export async function setSettingJson(key: string, value: unknown): Promise<void> {
  await api.settings.set(key, JSON.stringify(value)).catch(() => { /* preferensi saja */ });
}

/* --------------------------- alias struk --------------------------- */

export async function loadAliases(): Promise<Record<string, number>> {
  const rows = await api.receipt.listAliases().catch(() => []);
  return Object.fromEntries(rows.map((r) => [r.normalized_alias, r.item_id]));
}
export async function saveAlias(
  alias: string, itemId: number, supplierName?: string | null,
): Promise<void> {
  await api.receipt.linkAlias(itemId, alias, supplierName ?? null);
}

/* --------------------- struk dobel + simpan --------------------- */

export interface DuplicateHit {
  transactionId: number | null;
  supplier: string;
  date: string;
  totalRupiah: number;
  similarity: number;
  reasons: string[];
}

export interface StrukSaveLine {
  itemId: number; name: string; qtyMilli: number; totalRupiah: number;
  alias?: string | null;
}
export interface StrukSaveInput {
  lines: StrukSaveLine[];
  operationalLines: { name: string; kind: "gas" | "listrik"; totalRupiah: number }[];
  supplierName: string;
  date: string | null;
  totalRupiah: number;
  payLater: boolean;
  note: string;
  photoBase64: string | null;
  forceDuplicate: boolean;
  idempotencyKey: string;
}

const receiptLines = (lines: StrukSaveLine[]) => lines.map((l) => ({
  item_id: l.itemId, qty_milli: l.qtyMilli,
  total_cost_rupiah: l.totalRupiah, alias: l.alias ?? null,
}));

/** Cek struk dobel lewat core (foto hash + sidik jari + supplier/tanggal/
 *  total/kemiripan baris). Total sama saja tidak memicu peringatan. */
export async function checkDuplicate(input: StrukSaveInput): Promise<DuplicateHit | null> {
  const check = await api.receipt.checkDuplicate({
    photo_base64: input.photoBase64,
    supplier_name: input.supplierName || null,
    receipt_date: input.date,
    total_rupiah: input.totalRupiah,
    lines: receiptLines(input.lines),
    operational_total_rupiah:
      input.operationalLines.reduce((sum, o) => sum + o.totalRupiah, 0),
  });
  if (!check.is_suspect || check.matches.length === 0) return null;
  const m = check.matches[0];
  return {
    transactionId: m.transaction_id,
    supplier: m.supplier_name ?? input.supplierName,
    date: m.receipt_date ?? m.created_at.slice(0, 10),
    totalRupiah: m.total_rupiah,
    similarity: m.score_bp / 10_000,
    reasons: m.reasons,
  };
}

/** Simpan atomik lewat core: baris stok + gas/listrik ke Kas + foto +
 *  alias + sidik jari dalam satu transaksi, idempotency anti dobel-ketuk.
 *  Tanpa forceDuplicate, core menolak struk dobel (STRUK_DOBEL). */
export async function saveStruk(
  input: StrukSaveInput,
): Promise<{ transactionId: number | null }> {
  const r = await api.receipt.savePurchase({
    lines: receiptLines(input.lines),
    operational_lines: input.operationalLines.map((o) => ({
      category_name: o.kind === "gas" ? "Gas" : "Listrik",
      amount_rupiah: o.totalRupiah, note: o.name,
    })),
    pay_later: input.payLater,
    supplier_name: input.supplierName || null,
    receipt_date: input.date,
    note: input.note || null,
    photo_base64: input.photoBase64,
    force_duplicate: input.forceDuplicate,
    duplicate_reason: input.forceDuplicate
      ? "pengguna memilih Tetap Simpan di layar cek" : null,
    idempotency_key: input.idempotencyKey,
  });
  return { transactionId: r.transaction_id };
}

export { strukFingerprint };

/* ------------------------- template usaha ------------------------- */

export interface TemplateItem {
  name: string; kind: "bahan" | "kemasan" | "menu"; unit: string;
  sellPriceRupiah: number; minStockMilli: number;
}
export interface BusinessTemplate {
  id: string; label: string; hint: string; items: TemplateItem[];
  /** Resep contoh: nama menu → [nama bahan, qtyMilli per yield]. */
  recipes: { menu: string; yieldMilli: number; lines: [string, number][] }[];
}

const T = (name: string, kind: TemplateItem["kind"], unit: string,
  sellPriceRupiah = 0, minStockMilli = 0): TemplateItem =>
  ({ name, kind, unit, sellPriceRupiah, minStockMilli });

export const LOCAL_TEMPLATES: BusinessTemplate[] = [
  {
    id: "warung-makan", label: "Warung makan",
    hint: "Nasi, lauk, es teh — bahan dapur + kemasan",
    items: [
      T("Beras", "bahan", "kg", 0, 5000), T("Minyak goreng", "bahan", "liter", 0, 2000),
      T("Ayam", "bahan", "kg", 0, 2000), T("Telur", "bahan", "kg", 0, 1000),
      T("Bawang merah", "bahan", "kg", 0, 1000), T("Cabai", "bahan", "kg", 0, 500),
      T("Kotak nasi", "kemasan", "pcs", 0, 20000), T("Plastik kantong", "kemasan", "pcs", 0, 50000),
      T("Nasi Ayam Geprek", "menu", "porsi", 15000), T("Nasi Telur", "menu", "porsi", 10000),
      T("Es Teh", "menu", "gelas", 5000),
    ],
    recipes: [
      { menu: "Nasi Ayam Geprek", yieldMilli: 1000, lines: [["Beras", 150], ["Ayam", 120], ["Minyak goreng", 30], ["Kotak nasi", 1000]] },
      { menu: "Nasi Telur", yieldMilli: 1000, lines: [["Beras", 150], ["Telur", 60], ["Kotak nasi", 1000]] },
    ],
  },
  {
    id: "kedai-kopi", label: "Kedai kopi & minuman",
    hint: "Kopi, susu, cup — menu minuman siap jual",
    items: [
      T("Biji kopi", "bahan", "kg", 0, 1000), T("Susu UHT", "bahan", "liter", 0, 3000),
      T("Gula pasir", "bahan", "kg", 0, 1000), T("Sirup gula aren", "bahan", "liter", 0, 1000),
      T("Es batu", "bahan", "kg", 0, 5000), T("Cup plastik", "kemasan", "pcs", 0, 50000),
      T("Sedotan", "kemasan", "pcs", 0, 50000),
      T("Kopi Susu Aren", "menu", "gelas", 18000), T("Americano", "menu", "gelas", 15000),
      T("Es Teh Manis", "menu", "gelas", 8000),
    ],
    recipes: [
      { menu: "Kopi Susu Aren", yieldMilli: 1000, lines: [["Biji kopi", 18], ["Susu UHT", 120], ["Sirup gula aren", 20], ["Cup plastik", 1000]] },
    ],
  },
  {
    id: "toko-kelontong", label: "Toko kelontong",
    hint: "Sembako + kebutuhan harian siap jual",
    items: [
      T("Beras", "menu", "kg", 14000, 10000), T("Minyak goreng", "menu", "liter", 18000, 5000),
      T("Gula pasir", "menu", "kg", 17000, 5000), T("Telur", "menu", "kg", 28000, 3000),
      T("Mie instan", "menu", "pcs", 3500, 40000), T("Kopi sachet", "menu", "pcs", 2000, 50000),
      T("Sabun mandi", "menu", "pcs", 5000, 20000), T("Deterjen", "menu", "pcs", 6000, 20000),
      T("Plastik kantong", "kemasan", "pcs", 0, 50000),
    ],
    recipes: [],
  },
  {
    id: "jajanan-snack", label: "Jajanan & snack",
    hint: "Gorengan/snack — tepung, minyak, kemasan kertas",
    items: [
      T("Tepung terigu", "bahan", "kg", 0, 3000), T("Minyak goreng", "bahan", "liter", 0, 3000),
      T("Pisang", "bahan", "kg", 0, 2000), T("Singkong", "bahan", "kg", 0, 2000),
      T("Gula pasir", "bahan", "kg", 0, 1000), T("Kertas bungkus", "kemasan", "lembar", 0, 50000),
      T("Pisang Goreng", "menu", "pcs", 2000), T("Singkong Goreng", "menu", "pcs", 2000),
      T("Es Teh", "menu", "gelas", 5000),
    ],
    recipes: [
      { menu: "Pisang Goreng", yieldMilli: 10000, lines: [["Pisang", 1000], ["Tepung terigu", 250], ["Minyak goreng", 100]] },
    ],
  },
  {
    id: "katering", label: "Katering",
    hint: "Paket nasi box — bahan porsi besar + box",
    items: [
      T("Beras", "bahan", "kg", 0, 10000), T("Ayam", "bahan", "kg", 0, 5000),
      T("Telur", "bahan", "kg", 0, 2000), T("Sayur campur", "bahan", "kg", 0, 2000),
      T("Bumbu dapur", "bahan", "paket", 0, 5000), T("Kotak nasi", "kemasan", "pcs", 0, 100000),
      T("Sendok plastik", "kemasan", "pcs", 0, 100000),
      T("Nasi Box Ayam", "menu", "box", 25000), T("Nasi Box Telur", "menu", "box", 20000),
    ],
    recipes: [
      { menu: "Nasi Box Ayam", yieldMilli: 1000, lines: [["Beras", 150], ["Ayam", 120], ["Sayur campur", 80], ["Kotak nasi", 1000], ["Sendok plastik", 1000]] },
    ],
  },
  {
    id: "laundry-jasa", label: "Laundry & jasa",
    hint: "Layanan per kg/pcs + bahan cuci",
    items: [
      T("Deterjen", "bahan", "liter", 0, 2000), T("Pewangi", "bahan", "liter", 0, 1000),
      T("Plastik laundry", "kemasan", "pcs", 0, 50000),
      T("Cuci Kering Lipat", "menu", "kg", 7000), T("Cuci Setrika", "menu", "kg", 10000),
      T("Setrika Saja", "menu", "kg", 5000),
    ],
    recipes: [],
  },
  {
    id: "lainnya", label: "Lainnya (mulai kosong)",
    hint: "Tanpa item awal — isi sendiri dari Stok",
    items: [], recipes: [],
  },
];

/** Daftar template dari core (7 jenis usaha); fallback data lokal bila
 *  core gagal dimuat. Bentuk dinormalkan ke TemplateItem UI. */
export async function loadTemplates(): Promise<BusinessTemplate[]> {
  try {
    const rows: CoreTemplate[] = await api.templates.list();
    if (rows.length > 0) {
      return rows.map((t) => ({
        id: t.id, label: t.name, hint: t.description,
        items: t.items.map((i) => ({
          name: i.name,
          kind: (["bahan", "kemasan", "menu"].includes(i.kind)
            ? i.kind : "menu") as TemplateItem["kind"],
          unit: i.unit, sellPriceRupiah: i.sell_price_rupiah,
          minStockMilli: i.min_stock_milli,
        })),
        recipes: [],
      }));
    }
  } catch { /* fallback lokal */ }
  return LOCAL_TEMPLATES;
}

/** Terapkan template ke profil BARU lewat core (menolak bila data sudah
 *  ada). Subset pilihan (included < semua) dibuat lokal per item. */
export async function applyTemplate(
  template: BusinessTemplate, includedNames: Set<string>,
): Promise<{ created: number; skipped: number }> {
  if (includedNames.size >= template.items.length && template.items.length > 0) {
    try {
      const r = await api.templates.apply(template.id);
      return { created: r.created_count, skipped: 0 };
    } catch (e) {
      // Template lokal (core gagal dimuat) atau usaha tidak kosong:
      // yang kedua harus tetap gagal jujur, yang pertama jatuh ke lokal.
      if (!/tidak dikenal|unknown/i.test(errMsg(e))) throw e;
    }
  }
  const existing = await api.items.list(true).catch(() => [] as Item[]);
  const byName = new Map(existing.map((i) => [normalizeItemName(i.name), i]));
  let created = 0, skipped = 0;
  for (const t of template.items) {
    if (!includedNames.has(t.name)) { skipped++; continue; }
    if (byName.has(normalizeItemName(t.name))) { skipped++; continue; }
    const item = await api.items.createFull({
      name: t.name, kind: t.kind, unit: t.unit,
      sellPriceRupiah: t.sellPriceRupiah, minStockMilli: t.minStockMilli,
      openingStockMilli: 0, openingCostRupiah: 0,
    });
    byName.set(normalizeItemName(t.name), item);
    created++;
  }
  for (const r of template.recipes) {
    const menu = byName.get(normalizeItemName(r.menu));
    if (!menu || !includedNames.has(r.menu)) continue;
    const lines = r.lines
      .map(([name, qty]) => ({ item: byName.get(normalizeItemName(name)), qty }))
      .filter((l) => l.item);
    if (lines.length !== r.lines.length) continue;
    await api.recipes.set(menu.id, r.yieldMilli,
      lines.map((l) => ({ item_id: l.item!.id, qty_milli: l.qty }))).catch(() => { /* resep contoh opsional */ });
  }
  return { created, skipped };
}

/* --------------------------- import CSV --------------------------- */

export interface CsvRow {
  line: number; name: string; kind: string; unit: string;
  sellPriceRupiah: number; openingStockMilli: number;
  openingCostRupiah: number; minStockMilli: number; barcode: string | null;
  status: "valid" | "error" | "duplikat";
  message: string;
}

export const CSV_TEMPLATE = [
  "nama;jenis;satuan;harga_jual;stok_awal;nilai_stok_awal;stok_minimum;barcode",
  "Beras;bahan;kg;0;10;140000;5;",
  "Minyak goreng;bahan;liter;0;5;90000;2;",
  "Nasi Ayam Geprek;menu;porsi;15000;0;0;0;",
  "Kotak nasi;kemasan;pcs;0;100;80000;20;",
].join("\n") + "\n";

function splitCsvLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { out.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  out.push(cur.trim());
  return out;
}

const numId = (s: string): number => {
  const t = s.replace(/^rp\.?\s*/i, "").trim();
  if (!t) return 0;
  const cleaned = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)
    ? t.replace(/\./g, "").replace(",", ".")
    : t.replace(",", ".");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
};

const HEADER_ALIAS: Record<string, string> = {
  nama: "name", name: "name", item: "name", jenis: "kind", kind: "kind",
  kategori: "kind", satuan: "unit", unit: "unit",
  harga_jual: "sell", harga: "sell", sell_price: "sell",
  stok_awal: "stock", stok: "stock", opening_stock: "stock",
  biaya_stok_awal: "cost", nilai_stok_awal: "cost", biaya: "cost", modal_awal: "cost",
  ambang_menipis: "min", stok_minimum: "min", ambang: "min", min_stock: "min", barcode: "barcode",
};

/** Parse + validasi CSV terhadap item yang sudah ada. Duplikat = nama+jenis
 *  sama dengan item tercatat atau baris sebelumnya → import ulang file yang
 *  sama menambah 0 data. */
export function parseCsvImport(text: string, existing: Item[]): CsvRow[] {
  const rawLines = text.replace(/^\uFEFF/, "").split(/\r?\n/)
    .map((l, i) => ({ l, n: i + 1 })).filter(({ l }) => l.trim());
  if (rawLines.length === 0) return [];
  const first = rawLines[0].l;
  const delim = first.includes(";") ? ";" : first.includes("\t") ? "\t" : ",";
  const header = splitCsvLine(first, delim)
    .map((h) => HEADER_ALIAS[h.toLowerCase().replace(/\s+/g, "_")] ?? "");
  const hasHeader = header.includes("name");
  const col = (key: string, fallbackIdx: number) => {
    const i = header.indexOf(key);
    return hasHeader && i >= 0 ? i : fallbackIdx;
  };
  const idx = {
    name: col("name", 0), kind: col("kind", 1), unit: col("unit", 2),
    sell: col("sell", 3), stock: col("stock", 4), cost: col("cost", 5),
    min: col("min", 6), barcode: col("barcode", 7),
  };
  const seen = new Set(existing.map((i) => `${normalizeItemName(i.name)}|${itemKind(i.kind)}`));
  const rows: CsvRow[] = [];
  for (const { l, n } of rawLines.slice(hasHeader ? 1 : 0)) {
    const cells = splitCsvLine(l, delim);
    const get = (i: number) => cells[i] ?? "";
    const name = get(idx.name);
    const kindRaw = get(idx.kind).toLowerCase();
    const kind = ["bahan", "kemasan", "menu"].includes(kindRaw) ? kindRaw : "";
    const unit = get(idx.unit).toLowerCase();
    const sell = numId(get(idx.sell));
    const stock = numId(get(idx.stock));
    const cost = numId(get(idx.cost));
    const min = numId(get(idx.min));
    const base: CsvRow = {
      line: n, name, kind, unit,
      sellPriceRupiah: Math.round(sell) || 0,
      openingStockMilli: Math.round(stock * 1000) || 0,
      openingCostRupiah: Math.round(cost) || 0,
      minStockMilli: Math.round(min * 1000) || 0,
      barcode: get(idx.barcode) || null,
      status: "valid", message: "",
    };
    const problems: string[] = [];
    if (!name) problems.push("nama kosong");
    if (!kind) problems.push(`jenis "${kindRaw || "kosong"}" harus bahan/kemasan/menu`);
    if (!unit) problems.push("satuan kosong");
    if ([sell, stock, cost, min].some((v) => Number.isNaN(v) || v < 0)) {
      problems.push("angka tidak valid/negatif");
    }
    if (stock > 0 && !(cost > 0)) problems.push("stok awal > 0 tapi biaya stok awal kosong");
    if (problems.length) {
      rows.push({ ...base, status: "error", message: problems.join("; ") });
      continue;
    }
    const key = `${normalizeItemName(name)}|${kind}`;
    if (seen.has(key)) {
      rows.push({ ...base, status: "duplikat", message: "sudah ada — dilewati" });
      continue;
    }
    seen.add(key);
    rows.push(base);
  }
  return rows;
}

/** Import lewat core dari teks CSV mentah (idempoten: duplikat dilewati). */
export async function importCsvText(csv: string): Promise<{
  imported: number; duplicates: number; errors: number;
}> {
  const r = await api.importCsv.import(csv);
  return {
    imported: r.imported_count,
    duplicates: r.duplicate_count,
    errors: r.error_count,
  };
}

export async function previewCsvText(csv: string): Promise<CsvRow[]> {
  const preview = await api.importCsv.preview(csv);
  return preview.rows.map((r) => ({
    line: r.row_number, name: r.name, kind: r.kind, unit: r.unit,
    sellPriceRupiah: r.sell_price_rupiah,
    openingStockMilli: r.opening_stock_milli,
    openingCostRupiah: r.opening_cost_rupiah,
    minStockMilli: r.min_stock_milli, barcode: r.barcode,
    status: (["valid", "error", "duplikat"].includes(r.status)
      ? r.status : "error") as CsvRow["status"],
    message: r.message,
  }));
}

/* --------------------------- saran harga --------------------------- */

export interface PriceSuggestion {
  item: Item;
  costRupiah: number;        // HPP / biaya per satuan
  biayaPerPcsRupiah: number; // insight biaya jalan (0 bila tidak ada)
  currentPriceRupiah: number;
  suggestedPriceRupiah: number;
  marginPct: number | null;  // margin saat ini atas harga jual
  status: "negatif" | "tipis" | "aman";
  actionNeeded: boolean;
  snoozed: boolean;
  dismissed: boolean;
  hppSource: string;
  suggestedLowRupiah: number | null;
  suggestedHighRupiah: number | null;
}

export const roundUp500 = (n: number) => Math.ceil(n / 500) * 500;

export function computeSuggestions(
  items: Item[], recipeCost: Map<number, number>,
  targetMarginPct: number, biayaPerPcsRupiah: number,
): PriceSuggestion[] {
  const out: PriceSuggestion[] = [];
  for (const item of items) {
    if (!item.active || itemKind(item.kind) !== "menu") continue;
    const cost = item.last_hpp_rupiah || recipeCost.get(item.id)
      || item.avg_cost_rupiah || 0;
    if (cost <= 0) continue;
    const totalCost = cost + biayaPerPcsRupiah;
    const margin = Math.min(90, Math.max(0, targetMarginPct)) / 100;
    const suggested = roundUp500(totalCost / (1 - margin));
    const price = item.sell_price_rupiah;
    const marginPct = price > 0 ? Math.round(((price - totalCost) / price) * 100) : null;
    const status = price > 0 && price < totalCost ? "negatif"
      : marginPct === null || marginPct < targetMarginPct ? "tipis" : "aman";
    out.push({
      item, costRupiah: cost, biayaPerPcsRupiah,
      currentPriceRupiah: price, suggestedPriceRupiah: suggested,
      marginPct, status,
      actionNeeded: status !== "aman", snoozed: false, dismissed: false,
      hppSource: "lokal", suggestedLowRupiah: null, suggestedHighRupiah: null,
    });
  }
  return out.sort((a, b) =>
    (a.status === "negatif" ? 0 : a.status === "tipis" ? 1 : 2)
    - (b.status === "negatif" ? 0 : b.status === "tipis" ? 1 : 2));
}

export interface SaranPrefs {
  targetMarginPct: number;
  dismissed: Record<string, string | null>;
}
export const loadSaranPrefs = async (): Promise<SaranPrefs> => ({
  targetMarginPct: Math.round((await api.pricing.targetMarginBp().catch(() => 5500)) / 100),
  dismissed: {},
});
export const saveSaranPrefs = async (p: SaranPrefs): Promise<void> => {
  await api.pricing.setTargetMarginBp(p.targetMarginPct * 100);
};

/** Saran dari core (HPP resep/batch/rata-rata, status rugi/tipis/sehat,
 *  snooze/dismiss tercatat). biaya jalan per pcs tidak ditambah di sini:
 *  core memakai HPP murni; insight biaya jalan ada di Laporan. */
export async function loadSuggestions(): Promise<{
  suggestions: PriceSuggestion[]; prefs: SaranPrefs;
}> {
  const [rows, prefs, items] = await Promise.all([
    api.pricing.suggestions(), loadSaranPrefs(), api.items.list(true),
  ]);
  const byId = new Map(items.map((i) => [i.id, i]));
  const suggestions: PriceSuggestion[] = [];
  for (const r of rows) {
    const item = byId.get(r.item_id);
    if (!item || r.status === "tanpa_hpp") continue;
    suggestions.push({
      item, costRupiah: r.hpp_rupiah, biayaPerPcsRupiah: 0,
      currentPriceRupiah: r.sell_price_rupiah,
      suggestedPriceRupiah: r.suggested_price_rupiah ?? r.sell_price_rupiah,
      marginPct: r.margin_bp === null ? null : Math.round(r.margin_bp / 100),
      status: r.status === "rugi" ? "negatif"
        : r.status === "sehat" ? "aman" : "tipis",
      actionNeeded: r.action_needed,
      snoozed: r.snoozed, dismissed: r.dismissed,
      hppSource: r.hpp_source,
      suggestedLowRupiah: r.suggested_low_rupiah,
      suggestedHighRupiah: r.suggested_high_rupiah,
    });
  }
  return { suggestions, prefs };
}

export const saranVisible = (s: PriceSuggestion, _prefs: SaranPrefs) =>
  s.actionNeeded;

/* --------------------------- notifikasi --------------------------- */

export type NotifTarget =
  | "stok" | "kas" | "kasir" | "beranda" | "daftar-belanja"
  | "saran-harga" | "backup";
export interface AppNotification {
  id: number; kind: string; title: string; body: string;
  date: string; // YYYY-MM-DD
  target: NotifTarget; tone: "rose" | "amber" | "emerald" | "slate";
  read: boolean;
}

const mapTarget = (screen: string | null): NotifTarget =>
  screen === "stok" ? "daftar-belanja"
    : screen === "harga" ? "saran-harga"
    : screen === "backup" ? "backup"
    : screen === "kas" ? "kas"
    : screen === "kasir" ? "kasir"
    : "beranda";

/** Notifikasi core: generate (stok/margin/backup/ringkasan, dedupe) lalu
 *  list. Status baca tercatat di core. */
export async function loadNotifications(): Promise<AppNotification[]> {
  const list = await api.notifications.generate()
    .catch(() => api.notifications.list(100));
  return list.notifications.map((n) => ({
    id: n.id, kind: n.kind, title: n.title, body: n.body ?? "",
    date: n.created_at.slice(0, 10),
    target: mapTarget(n.target_screen),
    tone: n.severity === "penting" ? "rose"
      : n.severity === "peringatan" ? "amber"
      : n.severity === "info" ? "emerald" : "slate",
    read: n.read,
  }));
}

export async function markNotificationsRead(ids: number[]): Promise<void> {
  for (const id of ids) await api.notifications.markRead(id);
}
export async function markAllNotificationsRead(
  _all: AppNotification[],
): Promise<void> {
  await api.notifications.markAllRead();
}

/* --------------------- penyimpanan & diagnostik --------------------- */

export interface StorageInfo {
  photoCount: number; photoBytes: number;
  dbBytes: number | null;
  source: string;
}
export async function coreStorageInfo(): Promise<StorageInfo | null> {
  try {
    const stats = await api.diagnostics.storageStats();
    return {
      photoCount: stats.photo.photo_count,
      photoBytes: stats.photo.total_bytes,
      dbBytes: stats.database_bytes,
      source: `database lokal · ${stats.item_count} item · ${stats.transaction_count} transaksi · backup ${stats.backup_count}`,
    };
  } catch { return null; }
}
export async function coreCleanupPhotos(olderThanDays: number): Promise<number | null> {
  try {
    if (olderThanDays === 0) {
      // Semua foto: hapus satu per satu (cleanup core berbasis umur).
      const photos = await api.receipt.listPhotos(500);
      let deleted = 0;
      for (const photo of photos) {
        const r = await api.receipt.deletePhoto(photo.id);
        deleted += r.deleted_count;
      }
      return deleted;
    }
    const r = await api.receipt.cleanupOldPhotos(olderThanDays);
    return r.deleted_count;
  } catch { return null; }
}

/** Log diagnostik lokal (tanpa data usaha): hanya peristiwa UI + error. */
const LOG_KEY = "usahaku-diag-log-v1";
export function diagLog(event: string): void {
  try {
    const rows = JSON.parse(localStorage.getItem(LOG_KEY) ?? "[]") as string[];
    rows.push(`${new Date().toISOString()} ${event}`);
    localStorage.setItem(LOG_KEY, JSON.stringify(rows.slice(-200)));
  } catch { /* abaikan */ }
}
export function diagLogText(): string {
  try {
    const rows = JSON.parse(localStorage.getItem(LOG_KEY) ?? "[]") as string[];
    return rows.join("\n") || "(belum ada catatan)";
  } catch { return "(log tidak terbaca)"; }
}
