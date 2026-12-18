import { invoke } from "@tauri-apps/api/core";
import { isNative } from "./api";
import {
  parseQrisLocal, qrisDynamicLocal, type QrisInfo,
} from "./qris";
import type { PaperWidth } from "./printer";

/** S7+S9 data adapter (laporan/CSV, QRIS, logo, antrean cetak).
 *  Separate file from lib/api.ts so the S8 worker (auth/backup) and this
 *  worker never edit the same adapter. Together with api.ts / api-s8.ts
 *  these are the ONLY files that call Tauri invoke().
 *
 *  Native: thin commands over the Rust core (contract:
 *  /tmp/usahaku-s789-api.md — snake_case returns, camelCase args).
 *  Browser preview: localStorage mock, always labelled "pratinjau" in
 *  the UI. The report mock computes from the main preview ledger
 *  (usahaku-mock-v1) when it has real entries; while it is still empty
 *  it serves a deterministic EXAMPLE ledger (flagged `example: true`)
 *  whose penjualan/HPP/biaya/prive/piutang/tren/produk/insight/CSV all
 *  reconcile with each other, so the screens can be judged honestly.
 *  QRIS preview seeds the backend test vector (WARUNG MAKMUR); the
 *  print queue is a local list with example jobs. */

export type { QrisInfo };

/* ---------------- S7 types ---------------- */

export interface CategoryAmount { category_name: string; total_rupiah: number }
export interface ProductSales {
  item_id: number | null; name: string; qty_milli: number;
  omzet_rupiah: number; hpp_rupiah: number;
}
export interface InsightBiayaPerPcs {
  window_start: string; window_end: string;
  biaya_operasional_rupiah: number; pcs_terjual_milli: number;
  biaya_per_pcs_rupiah: number | null; catatan: string;
}
export interface Report {
  start_date: string; end_date: string; has_data: boolean;
  penjualan_rupiah: number; retur_rupiah: number;
  penjualan_bersih_rupiah: number; hpp_rupiah: number;
  untung_kotor_rupiah: number; pendapatan_lain_rupiah: number;
  biaya_operasional_rupiah: number; biaya_per_kategori: CategoryAmount[];
  untung_bersih_rupiah: number; prive_rupiah: number; modal_rupiah: number;
  piutang_rupiah: number; hutang_rupiah: number;
  saldo_rupiah: number; saldo_tunai_rupiah: number; saldo_qris_rupiah: number;
  tren_harian: { date: string; total_rupiah: number }[];
  produk_terlaris: ProductSales[];
  insight_biaya_per_pcs: InsightBiayaPerPcs;
  jumlah_transaksi: number;
  /** Frontend-only: true when the browser mock served example data. */
  example?: boolean;
}
export type ReportComponent =
  | "penjualan" | "retur" | "hpp" | "biaya" | "pendapatan"
  | "prive" | "modal" | "piutang" | "hutang";
export interface ReportTx {
  id: number; kind: string; total_rupiah: number; cogs_rupiah: number;
  category_name: string | null; customer_name: string | null;
  supplier_name: string | null; note: string | null; created_at: string;
}
export type CsvKind = "sales" | "purchases" | "cash" | "stock" | "receivables_payables";
export interface CsvFile { filename: string; content: string }

/* ---------------- S9 types ---------------- */

export interface QrisSettings {
  payload: string | null; merchant_name: string | null;
  merchant_city: string | null; enabled: boolean;
}
export interface QrisDynamic {
  payload: string; merchant_name: string | null; amount_rupiah: number;
}
export interface StoreLogo {
  width: number; height: number; gray_base64: string; show_on_receipt: boolean;
}
export interface ReceiptLine {
  name: string; qty_milli: number;
  unit_price_rupiah: number; amount_rupiah: number;
}
export interface Receipt {
  transaction_id: number | null;
  store_name: string; owner_name: string; created_at: string;
  lines: ReceiptLine[];
  subtotal_rupiah: number; discount_rupiah: number; total_rupiah: number;
  payments: { method: string; amount_rupiah: number }[];
  cash_received_rupiah: number; change_rupiah: number;
  customer_name: string | null;
  paper_width_mm: number; is_reprint: boolean; show_logo: boolean;
}
export interface PrintJob {
  id: number; transaction_id: number | null;
  kind: "struk" | "tes" | string;
  status: "pending" | "printed" | "failed" | string;
  attempts: number; paper_width_mm: number; is_reprint: boolean;
  last_error: string | null; receipt: Receipt;
  created_at: string; printed_at: string | null;
}

/* ---- native printer bridge (plugins/tauri-plugin-printer) ---- */

export interface BluetoothState {
  supported: boolean; enabled: boolean;
  /** Android <12: always true (no runtime permission). 12+: BLUETOOTH_CONNECT. */
  permission_granted: boolean; sdk_int: number;
}
export interface PairedDevice { name: string; address: string }
export interface PrintSendResult { bytes_written: number; address: string }

/** Backend QRIS test vector (core s789.rs STATIC_QRIS) — preview seed. */
export const EXAMPLE_QRIS_STATIC =
  "00020101021126660014ID.CO.QRIS.WWW011893600914312345678902151234567890123450303UMI5204541153033605502015802ID5913WARUNG MAKMUR6005JAMBI61053611162100106INV0016304DCFB";

/* ================================================================== */
/* Browser-preview mock                                               */
/* ================================================================== */

const S79_KEY = "usahaku-s79-mock-v1";
const MAIN_MOCK_KEY = "usahaku-mock-v1";

interface S79Store {
  qris: QrisSettings;
  logo: StoreLogo | null;
  queue: PrintJob[];
  seq: number;
  paper: PaperWidth;
  autoPrint: boolean;
  printerDevice: PairedDevice | null;
}

const dayStr = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (s: string, n: number) => {
  const [y, m, d] = s.split("-").map(Number);
  return dayStr(new Date(y, m - 1, d + n));
};
const nowLocal = () => {
  const d = new Date();
  return `${dayStr(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
};

function exampleReceipt(paper: number, total: number, isReprint = false): Receipt {
  return {
    transaction_id: 128, store_name: "Warung Makmur", owner_name: "Contoh Pratinjau",
    created_at: `${addDays(dayStr(new Date()), 0)}T09:15:00`,
    lines: [
      { name: "Nasi Ayam Geprek", qty_milli: 2000, unit_price_rupiah: 15000, amount_rupiah: 30000 },
      { name: "Es Teh Manis", qty_milli: 2000, unit_price_rupiah: 5000, amount_rupiah: 10000 },
      { name: "Kerupuk", qty_milli: 1000, unit_price_rupiah: 2000, amount_rupiah: 2000 },
    ],
    subtotal_rupiah: total, discount_rupiah: 0, total_rupiah: total,
    payments: [{ method: "tunai", amount_rupiah: total }],
    cash_received_rupiah: 50000, change_rupiah: 50000 - total,
    customer_name: null, paper_width_mm: paper, is_reprint: isReprint,
    show_logo: true,
  };
}

function seedStore(): S79Store {
  const today = dayStr(new Date());
  const job = (partial: Partial<PrintJob> & { id: number }): PrintJob => ({
    transaction_id: 128, kind: "struk", status: "pending", attempts: 0,
    paper_width_mm: 58, is_reprint: false, last_error: null,
    receipt: exampleReceipt(58, 42000),
    created_at: `${today}T09:15:00`, printed_at: null, ...partial,
  });
  return {
    qris: {
      payload: EXAMPLE_QRIS_STATIC, merchant_name: "WARUNG MAKMUR",
      merchant_city: "JAMBI", enabled: true,
    },
    logo: null,
    queue: [
      job({ id: 3, status: "pending", attempts: 0 }),
      job({
        id: 2, status: "failed", attempts: 1, transaction_id: 127,
        last_error: "Printer tidak terhubung (contoh pratinjau)",
        receipt: exampleReceipt(58, 42000),
        created_at: `${addDays(today, -1)}T16:40:00`,
      }),
      job({
        id: 1, kind: "tes", status: "printed", attempts: 1,
        transaction_id: null, printed_at: `${addDays(today, -1)}T08:02:00`,
        created_at: `${addDays(today, -1)}T08:02:00`,
        receipt: { ...exampleReceipt(58, 0), transaction_id: null, lines: [],
          payments: [], cash_received_rupiah: 0, change_rupiah: 0 },
      }),
    ],
    seq: 4, paper: 58, autoPrint: true, printerDevice: null,
  };
}

function loadStore(): S79Store {
  try {
    const raw = localStorage.getItem(S79_KEY);
    if (raw) return { ...seedStore(), ...(JSON.parse(raw) as Partial<S79Store>) };
  } catch { /* corrupted preview data -> reseed */ }
  const s = seedStore();
  saveStore(s);
  return s;
}
function saveStore(s: S79Store) { localStorage.setItem(S79_KEY, JSON.stringify(s)); }

/* ---- report dataset: real preview ledger or consistent example ---- */

interface DsLine {
  item_id: number | null; name: string; qty_milli: number;
  unit_price_rupiah: number; discount_rupiah: number; cogs_rupiah: number;
}
interface DsTx {
  id: number; kind: string; total_rupiah: number; cogs_rupiah: number;
  subtotal_rupiah: number; discount_rupiah: number;
  category_name: string | null; customer_name: string | null;
  supplier_name: string | null; note: string | null;
  created_at: string; day: string; lines: DsLine[];
  payments: { method: string; amount_rupiah: number }[];
}
interface DsCash { delta_rupiah: number; wallet: string; day: string;
  kind: string | null; category_name: string | null; note: string | null;
  created_at: string }
interface DsOpen { id: number; name: string | null; amount_rupiah: number;
  remaining_rupiah: number; due_date: string | null; status: string;
  transaction_id: number | null; created_at: string }
interface Dataset {
  example: boolean; txs: DsTx[]; cash: DsCash[];
  receivables: DsOpen[]; payables: DsOpen[];
  stock: { name: string; kind: string; unit: string; stock_milli: number;
    avg_cost_rupiah: number; sell_price_rupiah: number; active: boolean }[];
}

const localDayOf = (iso: string) => {
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : dayStr(d);
};

/** Read the main preview ledger (api.ts mock) without importing its
 *  internals. Returns null while it holds no real business entries. */
function realDataset(): Dataset | null {
  try {
    const raw = localStorage.getItem(MAIN_MOCK_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Record<string, unknown>;
    const txsRaw = (s.txs as Record<string, unknown>[] | undefined) ?? [];
    const meaningful = txsRaw.filter((t) =>
      t.status === "posted" && !["modal", "penyesuaian", "void"].includes(String(t.kind)));
    if (meaningful.length === 0) return null;
    const txs: DsTx[] = txsRaw
      .filter((t) => t.status === "posted")
      .map((t) => ({
        id: Number(t.id), kind: String(t.kind),
        total_rupiah: Number(t.total_rupiah ?? 0),
        cogs_rupiah: Number(t.cogs_rupiah ?? 0),
        subtotal_rupiah: Number(t.subtotal_rupiah ?? t.total_rupiah ?? 0),
        discount_rupiah: Number(t.discount_rupiah ?? 0),
        category_name: (t.category_name as string | null) ?? null,
        customer_name: (t.customer_name as string | null) ?? null,
        supplier_name: (t.supplier_name as string | null) ?? (t.supplier as string) ?? null,
        note: (t.note as string) || null,
        created_at: String(t.created_at), day: localDayOf(String(t.created_at)),
        lines: ((t.lines as Record<string, unknown>[] | undefined) ?? []).map((l) => ({
          item_id: (l.item_id as number | null) ?? null,
          name: String(l.item_name ?? ""),
          qty_milli: Number(l.qty_milli ?? 0),
          unit_price_rupiah: Number(l.unit_price_rupiah ?? 0),
          discount_rupiah: Number(l.discount_rupiah ?? 0),
          cogs_rupiah: Number(l.cogs_rupiah ?? 0),
        })),
        payments: ((t.payments as { method: string; amount_rupiah: number }[] | undefined) ?? []),
      }));
    const cash: DsCash[] = ((s.cash as Record<string, unknown>[] | undefined) ?? []).map((e) => ({
      delta_rupiah: Number(e.delta_rupiah ?? 0), wallet: String(e.wallet ?? "laci"),
      day: localDayOf(String(e.created_at)), kind: (e.kind as string | null) ?? null,
      category_name: (e.category_name as string | null) ?? null,
      note: (e.note as string | null) ?? (e.reason as string | null) ?? null,
      created_at: String(e.created_at),
    }));
    const open = (rows: Record<string, unknown>[] | undefined): DsOpen[] =>
      (rows ?? []).map((r) => ({
        id: Number(r.id),
        name: (r.customer_name as string | null) ?? (r.supplier_name as string | null) ?? null,
        amount_rupiah: Number(r.amount_rupiah ?? 0),
        remaining_rupiah: Number(r.remaining_rupiah ?? 0),
        due_date: (r.due_date as string | null) ?? null,
        status: String(r.status ?? "open"),
        transaction_id: (r.transaction_id as number | null) ?? null,
        created_at: String(r.created_at ?? ""),
      }));
    return {
      example: false, txs, cash,
      receivables: open(s.receivables as Record<string, unknown>[] | undefined),
      payables: open(s.payables as Record<string, unknown>[] | undefined),
      stock: ((s.items as Record<string, unknown>[] | undefined) ?? []).map((i) => ({
        name: String(i.name), kind: String(i.kind), unit: String(i.unit),
        stock_milli: Number(i.stock_milli ?? 0),
        avg_cost_rupiah: Number(i.avg_cost_rupiah ?? 0),
        sell_price_rupiah: Number(i.sell_price_rupiah ?? 0),
        active: Boolean(i.active),
      })),
    };
  } catch {
    return null;
  }
}

/** Deterministic example ledger anchored to today (last 30 days), so
 *  every period/drilldown/CSV reconciles and old periods are honestly
 *  empty. Numbers are plausible warung scale, never presented as the
 *  user's data (Report.example + UI badge). */
function exampleDataset(): Dataset {
  const today = dayStr(new Date());
  const products = [
    { id: 1, name: "Nasi Ayam Geprek", price: 15000, hpp: 8200 },
    { id: 2, name: "Es Teh Manis", price: 5000, hpp: 1800 },
    { id: 3, name: "Kopi Susu", price: 12000, hpp: 5400 },
    { id: 4, name: "Mie Goreng", price: 14000, hpp: 7600 },
    { id: 5, name: "Kerupuk", price: 2000, hpp: 900 },
  ];
  const txs: DsTx[] = [];
  const cash: DsCash[] = [];
  let id = 1;
  const push = (t: Omit<DsTx, "id" | "day" | "subtotal_rupiah" | "discount_rupiah">) => {
    const tx: DsTx = { ...t, id: id++, day: t.created_at.slice(0, 10),
      subtotal_rupiah: t.total_rupiah, discount_rupiah: 0 };
    txs.push(tx);
    return tx;
  };
  const addCash = (tx: DsTx, delta: number, wallet: string) => cash.push({
    delta_rupiah: delta, wallet, day: tx.day, kind: tx.kind,
    category_name: tx.category_name, note: tx.note, created_at: tx.created_at,
  });

  // Opening modal before the 30-day window: saldo exists, period clean.
  const opening = push({ kind: "modal", total_rupiah: 500000, cogs_rupiah: 0,
    category_name: null, customer_name: null, supplier_name: null,
    note: "Modal awal (contoh)", created_at: `${addDays(today, -35)}T08:00:00`,
    lines: [], payments: [] });
  addCash(opening, 500000, "laci");

  for (let d = 29; d >= 0; d--) {
    const day = addDays(today, -d);
    const dow = new Date(`${day}T12:00:00`).getDay();
    const weekend = dow === 0 || dow === 6 ? 6 : 0;
    const wave = ((29 - d) * 7) % 11;
    const qty = [
      16 + wave + weekend, 22 + wave + weekend, 7 + ((29 - d) % 5),
      9 + ((29 - d) * 3) % 7, 12 + wave,
    ];
    // Two sales a day (pagi/sore) splitting the day's quantities.
    for (const [part, time] of [[0, "11:30:00"], [1, "19:15:00"]] as const) {
      const lines: DsLine[] = products.map((p, i) => {
        const q = part === 0 ? Math.ceil(qty[i] * 0.6) : qty[i] - Math.ceil(qty[i] * 0.6);
        return { item_id: p.id, name: p.name, qty_milli: q * 1000,
          unit_price_rupiah: p.price, discount_rupiah: 0, cogs_rupiah: q * p.hpp };
      }).filter((l) => l.qty_milli > 0);
      const total = lines.reduce((s, l) => s + (l.qty_milli / 1000) * l.unit_price_rupiah, 0);
      const cogs = lines.reduce((s, l) => s + l.cogs_rupiah, 0);
      const qris = Math.round(total * 0.3 / 500) * 500;
      const tx = push({ kind: "penjualan", total_rupiah: total, cogs_rupiah: cogs,
        category_name: null, customer_name: null, supplier_name: null, note: null,
        created_at: `${day}T${time}`, lines,
        payments: [{ method: "tunai", amount_rupiah: total - qris },
          { method: "qris", amount_rupiah: qris }] });
      addCash(tx, total - qris, "laci");
      addCash(tx, qris, "qris");
    }
    const extra = (
      kind: string, total: number, category: string | null, note: string,
      delta: number, supplier: string | null = null,
    ) => {
      const tx = push({ kind, total_rupiah: total, cogs_rupiah: 0,
        category_name: category, customer_name: null, supplier_name: supplier,
        note, created_at: `${day}T10:00:00`, lines: [], payments: [] });
      if (delta !== 0) addCash(tx, delta, "laci");
      return tx;
    };
    if (d === 27 || d === 13 || d === 2) extra("biaya", 44000, "Gas", "Isi ulang 2 tabung gas 3 kg (contoh)", -44000);
    if (d === 20) extra("biaya", 185000, "Listrik", "Token listrik (contoh)", -185000);
    if (d === 9 || d === 4) extra("biaya", 30000, "Transport", "Bensin belanja pasar (contoh)", -30000);
    if (d === 15) extra("biaya", 100000, "Pulsa & Internet", "Paket internet kasir (contoh)", -100000);
    if (d === 11) extra("pendapatan", 150000, "Lainnya", "Titip jual kue tetangga (contoh)", 150000);
    if (d === 3) extra("pendapatan", 75000, "Lainnya", "Titip jual kue tetangga (contoh)", 75000);
    if (d === 21) extra("prive", 150000, null, "Ambil pribadi (contoh)", -150000);
    if (d === 7) extra("prive", 200000, null, "Ambil pribadi (contoh)", -200000);
    if (d === 12) extra("modal", 500000, null, "Tambah modal (contoh)", 500000);
    if (d === 26 || d === 19 || d === 12 || d === 5) {
      extra("belanja", 2850000, null, "Belanja bahan seminggu (contoh)", -2850000, "Pasar Jambi (contoh)");
    }
    if (d === 17 || d === 5) {
      const p = products[0];
      const tx = push({ kind: "retur", total_rupiah: p.price, cogs_rupiah: p.hpp,
        category_name: null, customer_name: null, supplier_name: null,
        note: "Retur 1 porsi (contoh)", created_at: `${day}T13:00:00`,
        lines: [{ item_id: p.id, name: p.name, qty_milli: 1000,
          unit_price_rupiah: p.price, discount_rupiah: 0, cogs_rupiah: p.hpp }],
        payments: [{ method: "tunai", amount_rupiah: p.price }] });
      addCash(tx, -p.price, "laci");
    }
  }

  return {
    example: true, txs, cash,
    receivables: [
      { id: 1, name: "Bu Sari (contoh)", amount_rupiah: 85000, remaining_rupiah: 85000,
        due_date: addDays(today, 3), status: "open", transaction_id: null,
        created_at: `${addDays(today, -2)}T12:00:00` },
      { id: 2, name: "Pak Dedi (contoh)", amount_rupiah: 60000, remaining_rupiah: 45000,
        due_date: addDays(today, 6), status: "open", transaction_id: null,
        created_at: `${addDays(today, -4)}T12:00:00` },
    ],
    payables: [
      { id: 1, name: "Toko Berkah (contoh)", amount_rupiah: 320000,
        remaining_rupiah: 320000, due_date: addDays(today, 5), status: "open",
        transaction_id: null, created_at: `${addDays(today, -3)}T09:00:00` },
    ],
    stock: [
      { name: "Ayam potong", kind: "bahan", unit: "kg", stock_milli: 8500, avg_cost_rupiah: 38000, sell_price_rupiah: 0, active: true },
      { name: "Beras", kind: "bahan", unit: "kg", stock_milli: 25000, avg_cost_rupiah: 13500, sell_price_rupiah: 0, active: true },
      { name: "Kotak nasi", kind: "kemasan", unit: "pcs", stock_milli: 140000, avg_cost_rupiah: 650, sell_price_rupiah: 0, active: true },
      ...products.map((p) => ({ name: p.name, kind: "menu", unit: "porsi",
        stock_milli: 0, avg_cost_rupiah: p.hpp, sell_price_rupiah: p.price, active: true })),
    ],
  };
}

const dataset = (): Dataset => realDataset() ?? exampleDataset();

/* ---- report computation (mirrors core report()) ---- */

const inPeriod = (t: DsTx, start: string, end: string) =>
  t.day >= start && t.day <= end;
const sumKind = (txs: DsTx[], kind: string, col: "total_rupiah" | "cogs_rupiah") =>
  txs.filter((t) => t.kind === kind).reduce((s, t) => s + t[col], 0);

function computeReport(ds: Dataset, start: string, end: string): Report {
  const period = ds.txs.filter((t) => inPeriod(t, start, end));
  const penjualan = sumKind(period, "penjualan", "total_rupiah");
  const retur = sumKind(period, "retur", "total_rupiah");
  const bersih = penjualan - retur;
  const hpp = sumKind(period, "penjualan", "cogs_rupiah")
    - sumKind(period, "retur", "cogs_rupiah");
  const kotor = bersih - hpp;
  const pendapatan = sumKind(period, "pendapatan", "total_rupiah");
  const biaya = sumKind(period, "biaya", "total_rupiah");

  const catMap = new Map<string, number>();
  for (const t of period.filter((x) => x.kind === "biaya")) {
    const name = t.category_name ?? "Lainnya";
    catMap.set(name, (catMap.get(name) ?? 0) + t.total_rupiah);
  }
  const biayaPerKategori = [...catMap.entries()]
    .map(([category_name, total_rupiah]) => ({ category_name, total_rupiah }))
    .sort((a, b) => b.total_rupiah - a.total_rupiah);

  const tren: Report["tren_harian"] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) {
    tren.push({ date: day, total_rupiah: period
      .filter((t) => t.day === day && (t.kind === "penjualan" || t.kind === "retur"))
      .reduce((s, t) => s + (t.kind === "penjualan" ? t.total_rupiah : -t.total_rupiah), 0) });
    if (tren.length > 366) break;
  }

  const prodMap = new Map<string, ProductSales>();
  for (const t of period) {
    if (t.kind !== "penjualan" && t.kind !== "retur") continue;
    const sign = t.kind === "penjualan" ? 1 : -1;
    for (const l of t.lines) {
      const key = `${l.item_id ?? ""}|${l.name}`;
      const row = prodMap.get(key) ?? { item_id: l.item_id, name: l.name,
        qty_milli: 0, omzet_rupiah: 0, hpp_rupiah: 0 };
      row.qty_milli += sign * l.qty_milli;
      row.omzet_rupiah += sign *
        (Math.trunc((l.qty_milli * l.unit_price_rupiah) / 1000) - l.discount_rupiah);
      row.hpp_rupiah += sign * l.cogs_rupiah;
      prodMap.set(key, row);
    }
  }
  const produk = [...prodMap.values()]
    .sort((a, b) => b.qty_milli - a.qty_milli || b.omzet_rupiah - a.omzet_rupiah)
    .slice(0, 10);

  const windowStart = addDays(end, -29);
  const window = ds.txs.filter((t) => inPeriod(t, windowStart, end));
  const insightBiaya = sumKind(window, "biaya", "total_rupiah");
  const pcs = window.reduce((s, t) =>
    t.kind === "penjualan" ? s + t.lines.reduce((a, l) => a + l.qty_milli, 0)
      : t.kind === "retur" ? s - t.lines.reduce((a, l) => a + l.qty_milli, 0) : s, 0);

  const saldoTunai = ds.cash.filter((e) => e.wallet === "laci")
    .reduce((s, e) => s + e.delta_rupiah, 0);
  const saldoQris = ds.cash.filter((e) => e.wallet === "qris")
    .reduce((s, e) => s + e.delta_rupiah, 0);
  const jumlah = period.filter((t) => t.kind !== "void").length;

  return {
    start_date: start, end_date: end, has_data: jumlah > 0,
    penjualan_rupiah: penjualan, retur_rupiah: retur,
    penjualan_bersih_rupiah: bersih, hpp_rupiah: hpp,
    untung_kotor_rupiah: kotor, pendapatan_lain_rupiah: pendapatan,
    biaya_operasional_rupiah: biaya, biaya_per_kategori: biayaPerKategori,
    untung_bersih_rupiah: kotor + pendapatan - biaya,
    prive_rupiah: sumKind(period, "prive", "total_rupiah"),
    modal_rupiah: sumKind(period, "modal", "total_rupiah"),
    piutang_rupiah: ds.receivables.filter((r) => r.status === "open")
      .reduce((s, r) => s + r.remaining_rupiah, 0),
    hutang_rupiah: ds.payables.filter((r) => r.status === "open")
      .reduce((s, r) => s + r.remaining_rupiah, 0),
    saldo_rupiah: saldoTunai + saldoQris,
    saldo_tunai_rupiah: saldoTunai, saldo_qris_rupiah: saldoQris,
    tren_harian: tren, produk_terlaris: produk,
    insight_biaya_per_pcs: {
      window_start: windowStart, window_end: end,
      biaya_operasional_rupiah: insightBiaya, pcs_terjual_milli: pcs,
      biaya_per_pcs_rupiah: pcs > 0 ? Math.trunc((insightBiaya * 1000) / pcs) : null,
      catatan: "Biaya jalan usaha per pcs ini sudah termasuk di Biaya " +
        "Operasional laporan — jangan ditambah lagi ke HPP/harga.",
    },
    jumlah_transaksi: jumlah,
    example: ds.example,
  };
}

function computeDrilldown(
  ds: Dataset, component: ReportComponent, start: string, end: string,
): ReportTx[] {
  if (component === "piutang" || component === "hutang") {
    const rows = component === "piutang" ? ds.receivables : ds.payables;
    return rows.filter((r) => r.status === "open").map((r) => ({
      id: r.id, kind: component, total_rupiah: r.remaining_rupiah, cogs_rupiah: 0,
      category_name: null,
      customer_name: component === "piutang" ? r.name : null,
      supplier_name: component === "hutang" ? r.name : null,
      note: r.transaction_id != null ? `transaksi #${r.transaction_id}` : null,
      created_at: r.created_at,
    }));
  }
  const kinds: Record<string, string[]> = {
    penjualan: ["penjualan"], retur: ["retur"], hpp: ["penjualan", "retur"],
    biaya: ["biaya"], pendapatan: ["pendapatan"],
    prive: ["prive"], modal: ["modal"],
  };
  return ds.txs
    .filter((t) => inPeriod(t, start, end) && (kinds[component] ?? []).includes(t.kind))
    .sort((a, b) => a.id - b.id)
    .map((t) => ({
      id: t.id, kind: t.kind, total_rupiah: t.total_rupiah,
      cogs_rupiah: t.cogs_rupiah, category_name: t.category_name,
      customer_name: t.customer_name, supplier_name: t.supplier_name,
      note: t.note, created_at: t.created_at,
    }));
}

/* ---- CSV mock (mirrors core export_csv formats) ---- */

const csvField = (s: string) =>
  /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
const csvDoc = (header: string[], rows: string[][]) =>
  "\uFEFF" + [header, ...rows].map((r) => r.map(csvField).join(";")).join("\r\n") + "\r\n";

function computeCsv(ds: Dataset, kind: CsvKind, start: string, end: string): CsvFile {
  const filename = kind === "stock" || kind === "receivables_payables"
    ? `usahaku-${kind}.csv` : `usahaku-${kind}_${start}_${end}.csv`;
  const period = ds.txs.filter((t) => inPeriod(t, start, end));
  let content: string;
  if (kind === "sales") {
    content = csvDoc(
      ["tanggal", "id", "jenis", "pelanggan", "subtotal_rupiah", "diskon_rupiah",
        "total_rupiah", "hpp_rupiah", "pembayaran"],
      period.filter((t) => t.kind === "penjualan" || t.kind === "retur")
        .sort((a, b) => a.id - b.id)
        .map((t) => {
          const sign = t.kind === "retur" ? -1 : 1;
          return [t.created_at.replace("T", " ").slice(0, 19), String(t.id), t.kind,
            t.customer_name ?? "", String(sign * t.subtotal_rupiah),
            String(sign * t.discount_rupiah), String(sign * t.total_rupiah),
            String(sign * t.cogs_rupiah),
            t.payments.map((p) => `${p.method}:${p.amount_rupiah}`).join("+")];
        }));
  } else if (kind === "purchases") {
    content = csvDoc(
      ["tanggal", "id", "supplier", "total_rupiah", "pembayaran", "catatan"],
      period.filter((t) => t.kind === "belanja").sort((a, b) => a.id - b.id)
        .map((t) => [t.created_at.replace("T", " ").slice(0, 19), String(t.id),
          t.supplier_name ?? "", String(t.total_rupiah),
          t.payments.map((p) => `${p.method}:${p.amount_rupiah}`).join("+"),
          t.note ?? ""]));
  } else if (kind === "cash") {
    let balance = 0;
    const rows: string[][] = [];
    for (const e of ds.cash) {
      balance += e.delta_rupiah;
      if (e.day < start || e.day > end) continue;
      rows.push([e.created_at.replace("T", " ").slice(0, 19), "", e.kind ?? "",
        e.category_name ?? "", e.note ?? "", e.wallet,
        String(e.delta_rupiah > 0 ? e.delta_rupiah : 0),
        String(e.delta_rupiah < 0 ? -e.delta_rupiah : 0),
        String(e.delta_rupiah), String(balance)]);
    }
    content = csvDoc(
      ["tanggal", "id", "jenis", "kategori", "keterangan", "dompet",
        "masuk_rupiah", "keluar_rupiah", "delta_rupiah", "saldo_setelah_rupiah"], rows);
  } else if (kind === "stock") {
    content = csvDoc(
      ["item", "jenis", "satuan", "stok_milli", "harga_rata_rata_rupiah",
        "nilai_stok_rupiah", "harga_jual_rupiah", "status"],
      ds.stock.map((i) => [i.name, i.kind, i.unit, String(i.stock_milli),
        String(i.avg_cost_rupiah),
        String(Math.trunc((i.stock_milli * i.avg_cost_rupiah) / 1000)),
        String(i.sell_price_rupiah), i.active ? "aktif" : "nonaktif"]));
  } else {
    const rows = (list: DsOpen[], label: string) => list
      .filter((r) => r.status !== "voided")
      .map((r) => [label, String(r.id), r.name ?? "", String(r.amount_rupiah),
        String(r.remaining_rupiah), r.due_date ?? "", r.status,
        r.created_at.replace("T", " ").slice(0, 19)]);
    content = csvDoc(
      ["jenis", "id", "nama", "jumlah_rupiah", "sisa_rupiah", "jatuh_tempo",
        "status", "tanggal"],
      [...rows(ds.receivables, "piutang"), ...rows(ds.payables, "hutang")]);
  }
  return { filename, content };
}

/* ---- print queue mock ---- */

function receiptFromMainMock(txId: number, paper: PaperWidth): Receipt {
  const ds = realDataset();
  const tx = ds?.txs.find((t) => t.id === txId);
  let storeName = "UsahaKu";
  let ownerName = "";
  try {
    const raw = localStorage.getItem(MAIN_MOCK_KEY);
    const profile = raw ? (JSON.parse(raw) as { profile?: { store_name?: string; owner_name?: string } }).profile : null;
    if (profile?.store_name) storeName = profile.store_name;
    ownerName = profile?.owner_name ?? "";
  } catch { /* preview profile unreadable: generic header */ }
  if (!tx) {
    return { ...exampleReceipt(paper, 0), transaction_id: txId,
      store_name: storeName, owner_name: ownerName, lines: [], payments: [],
      cash_received_rupiah: 0, change_rupiah: 0, created_at: nowLocal() };
  }
  return {
    transaction_id: tx.id, store_name: storeName, owner_name: ownerName,
    created_at: tx.created_at,
    lines: tx.lines.map((l) => ({ name: l.name, qty_milli: l.qty_milli,
      unit_price_rupiah: l.unit_price_rupiah,
      amount_rupiah: Math.trunc((l.qty_milli * l.unit_price_rupiah) / 1000) - l.discount_rupiah })),
    subtotal_rupiah: tx.subtotal_rupiah, discount_rupiah: tx.discount_rupiah,
    total_rupiah: tx.total_rupiah, payments: tx.payments,
    cash_received_rupiah: 0, change_rupiah: 0,
    customer_name: tx.customer_name, paper_width_mm: paper,
    is_reprint: false, show_logo: true,
  };
}

const mockCall = <T,>(f: () => T): Promise<T> => Promise.resolve().then(f);

/* ================================================================== */
/* Public adapter                                                     */
/* ================================================================== */

export const api79 = {
  report: {
    get: (startDate: string, endDate: string): Promise<Report> => isNative
      ? invoke<Report>("get_report", { startDate, endDate })
      : mockCall(() => computeReport(dataset(), startDate, endDate)),
    drilldown: (component: ReportComponent, startDate: string, endDate: string):
      Promise<ReportTx[]> => isNative
      ? invoke<ReportTx[]>("get_report_drilldown", { component, startDate, endDate })
      : mockCall(() => computeDrilldown(dataset(), component, startDate, endDate)),
    exportCsv: (kind: CsvKind, startDate: string, endDate: string): Promise<CsvFile> =>
      isNative
        ? invoke<CsvFile>("export_csv", { kind, startDate, endDate })
        : mockCall(() => computeCsv(dataset(), kind, startDate, endDate)),
  },

  qris: {
    parse: (payload: string): Promise<QrisInfo> => isNative
      ? invoke<QrisInfo>("parse_qris", { payload })
      : mockCall(() => parseQrisLocal(payload)),
    saveStatic: (payload: string): Promise<QrisInfo> => isNative
      ? invoke<QrisInfo>("save_qris_static", { payload })
      : mockCall(() => {
          const info = parseQrisLocal(payload);
          const s = loadStore();
          s.qris = { payload: info.payload, merchant_name: info.merchant_name,
            merchant_city: info.merchant_city, enabled: s.qris.enabled };
          saveStore(s);
          return info;
        }),
    settings: (): Promise<QrisSettings> => isNative
      ? invoke<QrisSettings>("get_qris_settings")
      : mockCall(() => loadStore().qris),
    setEnabled: (enabled: boolean): Promise<void> => isNative
      ? invoke<void>("set_qris_enabled", { enabled })
      : mockCall(() => {
          const s = loadStore(); s.qris.enabled = enabled; saveStore(s);
        }),
    /** No clear_qris_static command exists in core yet; clearing the
     *  three settings keys is equivalent (qris_settings treats empty
     *  as unset). Flagged in the S9 handoff for a proper command. */
    clear: async (): Promise<void> => {
      if (isNative) {
        await invoke("set_setting", { key: "qris_static_payload", value: "" });
        await invoke("set_setting", { key: "qris_merchant_name", value: "" });
        await invoke("set_setting", { key: "qris_merchant_city", value: "" });
      } else {
        const s = loadStore();
        s.qris = { payload: null, merchant_name: null, merchant_city: null,
          enabled: s.qris.enabled };
        saveStore(s);
      }
    },
    generateDynamic: (amountRupiah: number): Promise<QrisDynamic> => isNative
      ? invoke<QrisDynamic>("generate_qris_dynamic", { amountRupiah })
      : mockCall(() => {
          const s = loadStore();
          if (!s.qris.enabled) throw new Error("pembayaran QRIS dinamis dimatikan");
          if (!s.qris.payload) {
            throw new Error("QRIS statis belum diatur di Pengaturan > Pembayaran QRIS");
          }
          return qrisDynamicLocal(s.qris.payload, amountRupiah);
        }),
  },

  logo: {
    get: (): Promise<StoreLogo | null> => isNative
      ? invoke<StoreLogo | null>("get_store_logo")
      : mockCall(() => loadStore().logo),
    set: (width: number, height: number, grayBase64: string): Promise<void> => isNative
      ? invoke<void>("set_store_logo", { width, height, grayBase64 })
      : mockCall(() => {
          const s = loadStore();
          s.logo = { width, height, gray_base64: grayBase64,
            show_on_receipt: s.logo?.show_on_receipt ?? true };
          saveStore(s);
        }),
    clear: (): Promise<void> => isNative
      ? invoke<void>("clear_store_logo")
      : mockCall(() => { const s = loadStore(); s.logo = null; saveStore(s); }),
    setToggle: (enabled: boolean): Promise<void> => isNative
      ? invoke<void>("set_logo_toggle", { enabled })
      : mockCall(() => {
          const s = loadStore();
          if (s.logo) s.logo.show_on_receipt = enabled;
          saveStore(s);
        }),
  },

  print: {
    enqueue: (transactionId: number, paperWidthMm: PaperWidth): Promise<PrintJob> =>
      isNative
        ? invoke<PrintJob>("enqueue_print", { transactionId, paperWidthMm })
        : mockCall(() => {
            const s = loadStore();
            const isReprint = s.queue.some((j) =>
              j.transaction_id === transactionId && j.status === "printed");
            const receipt = receiptFromMainMock(transactionId, paperWidthMm);
            receipt.is_reprint = isReprint;
            receipt.show_logo = s.logo?.show_on_receipt ?? true;
            const job: PrintJob = {
              id: s.seq++, transaction_id: transactionId, kind: "struk",
              status: "pending", attempts: 0, paper_width_mm: paperWidthMm,
              is_reprint: isReprint, last_error: null, receipt,
              created_at: nowLocal(), printed_at: null,
            };
            s.queue.unshift(job);
            saveStore(s);
            return job;
          }),
    enqueueTest: (paperWidthMm: PaperWidth): Promise<PrintJob> => isNative
      ? invoke<PrintJob>("enqueue_test_print", { paperWidthMm })
      : mockCall(() => {
          const s = loadStore();
          const receipt = exampleReceipt(paperWidthMm, 42000);
          receipt.transaction_id = null;
          const job: PrintJob = {
            id: s.seq++, transaction_id: null, kind: "tes", status: "pending",
            attempts: 0, paper_width_mm: paperWidthMm, is_reprint: false,
            last_error: null, receipt, created_at: nowLocal(), printed_at: null,
          };
          s.queue.unshift(job);
          saveStore(s);
          return job;
        }),
    list: (status: string | null = null): Promise<PrintJob[]> => isNative
      ? invoke<PrintJob[]>("list_print_queue", { status })
      : mockCall(() => loadStore().queue
          .filter((j) => status === null || j.status === status)),
    getJob: (id: number): Promise<{ job: PrintJob; escpos_base64: string }> => isNative
      ? invoke<{ job: PrintJob; escpos_base64: string }>("get_print_job", { id })
      : mockCall(() => {
          const job = loadStore().queue.find((j) => j.id === id);
          if (!job) throw new Error("antrean cetak tidak ditemukan");
          // Preview bytes are illustrative only — no printer is attached.
          return { job, escpos_base64: btoa(`ESC/POS pratinjau job ${id}`) };
        }),
    markPrinted: (id: number): Promise<PrintJob> => isNative
      ? invoke<PrintJob>("mark_print_printed", { id })
      : mockCall(() => updateJob(id, (j) => {
          j.status = "printed"; j.printed_at = nowLocal(); j.last_error = null;
        })),
    markFailed: (id: number, error: string): Promise<PrintJob> => isNative
      ? invoke<PrintJob>("mark_print_failed", { id, error })
      : mockCall(() => updateJob(id, (j) => {
          j.status = "failed"; j.last_error = error;
        })),
    retry: (id: number): Promise<PrintJob> => isNative
      ? invoke<PrintJob>("retry_print", { id })
      : mockCall(() => updateJob(id, (j) => {
          j.status = "pending"; j.attempts += 1; j.last_error = null;
        })),

    /** Send one queued job's ESC/POS bytes (core-built, logo raster
     *  included) to the paired printer via the native plugin, then
     *  record the real outcome: printed only after the socket write
     *  flushed, failed with the plugin's honest error otherwise.
     *  Rethrows so the UI can toast the reason. */
    sendJob: async (id: number, address: string): Promise<PrintJob> => {
      const { escpos_base64 } = await api79.print.getJob(id);
      try {
        await api79.printerBridge.printBytes(address, escpos_base64);
      } catch (e) {
        const msg = e instanceof Error ? e.message
          : typeof e === "string" ? e : "Gagal mencetak, coba lagi";
        await api79.print.markFailed(id, msg).catch(() => { /* keep original error */ });
        throw e;
      }
      return api79.print.markPrinted(id);
    },

    /** Print every pending job oldest-first. Stops at the first
     *  failure (printer off/out of range would fail them all) and
     *  leaves the rest pending — never marks unprinted jobs printed. */
    sendPending: async (address: string):
      Promise<{ printed: number; failedJobId: number | null; error: string | null }> => {
      const pending = (await api79.print.list("pending"))
        .sort((a, b) => a.id - b.id);
      let printed = 0;
      for (const job of pending) {
        try {
          await api79.print.sendJob(job.id, address);
          printed += 1;
        } catch (e) {
          return {
            printed, failedJobId: job.id,
            error: e instanceof Error ? e.message
              : typeof e === "string" ? e : "Gagal mencetak",
          };
        }
      }
      return { printed, failedJobId: null, error: null };
    },
  },

  /** Native Bluetooth bridge (local Tauri plugin `printer`).
   *  Paired devices only — no discovery, so no BLUETOOTH_SCAN.
   *  Browser preview: honest unsupported state, printBytes throws. */
  printerBridge: {
    state: (): Promise<BluetoothState> => isNative
      ? invoke<BluetoothState>("plugin:printer|bluetooth_state")
      : mockCall(() => ({
          supported: false, enabled: false, permission_granted: false, sdk_int: 0,
        })),
    /** Android 12+ runtime prompt for BLUETOOTH_CONNECT.
     *  Resolves true when granted (or not needed below SDK 31). */
    requestPermission: async (): Promise<boolean> => {
      if (!isNative) return false;
      const st = await api79.printerBridge.state();
      if (st.sdk_int < 31 || st.permission_granted) return true;
      const res = await invoke<Record<string, string>>(
        "plugin:printer|request_permissions", { permissions: ["bluetooth"] });
      return res?.bluetooth === "granted";
    },
    listPaired: (): Promise<PairedDevice[]> => isNative
      ? invoke<{ devices: PairedDevice[] }>("plugin:printer|list_paired")
          .then((r) => r.devices)
      : mockCall(() => []),
    printBytes: (address: string, dataBase64: string): Promise<PrintSendResult> =>
      isNative
        ? invoke<PrintSendResult>("plugin:printer|print_bytes", {
            address, dataBase64, timeoutMs: 10_000,
          })
        : mockCall(() => {
            throw new Error(
              "Pratinjau browser tidak bisa mencetak ke printer Bluetooth — " +
              "pakai aplikasi Android UsahaKu");
          }),
    disconnect: (): Promise<{ disconnected: boolean }> => isNative
      ? invoke<{ disconnected: boolean }>("plugin:printer|disconnect")
      : mockCall(() => ({ disconnected: false })),
  },

  /** QRIS fullscreen display: native max brightness + keep-screen-on,
   *  restored by the same call with enabled=false. Browser preview
   *  is a no-op (returns false = not applied) — Web Wake Lock in
   *  lib/qris.ts still covers keeping the preview awake. */
  display: {
    setBrightness: (enabled: boolean): Promise<boolean> => isNative
      ? invoke<{ enabled: boolean }>("plugin:printer|set_brightness", { enabled })
          .then((r) => r.enabled === enabled)
          .catch(() => false)
      : Promise.resolve(false),
  },

  /** Frontend-owned printer preferences (paper width, auto-enqueue
   *  after payment). Native persists via the generic settings command. */
  prefs: {
    get: async (): Promise<{
      paper: PaperWidth; autoPrint: boolean; device: PairedDevice | null;
    }> => {
      if (!isNative) {
        const s = loadStore();
        return { paper: s.paper, autoPrint: s.autoPrint, device: s.printerDevice };
      }
      const [paper, auto, address, name] = await Promise.all([
        invoke<string | null>("get_setting", { key: "printer_paper_width_mm" }),
        invoke<string | null>("get_setting", { key: "printer_auto_print" }),
        invoke<string | null>("get_setting", { key: "printer_device_address" }),
        invoke<string | null>("get_setting", { key: "printer_device_name" }),
      ]);
      return {
        paper: paper === "80" ? 80 : 58, autoPrint: auto !== "0",
        device: address ? { address, name: name || address } : null,
      };
    },
    setDevice: async (device: PairedDevice | null): Promise<void> => {
      if (isNative) {
        await invoke("set_setting", {
          key: "printer_device_address", value: device?.address ?? "",
        });
        await invoke("set_setting", {
          key: "printer_device_name", value: device?.name ?? "",
        });
      } else {
        const s = loadStore(); s.printerDevice = device; saveStore(s);
      }
    },
    setPaper: async (paper: PaperWidth): Promise<void> => {
      if (isNative) {
        await invoke("set_setting", { key: "printer_paper_width_mm", value: String(paper) });
      } else {
        const s = loadStore(); s.paper = paper; saveStore(s);
      }
    },
    setAutoPrint: async (enabled: boolean): Promise<void> => {
      if (isNative) {
        await invoke("set_setting", { key: "printer_auto_print", value: enabled ? "1" : "0" });
      } else {
        const s = loadStore(); s.autoPrint = enabled; saveStore(s);
      }
    },
  },
};

function updateJob(id: number, fn: (j: PrintJob) => void): PrintJob {
  const s = loadStore();
  const job = s.queue.find((j) => j.id === id);
  if (!job) throw new Error("antrean cetak tidak ditemukan");
  fn(job);
  saveStore(s);
  return job;
}
