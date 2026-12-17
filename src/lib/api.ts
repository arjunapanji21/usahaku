import { invoke } from "@tauri-apps/api/core";

/** Data adapter per domain (dependency inversion): this is the ONLY file
 *  that calls Tauri invoke(). Screens depend on `api.*`, never on Tauri.
 *
 *  Native: thin commands over the Rust core + SQLite (DTO field names are
 *  the backend contract, snake_case; invoke args are camelCase per Tauri).
 *  Browser preview: a localStorage mock implementing the same behaviour
 *  (S1-S6: profile, item CRUD, purchase + moving average, opname, void,
 *  dashboard, resep/produksi/HPP, kasir varian/paket/grosir/diskon/
 *  tahan/draf/split/bon/DP/retur, kas/kategori/prive/modal/tutup kas/
 *  piutang/hutang) so flows can be verified by screenshot. The mock
 *  starts EMPTY -> onboarding; it never seeds hidden sample data, and the
 *  UI labels it "pratinjau browser" wherever it runs.
 *
 *  Money = integer rupiah. Qty = integer milli-units (1000 = 1 unit).
 *  Pricing order (core): varian > grosir (qty >= ambang) > harga dasar;
 *  paket = harga paket; lalu diskon baris, lalu diskon total. */

export interface Profile {
  owner_name: string; store_name: string; business_type: string;
  opening_cash_rupiah: number; exists: boolean;
}
export interface TrendDay { date: string; total_rupiah: number }
export interface TxSummary {
  id: number; kind: string; total_rupiah: number; status: string;
  note: string; created_at: string;
  customer_name: string | null; category_name: string | null;
}
export interface Dashboard {
  saldo_rupiah: number; laba_bersih_rupiah: number; piutang_rupiah: number;
  hutang_rupiah: number; item_count: number; penjualan_hari_ini_rupiah: number;
  low_stock_count: number; cash_tunai_rupiah: number; cash_qris_rupiah: number;
  trend7: TrendDay[]; recent: TxSummary[];
}
export interface ItemUnit { unit_name: string; factor_milli: number }
export interface MenuVariant {
  id: number; item_id: number; name: string;
  price_delta_rupiah: number; price_rupiah: number;
}
export interface Item {
  id: number; name: string; kind: string; unit: string;
  sell_price_rupiah: number; avg_cost_rupiah: number; stock_milli: number;
  min_stock_milli: number; active: boolean; last_buy_price_rupiah: number;
  usage_count: number; units: ItemUnit[];
  barcode: string | null; wholesale_price_rupiah: number;
  wholesale_min_qty_milli: number; last_hpp_rupiah: number;
  variants: MenuVariant[];
}
export interface PurchaseLine { item_id: number; qty_milli: number; total_cost_rupiah: number }
export interface TxLine {
  item_id: number; item_name: string; unit: string;
  qty_milli: number; unit_price_rupiah: number;
  package_id: number | null; variant_id: number | null;
  variant_name: string | null; discount_rupiah: number;
  cogs_rupiah: number; note: string | null;
}
export interface TxPayment { method: string; amount_rupiah: number }
export interface TxDetail {
  id: number; kind: string; total_rupiah: number; status: string;
  note: string; void_reason: string | null; created_at: string;
  lines: TxLine[]; payments: TxPayment[];
  subtotal_rupiah: number; discount_rupiah: number; cogs_rupiah: number;
  customer_id: number | null; customer_name: string | null;
  supplier_name: string | null; category_name: string | null;
  ref_transaction_id: number | null;
  cash_received_rupiah: number; change_rupiah: number;
  bon_override_reason: string | null;
}
export interface StockMove {
  id: number; delta_milli: number; avg_cost_rupiah: number; reason: string;
  transaction_id: number | null; created_at: string; balance_milli: number;
}

/* ---------------- S4: resep + produksi ---------------- */
export interface RecipeLineInput { item_id: number; qty_milli: number }
export interface RecipeLine {
  item_id: number; item_name: string; unit: string; kind: string;
  qty_milli: number; avg_cost_rupiah: number; stock_milli: number;
}
export interface Recipe {
  menu_item_id: number; menu_name: string; yield_milli: number;
  lines: RecipeLine[]; est_cost_rupiah: number; est_hpp_rupiah: number;
}
export interface ProductionLine {
  item_id: number; item_name: string; unit: string;
  qty_milli: number; avg_cost_rupiah: number; cost_rupiah: number;
}
export interface ProductionResult {
  transaction_id: number; batch_id: number; menu_item_id: number;
  menu_name: string; output_qty_milli: number; total_cost_rupiah: number;
  hpp_rupiah: number; lines: ProductionLine[];
}
export interface ProductionSummary {
  transaction_id: number; batch_id: number; menu_item_id: number;
  menu_name: string; unit: string; output_qty_milli: number;
  remaining_qty_milli: number; total_cost_rupiah: number; hpp_rupiah: number;
  status: string; note: string | null; created_at: string;
}
export interface ProductionDetail extends ProductionSummary {
  void_reason: string | null; lines: ProductionLine[];
}

/* ---------------- S5: paket / pelanggan / kasir ---------------- */
export interface PackageComponentInput { item_id: number; qty_milli: number }
export interface PackageComponent {
  item_id: number; item_name: string; unit: string;
  qty_milli: number; stock_milli: number;
}
export interface Package {
  id: number; name: string; price_rupiah: number; active: boolean;
  components: PackageComponent[];
}
export interface Customer {
  id: number; name: string; whatsapp: string | null;
  bon_limit_rupiah: number; outstanding_rupiah: number;
  open_count: number; nearest_due_date: string | null;
}
export interface Supplier {
  id: number; name: string; whatsapp: string | null;
  outstanding_rupiah: number; open_count: number;
}
export interface CheckoutLine {
  item_id?: number | null; package_id?: number | null;
  variant_id?: number | null; qty_milli: number;
  discount_rupiah?: number; note?: string | null;
}
export interface SaleInput {
  lines: CheckoutLine[]; payments: TxPayment[];
  customer_id?: number | null; customer_name?: string | null;
  customer_whatsapp?: string | null; discount_rupiah?: number;
  note?: string | null; cash_received_rupiah?: number | null;
  bon_due_date?: string | null; bon_override_reason?: string | null;
  idempotency_key?: string | null;
}
export interface SaleResult {
  transaction_id: number; subtotal_rupiah: number; discount_rupiah: number;
  total_rupiah: number; cogs_rupiah: number; change_rupiah: number;
  payments: TxPayment[];
}
export interface ReturLineInput {
  item_id?: number | null; package_id?: number | null; qty_milli: number;
  /** Barang rusak: refund tetap, stok tidak kembali, HPP hangus. */
  damaged?: boolean;
}
export interface ReturResult {
  transaction_id: number; refund_rupiah: number; cogs_rupiah: number;
}
export interface HeldOrder {
  id: number; name: string; payload_json: string; total_rupiah: number;
  created_at: string; updated_at: string;
}
export interface CreateDpInput {
  customer_id?: number | null; customer_name?: string | null;
  customer_whatsapp?: string | null; order_name?: string;
  total_rupiah: number; dp_rupiah: number; method: string;
  due_date?: string | null; idempotency_key?: string | null;
}
export interface DpOrder {
  id: number; transaction_id: number; customer_id: number | null;
  customer_name: string | null; order_name: string; total_rupiah: number;
  paid_rupiah: number; remaining_rupiah: number; status: string;
  sale_transaction_id: number | null; due_date: string | null;
  created_at: string;
}

/* ---------------- S6: kas ---------------- */
export interface CashCategory { id: number; name: string }
export interface CashEntry {
  id: number; delta_rupiah: number; wallet: string; reason: string | null;
  transaction_id: number | null; kind: string | null; note: string | null;
  category_name: string | null; created_at: string; balance_rupiah: number;
}
export interface CashClosing {
  id: number; closing_date: string; expected_rupiah: number;
  physical_rupiah: number; variance_rupiah: number;
  note: string | null; created_at: string;
}
export interface Receivable {
  id: number; customer_id: number | null; customer_name: string | null;
  transaction_id: number | null; amount_rupiah: number;
  remaining_rupiah: number; due_date: string | null;
  status: string; created_at: string;
}
export interface Payable {
  id: number; supplier_id: number | null; supplier_name: string | null;
  transaction_id: number | null; amount_rupiah: number;
  remaining_rupiah: number; due_date: string | null;
  status: string; created_at: string;
}
export interface PayAllocation { id: number; amount_rupiah: number }
export interface PaymentResult {
  transaction_id: number; total_rupiah: number; allocations: PayAllocation[];
}

/* ---------------- S10: alias / foto struk / dobel / barcode ---------------- */
export interface ItemAlias {
  id: number; item_id: number; item_name: string; alias: string;
  normalized_alias: string; supplier_name: string | null;
  use_count: number; created_at: string; last_used_at: string | null;
}
export interface AliasMatch {
  item: Item; matched_by: string; alias: string | null; score_bp: number;
}
export interface ReceiptPhoto {
  id: number; transaction_id: number | null; sha256: string | null;
  mime_type: string | null; size_bytes: number;
  width: number | null; height: number | null;
  supplier_name: string | null; receipt_date: string | null;
  total_rupiah: number | null; created_at: string;
  base64: string | null;
}
export interface PhotoStorageStats {
  photo_count: number; total_bytes: number; avg_bytes: number;
  oldest_at: string | null; newest_at: string | null;
  legacy_path_only_count: number;
}
export interface CleanupResult { deleted_count: number; freed_bytes: number }
export interface ReceiptLineInput {
  item_id: number; qty_milli: number; total_cost_rupiah: number;
  alias?: string | null;
}
export interface OperationalLineInput {
  category_name: string; amount_rupiah: number; note?: string | null;
}
export interface ReceiptPurchaseInput {
  lines: ReceiptLineInput[]; operational_lines: OperationalLineInput[];
  pay_later?: boolean; supplier_name?: string | null;
  receipt_date?: string | null; note?: string | null;
  photo_base64?: string | null; force_duplicate?: boolean;
  duplicate_reason?: string | null; idempotency_key?: string | null;
}
export interface ReceiptPurchaseResult {
  transaction_id: number; total_rupiah: number;
  operational_total_rupiah: number; operational_transaction_ids: number[];
  photo_id: number | null; fingerprint: string;
  duplicate_forced: boolean; duplicate_of_transaction_id: number | null;
}
export interface DuplicateCheckInput {
  photo_base64?: string | null; supplier_name?: string | null;
  receipt_date?: string | null; total_rupiah: number;
  lines: ReceiptLineInput[]; operational_total_rupiah?: number;
}
export interface DuplicateMatch {
  transaction_id: number; score_bp: number; reasons: string[];
  supplier_name: string | null; receipt_date: string | null;
  total_rupiah: number; created_at: string;
}
export interface DuplicateCheck {
  is_suspect: boolean; score_bp: number; fingerprint: string;
  photo_hash: string | null; matches: DuplicateMatch[];
}

/* ---------------- S11: template / CSV / margin / belanja ---------------- */
export interface TemplateItem {
  name: string; kind: string; unit: string; sell_price_rupiah: number;
  min_stock_milli: number; aliases: string[];
  purchase_units: [string, number][];
}
export interface BusinessTemplate {
  id: string; name: string; description: string; items: TemplateItem[];
}
export interface ApplyTemplateResult {
  template_id: string; created_item_ids: number[]; created_count: number;
}
export interface CsvImportRow {
  row_number: number; name: string; kind: string; unit: string;
  sell_price_rupiah: number; opening_stock_milli: number;
  opening_cost_rupiah: number; min_stock_milli: number;
  barcode: string | null; status: string; message: string;
}
export interface CsvImportPreview {
  rows: CsvImportRow[]; valid_count: number; error_count: number;
  duplicate_count: number; delimiter: string;
}
export interface CsvImportResult {
  imported_count: number; duplicate_count: number; error_count: number;
  imported_item_ids: number[]; rows: CsvImportRow[];
}
export interface TextFile { filename: string; content: string }
export interface PriceSuggestion {
  item_id: number; item_name: string; unit: string;
  sell_price_rupiah: number; hpp_rupiah: number; hpp_source: string;
  margin_bp: number | null; target_margin_bp: number;
  suggested_price_rupiah: number | null;
  suggested_low_rupiah: number | null; suggested_high_rupiah: number | null;
  status: string; snoozed: boolean; dismissed: boolean;
  snooze_until_epoch: number | null; action_needed: boolean;
}
export interface ProductionPlanInput {
  menu_item_id: number; qty_milli: number;
  planned_date?: string | null; note?: string | null;
}
export interface ProductionPlanLine {
  id: number; menu_item_id: number; menu_name: string; unit: string;
  qty_milli: number; planned_date: string | null; note: string | null;
}
export interface ShoppingSuggestion {
  item_id: number; item_name: string; kind: string; unit: string;
  stock_milli: number; min_stock_milli: number; plan_need_milli: number;
  target_stock_milli: number; suggested_qty_milli: number;
  est_cost_rupiah: number; est_price_rupiah: number;
  reason: string; checked: boolean;
}
export interface ShoppingSuggestions {
  lines: ShoppingSuggestion[]; total_est_cost_rupiah: number;
  plan: ProductionPlanLine[];
}
export interface AppNotification {
  id: number; kind: string; title: string; body: string | null;
  read: boolean; created_at: string; target_screen: string | null;
  target_id: number | null; severity: string;
}
export interface NotificationList {
  notifications: AppNotification[]; unread_count: number;
}
export interface StorageStats {
  database_bytes: number; photo: PhotoStorageStats;
  backup_count: number; backup_bytes: number;
  item_count: number; transaction_count: number; logo_bytes: number;
}
export interface DiagnosticLog {
  id: number; level: string; source: string; code: string;
  message: string; created_at: string;
}
export interface DiagnosticsInfo {
  app_version: string; schema_version: number; storage: StorageStats;
  log_count: number; generated_at: string;
}
export interface BonReminder {
  customer_id: number; customer_name: string; whatsapp: string | null;
  total_remaining_rupiah: number; open_count: number;
  oldest_due_date: string | null; text: string; wa_url: string | null;
}

export const isNative = "__TAURI_INTERNALS__" in window;

/* ------------------------------------------------------------------ */
/* Browser-preview mock (localStorage). Mirrors core rules exactly:    */
/* ledger-derived saldo/stok, FIFO batch HPP, pricing order, bon       */
/* limit + override, split exact, DP/retur/void anti-dobel guards.     */
/* ------------------------------------------------------------------ */

interface MockAlloc { batch_id: number; item_id: number; qty_milli: number; hpp_rupiah: number }
interface MockTx extends TxDetail {
  supplier: string; paid: boolean;
  allocations: MockAlloc[]; retur_allocations: MockAlloc[];
  pay_allocations: { kind: "receivable" | "payable"; id: number; amount_rupiah: number }[];
  dp_id: number | null;
  retur_lines?: ReturLineInput[];
}
interface MockBatch {
  id: number; transaction_id: number; menu_item_id: number;
  output_qty_milli: number; remaining_qty_milli: number;
  total_cost_rupiah: number; hpp_rupiah: number; status: string;
  created_at: string; lines: ProductionLine[];
}
type MockCash = Omit<CashEntry, "balance_rupiah">;
interface MockState {
  v2: boolean;
  profile: Profile | null;
  items: Item[]; txs: MockTx[];
  moves: (StockMove & { item_id: number })[];
  settings: Record<string, string>;
  seq: Record<string, number>;
  idem: Record<string, number>;
  recipes: Record<string, { yield_milli: number; lines: RecipeLineInput[] }>;
  batches: MockBatch[]; packages: Package[];
  customers: Omit<Customer, "outstanding_rupiah" | "open_count" | "nearest_due_date">[];
  suppliers: Omit<Supplier, "outstanding_rupiah" | "open_count">[];
  receivables: Receivable[]; payables: Payable[];
  held: HeldOrder[]; draft: string | null; dps: DpOrder[];
  closings: CashClosing[]; categories: CashCategory[]; cash: MockCash[];
  aliases: ItemAlias[]; photos: ReceiptPhoto[];
  receiptRecords: MockReceiptRecord[];
  marginSnoozes: Record<string, { action: string; until_epoch: number | null;
    hpp_rupiah: number; sell_price_rupiah: number }>;
  productionPlan: ProductionPlanLine[];
  shoppingChecks: Record<string, boolean>;
  notifications: (AppNotification & { dedupe_key: string | null })[];
  diagnosticLogs: DiagnosticLog[];
}
interface MockReceiptRecord {
  transaction_id: number; photo_id: number | null; fingerprint: string;
  photo_hash: string | null; supplier_name: string | null;
  supplier_key: string; receipt_date: string | null; total_rupiah: number;
  lines_json: string; force_duplicate: boolean;
  duplicate_of_transaction_id: number | null; created_at: string;
}
const MOCK_KEY = "usahaku-mock-v1";
const SEED_CATEGORIES = ["Gas", "Listrik", "Sewa", "Transport", "Pulsa & Internet", "Lainnya"];
const emptyMock = (): MockState => ({
  v2: true, profile: null, items: [], txs: [], moves: [], settings: {},
  seq: { item: 1, tx: 1, move: 1, variant: 1, package: 1, customer: 1,
    supplier: 1, receivable: 1, payable: 1, held: 1, dp: 1, closing: 1,
    category: SEED_CATEGORIES.length + 1, batch: 1, cash: 1,
    alias: 1, photo: 1, plan: 1, notification: 1, diagnostic: 1 },
  idem: {}, recipes: {}, batches: [], packages: [], customers: [],
  suppliers: [], receivables: [], payables: [], held: [], draft: null,
  dps: [], closings: [],
  categories: SEED_CATEGORIES.map((name, i) => ({ id: i + 1, name })),
  cash: [], aliases: [], photos: [], receiptRecords: [],
  marginSnoozes: {}, productionPlan: [], shoppingChecks: {},
  notifications: [], diagnosticLogs: [],
});
function loadMock(): MockState {
  try {
    const raw = localStorage.getItem(MOCK_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MockState>;
      const s: MockState = { ...emptyMock(), ...parsed,
        seq: { ...emptyMock().seq, ...(parsed.seq ?? {}) } };
      // Normalize items/txs saved by the pre-S4 mock.
      for (const i of s.items) {
        i.barcode ??= null; i.wholesale_price_rupiah ??= 0;
        i.wholesale_min_qty_milli ??= 10_000; i.last_hpp_rupiah ??= 0;
        i.variants ??= [];
        for (const v of i.variants) v.price_rupiah = i.sell_price_rupiah + v.price_delta_rupiah;
      }
      for (const t of s.txs) {
        t.subtotal_rupiah ??= t.total_rupiah; t.discount_rupiah ??= 0;
        t.cogs_rupiah ??= 0; t.customer_id ??= null; t.customer_name ??= null;
        t.supplier_name ??= t.supplier || null; t.category_name ??= null;
        t.ref_transaction_id ??= null; t.cash_received_rupiah ??= 0;
        t.change_rupiah ??= 0; t.bon_override_reason ??= null;
        t.allocations ??= []; t.retur_allocations ??= [];
        t.pay_allocations ??= []; t.dp_id ??= null; t.retur_lines ??= [];
        for (const l of t.lines) {
          l.package_id ??= null; l.variant_id ??= null; l.variant_name ??= null;
          l.discount_rupiah ??= 0; l.cogs_rupiah ??= 0; l.note ??= null;
        }
      }
      if (!parsed.v2) {
        // One-time migration: synthesize cash ledger + payables from the
        // old mock's opening cash and belanja rows.
        s.v2 = true;
        if (s.profile && s.profile.opening_cash_rupiah > 0) {
          s.cash.push({ id: s.seq.cash++, delta_rupiah: s.profile.opening_cash_rupiah,
            wallet: "laci", reason: "kas awal", transaction_id: null,
            kind: "modal", note: null, category_name: null,
            created_at: nowIso() });
        }
        for (const t of s.txs) {
          if (t.kind !== "belanja" || t.void_reason !== null) continue;
          t.status = "posted";
          if (t.paid) {
            s.cash.push({ id: s.seq.cash++, delta_rupiah: -t.total_rupiah,
              wallet: "laci", reason: "belanja", transaction_id: t.id,
              kind: "belanja", note: t.note || null, category_name: null,
              created_at: t.created_at });
          } else {
            const sup = t.supplier ? ensureSupplier(s, t.supplier) : null;
            s.payables.push({ id: s.seq.payable++, supplier_id: sup,
              supplier_name: t.supplier || null, transaction_id: t.id,
              amount_rupiah: t.total_rupiah, remaining_rupiah: t.total_rupiah,
              due_date: null, status: "open", created_at: t.created_at });
          }
        }
        saveMock(s);
      }
      return s;
    }
  } catch { /* corrupted preview data -> start empty, never crash */ }
  return emptyMock();
}
function saveMock(s: MockState) { localStorage.setItem(MOCK_KEY, JSON.stringify(s)); }
const nowIso = () => new Date().toISOString();
const isLow = (i: Item) =>
  i.active && ((i.min_stock_milli > 0 && i.stock_milli <= i.min_stock_milli)
    || i.stock_milli <= 0);
const fmtQty = (milli: number) => {
  const sign = milli < 0 ? "-" : ""; const a = Math.abs(milli);
  const frac = a % 1000;
  return frac === 0 ? `${sign}${a / 1000}`
    : `${sign}${Math.floor(a / 1000)}.${String(frac).padStart(3, "0").replace(/0+$/, "")}`;
};
const summary = (t: MockTx): TxSummary => ({
  id: t.id, kind: t.kind, total_rupiah: t.total_rupiah, status: t.status,
  note: [t.supplier, t.note].filter(Boolean).join(" · "), created_at: t.created_at,
  customer_name: t.customer_name, category_name: t.category_name,
});
function ensureSupplier(s: MockState, name: string): number {
  const found = s.suppliers.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (found) return found.id;
  const id = s.seq.supplier++;
  s.suppliers.push({ id, name, whatsapp: null });
  return id;
}
function resolveCustomer(s: MockState, id?: number | null,
                         name?: string | null, whatsapp?: string | null): number | null {
  if (id != null) {
    if (!s.customers.some((c) => c.id === id)) throw new Error("pelanggan tidak ditemukan");
    return id;
  }
  const n = (name ?? "").trim();
  if (!n) return null;
  const found = s.customers.find((c) => c.name.toLowerCase() === n.toLowerCase());
  if (found) return found.id;
  const cid = s.seq.customer++;
  s.customers.push({ id: cid, name: n, whatsapp: whatsapp ?? null, bon_limit_rupiah: 0 });
  return cid;
}
function mkTx(s: MockState, kind: string, total: number): MockTx {
  const tx: MockTx = {
    id: s.seq.tx++, kind, total_rupiah: total, status: "posted", note: "",
    void_reason: null, created_at: nowIso(), lines: [], payments: [],
    subtotal_rupiah: total, discount_rupiah: 0, cogs_rupiah: 0,
    customer_id: null, customer_name: null, supplier_name: null,
    category_name: null, ref_transaction_id: null, cash_received_rupiah: 0,
    change_rupiah: 0, bon_override_reason: null,
    supplier: "", paid: true, allocations: [], retur_allocations: [],
    pay_allocations: [], dp_id: null,
  };
  s.txs.push(tx);
  return tx;
}
function addCash(s: MockState, delta: number, wallet: string, tx: MockTx, reason: string) {
  s.cash.push({ id: s.seq.cash++, delta_rupiah: delta, wallet, reason,
    transaction_id: tx.id, kind: tx.kind, note: tx.note || null,
    category_name: tx.category_name, created_at: tx.created_at });
}
function addMove(s: MockState, item: Item, delta: number, avg: number,
                 txId: number | null, reason: string) {
  item.stock_milli += delta;
  s.moves.push({ id: s.seq.move++, item_id: item.id, delta_milli: delta,
    avg_cost_rupiah: avg, reason, transaction_id: txId,
    created_at: nowIso(), balance_milli: item.stock_milli });
}
function checkStock(s: MockState, needs: [number, number][]) {
  const agg = new Map<number, number>();
  for (const [item, qty] of needs) agg.set(item, (agg.get(item) ?? 0) + qty);
  for (const [itemId, qty] of agg) {
    const item = s.items.find((i) => i.id === itemId);
    if (!item) throw new Error("item tidak ditemukan");
    if (item.stock_milli < qty) {
      throw new Error(`stok ${item.name} tidak cukup: tersedia ${fmtQty(item.stock_milli)} ${item.unit}, dibutuhkan ${fmtQty(qty)} ${item.unit}`);
    }
  }
}
/** FIFO batch consumption; returns COGS (mirrors core consume_stock). */
function consumeStock(s: MockState, tx: MockTx, item: Item, qty: number): number {
  let left = qty; let cogs = 0;
  for (const b of s.batches.filter((x) => x.menu_item_id === item.id
      && x.status === "posted" && x.remaining_qty_milli > 0)) {
    if (left <= 0) break;
    const take = Math.min(left, b.remaining_qty_milli);
    b.remaining_qty_milli -= take;
    tx.allocations.push({ batch_id: b.id, item_id: item.id, qty_milli: take, hpp_rupiah: b.hpp_rupiah });
    cogs += Math.trunc((take * b.hpp_rupiah) / 1000);
    left -= take;
  }
  if (left > 0) cogs += Math.trunc((left * item.avg_cost_rupiah) / 1000);
  addMove(s, item, -qty, item.avg_cost_rupiah, tx.id, "penjualan");
  return cogs;
}
function restoreStock(s: MockState, tx: MockTx, saleTx: MockTx, item: Item, qty: number): number {
  let left = qty; let cogs = 0;
  for (const a of saleTx.allocations.filter((x) => x.item_id === item.id && x.qty_milli > 0)) {
    if (left <= 0) break;
    const take = Math.min(left, a.qty_milli);
    const batch = s.batches.find((b) => b.id === a.batch_id);
    if (batch) batch.remaining_qty_milli += take;
    a.qty_milli -= take;
    tx.retur_allocations.push({ batch_id: a.batch_id, item_id: item.id, qty_milli: take, hpp_rupiah: a.hpp_rupiah });
    cogs += Math.trunc((take * a.hpp_rupiah) / 1000);
    left -= take;
  }
  if (left > 0) cogs += Math.trunc((left * item.avg_cost_rupiah) / 1000);
  addMove(s, item, qty, item.avg_cost_rupiah, tx.id, "retur");
  return cogs;
}
const walletFor = (method: string) =>
  method === "tunai" ? "laci" : method === "qris" ? "qris" : null;
const detailOf = (t: MockTx): TxDetail => {
  const { supplier: _s, paid: _p, allocations: _a, retur_allocations: _r,
    pay_allocations: _pa, dp_id: _d, retur_lines: _rl, ...detail } = t;
  return { ...detail, note: [t.supplier, t.note].filter(Boolean).join(" · ") };
};

const mock = {
  getProfile(): Profile {
    const s = loadMock();
    return s.profile ?? { owner_name: "", store_name: "", business_type: "", opening_cash_rupiah: 0, exists: false };
  },
  setProfile(owner: string, store: string, businessType: string, openingCash: number): Profile {
    const s = loadMock();
    if (openingCash < 0) throw new Error("kas awal tidak boleh negatif");
    const existed = s.profile?.exists ?? false;
    s.profile = {
      owner_name: owner, store_name: store, business_type: businessType,
      opening_cash_rupiah: existed ? s.profile!.opening_cash_rupiah : openingCash,
      exists: true,
    };
    if (!existed && openingCash !== 0 && s.idem["opening-cash"] === undefined) {
      const tx = mkTx(s, "modal", openingCash);
      tx.note = "kas awal";
      addCash(s, openingCash, "laci", tx, "kas awal");
      s.idem["opening-cash"] = tx.id;
    }
    saveMock(s);
    return s.profile;
  },
  listItems(includeInactive: boolean): Item[] {
    return loadMock().items.filter((i) => includeInactive || i.active)
      .sort((a, b) => a.name.localeCompare(b.name));
  },
  createItemFull(a: {
    name: string; kind: string; unit: string; sellPriceRupiah: number;
    minStockMilli: number; openingStockMilli: number; openingCostRupiah: number;
    barcode?: string | null; wholesalePriceRupiah?: number; wholesaleMinQtyMilli?: number;
  }): Item {
    const s = loadMock();
    if (!a.name.trim()) throw new Error("nama item wajib diisi");
    if (/\b(gas|listrik)\b/i.test(a.name) || /listrik/i.test(a.name)) {
      throw new Error("Gas/listrik adalah biaya operasional, bukan stok — catat lewat Kas (Catat Biaya)");
    }
    if (s.items.some((i) => i.name === a.name.trim() && i.kind === a.kind)) {
      throw new Error("item dengan nama dan jenis itu sudah ada");
    }
    const barcode = a.barcode?.trim() || null;
    if (barcode && s.items.some((i) => i.barcode === barcode)) {
      throw new Error("barcode sudah dipakai item lain");
    }
    const avg = a.openingStockMilli > 0
      ? Math.trunc((a.openingCostRupiah * 1000) / a.openingStockMilli) : 0;
    const item: Item = {
      id: s.seq.item++, name: a.name.trim(), kind: a.kind, unit: a.unit,
      sell_price_rupiah: a.sellPriceRupiah, avg_cost_rupiah: avg,
      stock_milli: 0, min_stock_milli: a.minStockMilli,
      active: true, last_buy_price_rupiah: 0, usage_count: 0, units: [],
      barcode, wholesale_price_rupiah: a.wholesalePriceRupiah ?? 0,
      wholesale_min_qty_milli: a.wholesaleMinQtyMilli ?? 10_000,
      last_hpp_rupiah: 0, variants: [],
    };
    s.items.push(item);
    if (a.openingStockMilli > 0) {
      const tx = mkTx(s, "penyesuaian", a.openingCostRupiah);
      tx.note = "Stok awal";
      tx.lines.push({ item_id: item.id, item_name: item.name, unit: item.unit,
        qty_milli: a.openingStockMilli, unit_price_rupiah: avg,
        package_id: null, variant_id: null, variant_name: null,
        discount_rupiah: 0, cogs_rupiah: 0, note: null });
      addMove(s, item, a.openingStockMilli, avg, tx.id, "Stok awal");
    }
    saveMock(s);
    return item;
  },
  updateItem(id: number, a: { name: string; kind: string; unit: string; sellPriceRupiah: number; minStockMilli: number }): Item {
    const s = loadMock();
    const item = s.items.find((i) => i.id === id);
    if (!item) throw new Error("item tidak ditemukan");
    if (s.items.some((i) => i.id !== id && i.name === a.name.trim() && i.kind === a.kind)) {
      throw new Error("item dengan nama dan jenis itu sudah ada");
    }
    Object.assign(item, {
      name: a.name.trim(), kind: a.kind, unit: a.unit,
      sell_price_rupiah: a.sellPriceRupiah, min_stock_milli: a.minStockMilli,
    });
    for (const v of item.variants) v.price_rupiah = item.sell_price_rupiah + v.price_delta_rupiah;
    saveMock(s);
    return item;
  },
  updateItemPricing(id: number, a: {
    sellPriceRupiah: number; wholesalePriceRupiah: number;
    wholesaleMinQtyMilli: number; barcode: string | null;
  }): Item {
    const s = loadMock();
    const item = s.items.find((i) => i.id === id);
    if (!item) throw new Error("item tidak ditemukan");
    if (a.sellPriceRupiah < 0 || a.wholesalePriceRupiah < 0) {
      throw new Error("harga tidak boleh negatif");
    }
    if (a.wholesalePriceRupiah > 0 && a.wholesaleMinQtyMilli <= 0) {
      throw new Error("ambang grosir harus lebih dari nol");
    }
    const barcode = a.barcode?.trim() || null;
    if (barcode && s.items.some((i) => i.id !== id && i.barcode === barcode)) {
      throw new Error("barcode sudah dipakai item lain");
    }
    Object.assign(item, {
      sell_price_rupiah: a.sellPriceRupiah,
      wholesale_price_rupiah: a.wholesalePriceRupiah,
      wholesale_min_qty_milli: a.wholesaleMinQtyMilli, barcode,
    });
    for (const v of item.variants) v.price_rupiah = item.sell_price_rupiah + v.price_delta_rupiah;
    saveMock(s);
    return item;
  },
  findByBarcode(barcode: string): Item | null {
    const code = barcode.trim();
    if (!code) return null;
    return loadMock().items.find((i) => i.barcode === code) ?? null;
  },
  setItemActive(id: number, active: boolean): Item {
    const s = loadMock();
    const item = s.items.find((i) => i.id === id);
    if (!item) throw new Error("item tidak ditemukan");
    item.active = active;
    saveMock(s);
    return item;
  },
  addItemUnit(itemId: number, unitName: string, factorMilli: number): Item {
    const s = loadMock();
    const item = s.items.find((i) => i.id === itemId);
    if (!item) throw new Error("item tidak ditemukan");
    if (factorMilli <= 0) throw new Error("konversi satuan harus lebih dari nol");
    item.units = [...item.units.filter((u) => u.unit_name !== unitName),
      { unit_name: unitName, factor_milli: factorMilli }];
    saveMock(s);
    return item;
  },
  addVariant(itemId: number, name: string, priceDeltaRupiah: number): Item {
    const s = loadMock();
    const item = s.items.find((i) => i.id === itemId);
    if (!item) throw new Error("item tidak ditemukan");
    if (!name.trim()) throw new Error("nama varian wajib diisi");
    if (item.sell_price_rupiah + priceDeltaRupiah < 0) {
      throw new Error("harga varian tidak boleh negatif");
    }
    item.variants.push({ id: s.seq.variant++, item_id: itemId, name: name.trim(),
      price_delta_rupiah: priceDeltaRupiah,
      price_rupiah: item.sell_price_rupiah + priceDeltaRupiah });
    saveMock(s);
    return item;
  },
  updateVariant(variantId: number, name: string, priceDeltaRupiah: number): Item {
    const s = loadMock();
    const item = s.items.find((i) => i.variants.some((v) => v.id === variantId));
    if (!item) throw new Error("varian tidak ditemukan");
    if (item.sell_price_rupiah + priceDeltaRupiah < 0) {
      throw new Error("harga varian tidak boleh negatif");
    }
    const v = item.variants.find((x) => x.id === variantId)!;
    v.name = name.trim(); v.price_delta_rupiah = priceDeltaRupiah;
    v.price_rupiah = item.sell_price_rupiah + priceDeltaRupiah;
    saveMock(s);
    return item;
  },
  deleteVariant(variantId: number): void {
    const s = loadMock();
    const used = s.txs.some((t) => t.lines.some((l) => l.variant_id === variantId));
    if (used) throw new Error("varian sudah dipakai transaksi; ubah namanya saja");
    for (const item of s.items) {
      item.variants = item.variants.filter((v) => v.id !== variantId);
    }
    saveMock(s);
  },
  purchaseMulti(a: {
    lines: PurchaseLine[]; payLater: boolean; supplierName: string;
    note: string; idempotencyKey: string;
  }): TxSummary {
    const s = loadMock();
    const seen = s.idem[a.idempotencyKey];
    if (seen !== undefined) {
      const prev = s.txs.find((t) => t.id === seen);
      if (prev) return summary(prev);
    }
    if (a.lines.length === 0) throw new Error("belanja harus punya minimal satu baris");
    for (const l of a.lines) {
      const item = s.items.find((i) => i.id === l.item_id);
      if (!item) throw new Error("item belanja tidak ditemukan");
      if (l.qty_milli <= 0) throw new Error("qty belanja harus lebih dari nol");
      if (!item.active) throw new Error("item nonaktif tidak bisa dibelanjakan");
    }
    const total = a.lines.reduce((sum, l) => sum + l.total_cost_rupiah, 0);
    const tx = mkTx(s, "belanja", total);
    tx.note = a.note; tx.supplier = a.supplierName.trim();
    tx.supplier_name = tx.supplier || null; tx.paid = !a.payLater;
    for (const l of a.lines) {
      const item = s.items.find((i) => i.id === l.item_id)!;
      const newStock = item.stock_milli + l.qty_milli;
      item.avg_cost_rupiah = item.stock_milli > 0
        ? Math.trunc((item.stock_milli * item.avg_cost_rupiah + l.total_cost_rupiah * 1000) / newStock)
        : Math.trunc((l.total_cost_rupiah * 1000) / l.qty_milli);
      item.last_buy_price_rupiah = Math.trunc((l.total_cost_rupiah * 1000) / l.qty_milli);
      item.usage_count += 1;
      tx.lines.push({ item_id: item.id, item_name: item.name, unit: item.unit,
        qty_milli: l.qty_milli, unit_price_rupiah: item.last_buy_price_rupiah,
        package_id: null, variant_id: null, variant_name: null,
        discount_rupiah: 0, cogs_rupiah: 0, note: null });
      addMove(s, item, l.qty_milli, item.avg_cost_rupiah, tx.id, "belanja");
    }
    if (a.payLater) {
      tx.payments = [{ method: "hutang", amount_rupiah: total }];
      const sup = tx.supplier ? ensureSupplier(s, tx.supplier) : null;
      s.payables.push({ id: s.seq.payable++, supplier_id: sup,
        supplier_name: tx.supplier || null, transaction_id: tx.id,
        amount_rupiah: total, remaining_rupiah: total, due_date: null,
        status: "open", created_at: tx.created_at });
    } else {
      tx.payments = [{ method: "tunai", amount_rupiah: total }];
      addCash(s, -total, "laci", tx, "belanja");
    }
    s.idem[a.idempotencyKey] = tx.id;
    saveMock(s);
    return summary(tx);
  },
  listTransactions(kind: string | null): TxSummary[] {
    return loadMock().txs.filter((t) => kind === null || t.kind === kind)
      .sort((x, y) => y.id - x.id).slice(0, 100).map(summary);
  },
  getTransaction(id: number): TxDetail {
    const t = loadMock().txs.find((x) => x.id === id);
    if (!t) throw new Error("transaksi tidak ditemukan");
    return detailOf(t);
  },
  opname(itemId: number, physicalMilli: number, reason: string,
         idempotencyKey?: string | null): number {
    const s = loadMock();
    if (idempotencyKey && s.idem[idempotencyKey] !== undefined) {
      return s.idem[idempotencyKey];
    }
    const item = s.items.find((i) => i.id === itemId);
    if (!item) throw new Error("item tidak ditemukan");
    if (!reason.trim()) throw new Error("opname wajib beralasan");
    if (physicalMilli < 0) throw new Error("stok fisik tidak boleh negatif");
    const delta = physicalMilli - item.stock_milli;
    const tx = mkTx(s, "penyesuaian", 0);
    tx.note = reason.trim();
    tx.lines.push({ item_id: item.id, item_name: item.name, unit: item.unit,
      qty_milli: delta, unit_price_rupiah: item.avg_cost_rupiah,
      package_id: null, variant_id: null, variant_name: null,
      discount_rupiah: 0, cogs_rupiah: 0, note: null });
    addMove(s, item, delta, item.avg_cost_rupiah, tx.id, reason.trim());
    if (idempotencyKey) s.idem[idempotencyKey] = tx.id;
    saveMock(s);
    return tx.id;
  },
  itemHistory(itemId: number): StockMove[] {
    const s = loadMock();
    if (!s.items.some((i) => i.id === itemId)) throw new Error("item tidak ditemukan");
    return s.moves.filter((m) => m.item_id === itemId).sort((x, y) => y.id - x.id);
  },
  shoppingList(): Item[] {
    return loadMock().items.filter(isLow)
      .sort((a, b) => a.stock_milli - b.stock_milli || a.name.localeCompare(b.name));
  },
  dashboard(): Dashboard {
    const s = loadMock();
    const live = s.txs.filter((t) => t.status === "posted");
    const saldo = s.cash.reduce((sum, e) => sum + e.delta_rupiah, 0);
    const laba = live.reduce((sum, t) => sum + (
      t.kind === "penjualan" ? t.total_rupiah - t.cogs_rupiah
      : t.kind === "pendapatan" ? t.total_rupiah
      : t.kind === "biaya" ? -t.total_rupiah
      : t.kind === "retur" ? -(t.total_rupiah - t.cogs_rupiah) : 0), 0);
    const dayKey = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const trend7: TrendDay[] = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(); d.setDate(d.getDate() - (6 - i));
      const key = dayKey(d);
      return { date: key, total_rupiah: live
        .filter((t) => t.kind === "penjualan" && dayKey(new Date(t.created_at)) === key)
        .reduce((sum, t) => sum + t.total_rupiah, 0) };
    });
    return {
      saldo_rupiah: saldo, laba_bersih_rupiah: laba,
      piutang_rupiah: s.receivables.filter((r) => r.status === "open")
        .reduce((sum, r) => sum + r.remaining_rupiah, 0),
      hutang_rupiah: s.payables.filter((p) => p.status === "open")
        .reduce((sum, p) => sum + p.remaining_rupiah, 0),
      item_count: s.items.filter((i) => i.active).length,
      penjualan_hari_ini_rupiah: trend7[6].total_rupiah,
      low_stock_count: s.items.filter(isLow).length,
      cash_tunai_rupiah: s.cash.filter((e) => e.wallet === "laci")
        .reduce((sum, e) => sum + e.delta_rupiah, 0),
      cash_qris_rupiah: s.cash.filter((e) => e.wallet === "qris")
        .reduce((sum, e) => sum + e.delta_rupiah, 0),
      trend7,
      recent: s.txs.filter((t) => t.kind !== "void")
        .sort((x, y) => y.id - x.id).slice(0, 10).map(summary),
    };
  },
  resetAllData() {
    const s = loadMock();
    const settings = s.settings;
    saveMock({ ...emptyMock(), settings });
  },
  getSetting(key: string): string | null { return loadMock().settings[key] ?? null; },
  setSetting(key: string, value: string) {
    const s = loadMock();
    s.settings[key] = value;
    saveMock(s);
  },

  /* ---------------- S4 resep + produksi ---------------- */
  setRecipe(menuItemId: number, yieldMilli: number, lines: RecipeLineInput[]): void {
    const s = loadMock();
    if (yieldMilli <= 0) throw new Error("hasil resep harus lebih dari nol");
    if (lines.length === 0) throw new Error("resep harus punya minimal satu bahan");
    const menu = s.items.find((i) => i.id === menuItemId);
    if (!menu) throw new Error("menu tidak ditemukan");
    if (!["menu", "produk"].includes(menu.kind)) {
      throw new Error("resep hanya untuk menu/produk jadi");
    }
    const seen = new Set<number>();
    for (const l of lines) {
      if (l.qty_milli <= 0) throw new Error("qty bahan resep harus lebih dari nol");
      if (l.item_id === menuItemId) throw new Error("menu tidak bisa jadi bahan resepnya sendiri");
      if (seen.has(l.item_id)) throw new Error("bahan yang sama tidak boleh dobel di resep");
      seen.add(l.item_id);
      const ing = s.items.find((i) => i.id === l.item_id);
      if (!ing) throw new Error("bahan resep tidak ditemukan");
      if (/listrik/i.test(ing.name) || /\bgas\b/i.test(ing.name)) {
        throw new Error("Gas/listrik adalah biaya operasional, bukan stok — catat lewat Kas (Catat Biaya)");
      }
    }
    s.recipes[String(menuItemId)] = { yield_milli: yieldMilli, lines };
    saveMock(s);
  },
  getRecipe(menuItemId: number): Recipe | null {
    const s = loadMock();
    const r = s.recipes[String(menuItemId)];
    if (!r) return null;
    const menu = s.items.find((i) => i.id === menuItemId);
    if (!menu) return null;
    const lines: RecipeLine[] = r.lines.map((l) => {
      const ing = s.items.find((i) => i.id === l.item_id)!;
      return { item_id: ing.id, item_name: ing.name, unit: ing.unit,
        kind: ing.kind, qty_milli: l.qty_milli,
        avg_cost_rupiah: ing.avg_cost_rupiah, stock_milli: ing.stock_milli };
    });
    const est = lines.reduce((sum, l) =>
      sum + Math.trunc((l.qty_milli * l.avg_cost_rupiah) / 1000), 0);
    return { menu_item_id: menuItemId, menu_name: menu.name,
      yield_milli: r.yield_milli, lines, est_cost_rupiah: est,
      est_hpp_rupiah: Math.trunc((est * 1000) / r.yield_milli) };
  },
  listRecipes(): Recipe[] {
    return Object.keys(loadMock().recipes)
      .map((id) => mock.getRecipe(Number(id))).filter((r): r is Recipe => r !== null);
  },
  produce(menuItemId: number, outputQtyMilli: number, note: string | null,
          idempotencyKey: string | null): ProductionResult {
    const s = loadMock();
    if (idempotencyKey && s.idem[idempotencyKey] !== undefined) {
      return mock.productionResult(s, s.idem[idempotencyKey]);
    }
    if (outputQtyMilli <= 0) throw new Error("jumlah hasil produksi harus lebih dari nol");
    const recipe = mock.getRecipe(menuItemId);
    if (!recipe) throw new Error("menu ini belum punya resep; buat resep dulu");
    const needs: [number, number][] = [];
    for (const l of recipe.lines) {
      const num = l.qty_milli * outputQtyMilli;
      if (num % recipe.yield_milli !== 0) {
        throw new Error(`jumlah hasil tidak sebanding resep untuk bahan ${l.item_name} (resep per ${fmtQty(recipe.yield_milli)} hasil)`);
      }
      needs.push([l.item_id, num / recipe.yield_milli]);
    }
    checkStock(s, needs);
    const menu = s.items.find((i) => i.id === menuItemId)!;
    const lines: ProductionLine[] = needs.map(([itemId, qty]) => {
      const ing = s.items.find((i) => i.id === itemId)!;
      return { item_id: itemId, item_name: ing.name, unit: ing.unit,
        qty_milli: qty, avg_cost_rupiah: ing.avg_cost_rupiah,
        cost_rupiah: Math.trunc((qty * ing.avg_cost_rupiah) / 1000) };
    });
    const totalCost = lines.reduce((sum, l) => sum + l.cost_rupiah, 0);
    const hpp = Math.trunc((totalCost * 1000) / outputQtyMilli);
    const tx = mkTx(s, "produksi", totalCost);
    tx.cogs_rupiah = totalCost; tx.note = note ?? "";
    const batch: MockBatch = { id: s.seq.batch++, transaction_id: tx.id,
      menu_item_id: menuItemId, output_qty_milli: outputQtyMilli,
      remaining_qty_milli: outputQtyMilli, total_cost_rupiah: totalCost,
      hpp_rupiah: hpp, status: "posted", created_at: tx.created_at, lines };
    s.batches.push(batch);
    for (const l of lines) {
      const ing = s.items.find((i) => i.id === l.item_id)!;
      addMove(s, ing, -l.qty_milli, l.avg_cost_rupiah, tx.id, "produksi");
      tx.lines.push({ item_id: l.item_id, item_name: l.item_name, unit: l.unit,
        qty_milli: l.qty_milli, unit_price_rupiah: l.avg_cost_rupiah,
        package_id: null, variant_id: null, variant_name: null,
        discount_rupiah: 0, cogs_rupiah: l.cost_rupiah, note: null });
    }
    menu.avg_cost_rupiah = menu.stock_milli > 0
      ? Math.trunc((menu.stock_milli * menu.avg_cost_rupiah + totalCost * 1000)
          / (menu.stock_milli + outputQtyMilli))
      : Math.trunc((totalCost * 1000) / outputQtyMilli);
    menu.last_hpp_rupiah = hpp;
    addMove(s, menu, outputQtyMilli, hpp, tx.id, "produksi");
    if (idempotencyKey) s.idem[idempotencyKey] = tx.id;
    saveMock(s);
    return { transaction_id: tx.id, batch_id: batch.id, menu_item_id: menuItemId,
      menu_name: menu.name, output_qty_milli: outputQtyMilli,
      total_cost_rupiah: totalCost, hpp_rupiah: hpp, lines };
  },
  productionResult(s: MockState, txId: number): ProductionResult {
    const b = s.batches.find((x) => x.transaction_id === txId);
    if (!b) throw new Error("produksi tidak ditemukan");
    const menu = s.items.find((i) => i.id === b.menu_item_id);
    return { transaction_id: txId, batch_id: b.id, menu_item_id: b.menu_item_id,
      menu_name: menu?.name ?? "", output_qty_milli: b.output_qty_milli,
      total_cost_rupiah: b.total_cost_rupiah, hpp_rupiah: b.hpp_rupiah,
      lines: b.lines };
  },
  listProductions(): ProductionSummary[] {
    const s = loadMock();
    return [...s.batches].sort((a, b) => b.id - a.id).slice(0, 100).map((b) => {
      const menu = s.items.find((i) => i.id === b.menu_item_id);
      const tx = s.txs.find((t) => t.id === b.transaction_id);
      return { transaction_id: b.transaction_id, batch_id: b.id,
        menu_item_id: b.menu_item_id, menu_name: menu?.name ?? "",
        unit: menu?.unit ?? "pcs", output_qty_milli: b.output_qty_milli,
        remaining_qty_milli: b.remaining_qty_milli,
        total_cost_rupiah: b.total_cost_rupiah, hpp_rupiah: b.hpp_rupiah,
        status: b.status, note: tx?.note || null, created_at: b.created_at };
    });
  },
  getProduction(txId: number): ProductionDetail {
    const s = loadMock();
    const sum = mock.listProductions().find((p) => p.transaction_id === txId);
    if (!sum) throw new Error("produksi tidak ditemukan");
    const b = s.batches.find((x) => x.transaction_id === txId)!;
    const tx = s.txs.find((t) => t.id === txId);
    return { ...sum, void_reason: tx?.void_reason ?? null, lines: b.lines };
  },

  /* ---------------- paket / pelanggan / supplier ---------------- */
  savePackage(id: number | null, name: string, priceRupiah: number,
              components: PackageComponentInput[]): number {
    const s = loadMock();
    if (!name.trim()) throw new Error("nama paket wajib diisi");
    if (priceRupiah < 0) throw new Error("harga paket tidak boleh negatif");
    if (components.length === 0) throw new Error("paket harus punya minimal satu komponen");
    const seen = new Set<number>();
    for (const c of components) {
      if (c.qty_milli <= 0) throw new Error("qty komponen paket harus lebih dari nol");
      if (seen.has(c.item_id)) throw new Error("komponen yang sama tidak boleh dobel di paket");
      seen.add(c.item_id);
      if (!s.items.some((i) => i.id === c.item_id)) throw new Error("komponen paket tidak ditemukan");
    }
    const comps: PackageComponent[] = components.map((c) => {
      const item = s.items.find((i) => i.id === c.item_id)!;
      return { item_id: c.item_id, item_name: item.name, unit: item.unit,
        qty_milli: c.qty_milli, stock_milli: item.stock_milli };
    });
    let pkgId: number;
    if (id != null) {
      const pkg = s.packages.find((p) => p.id === id);
      if (!pkg) throw new Error("paket tidak ditemukan");
      pkg.name = name.trim(); pkg.price_rupiah = priceRupiah; pkg.components = comps;
      pkgId = id;
    } else {
      pkgId = s.seq.package++;
      s.packages.push({ id: pkgId, name: name.trim(), price_rupiah: priceRupiah,
        active: true, components: comps });
    }
    saveMock(s);
    return pkgId;
  },
  listPackages(includeInactive: boolean): Package[] {
    const s = loadMock();
    return s.packages.filter((p) => includeInactive || p.active)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => ({ ...p, components: p.components.map((c) => ({
        ...c, stock_milli: s.items.find((i) => i.id === c.item_id)?.stock_milli ?? 0,
      })) }));
  },
  setPackageActive(id: number, active: boolean): void {
    const s = loadMock();
    const pkg = s.packages.find((p) => p.id === id);
    if (!pkg) throw new Error("paket tidak ditemukan");
    pkg.active = active;
    saveMock(s);
  },
  listCustomers(): Customer[] {
    const s = loadMock();
    return s.customers.map((c) => {
      const open = s.receivables.filter((r) => r.customer_id === c.id && r.status === "open");
      const dues = open.map((r) => r.due_date).filter((x): x is string => !!x).sort();
      return { ...c,
        outstanding_rupiah: open.reduce((sum, r) => sum + r.remaining_rupiah, 0),
        open_count: open.length, nearest_due_date: dues[0] ?? null };
    }).sort((a, b) => a.name.localeCompare(b.name));
  },
  saveCustomer(id: number | null, name: string, whatsapp: string | null,
               bonLimitRupiah: number): number {
    const s = loadMock();
    if (!name.trim()) throw new Error("nama pelanggan wajib diisi");
    if (bonLimitRupiah < 0) throw new Error("batas bon tidak boleh negatif");
    if (s.customers.some((c) => c.id !== id
        && c.name.toLowerCase() === name.trim().toLowerCase())) {
      throw new Error("pelanggan dengan nama itu sudah ada");
    }
    let cid: number;
    if (id != null) {
      const c = s.customers.find((x) => x.id === id);
      if (!c) throw new Error("pelanggan tidak ditemukan");
      c.name = name.trim(); c.whatsapp = whatsapp; c.bon_limit_rupiah = bonLimitRupiah;
      cid = id;
    } else {
      cid = s.seq.customer++;
      s.customers.push({ id: cid, name: name.trim(), whatsapp,
        bon_limit_rupiah: bonLimitRupiah });
    }
    saveMock(s);
    return cid;
  },
  listSuppliers(): Supplier[] {
    const s = loadMock();
    return s.suppliers.map((sup) => {
      const open = s.payables.filter((p) => p.supplier_id === sup.id && p.status === "open");
      return { ...sup,
        outstanding_rupiah: open.reduce((sum, p) => sum + p.remaining_rupiah, 0),
        open_count: open.length };
    }).sort((a, b) => a.name.localeCompare(b.name));
  },
  saveSupplier(id: number | null, name: string, whatsapp: string | null): number {
    const s = loadMock();
    if (!name.trim()) throw new Error("nama supplier wajib diisi");
    let sid: number;
    if (id != null) {
      const sup = s.suppliers.find((x) => x.id === id);
      if (!sup) throw new Error("supplier tidak ditemukan");
      sup.name = name.trim(); sup.whatsapp = whatsapp;
      sid = id;
    } else {
      sid = ensureSupplier(s, name.trim());
      const sup = s.suppliers.find((x) => x.id === sid)!;
      if (whatsapp) sup.whatsapp = whatsapp;
    }
    saveMock(s);
    return sid;
  },
};

/* ---------------- mock kasir + kas (state-mutating helpers) ---------------- */

function checkoutInState(s: MockState, input: SaleInput, dpId: number | null): SaleResult {
  if (input.idempotency_key && s.idem[input.idempotency_key] !== undefined) {
    const t = s.txs.find((x) => x.id === s.idem[input.idempotency_key!])!;
    return { transaction_id: t.id, subtotal_rupiah: t.subtotal_rupiah,
      discount_rupiah: t.discount_rupiah, total_rupiah: t.total_rupiah,
      cogs_rupiah: t.cogs_rupiah, change_rupiah: t.change_rupiah,
      payments: t.payments };
  }
  if (input.lines.length === 0) throw new Error("keranjang kosong, tidak ada yang dijual");
  const totalDiscountInput = input.discount_rupiah ?? 0;
  if (totalDiscountInput < 0) throw new Error("diskon total tidak boleh negatif");
  interface Priced {
    item_id: number | null; package_id: number | null; variant_id: number | null;
    variant_name: string | null; name: string; unit: string; qty_milli: number;
    unit_price: number; discount: number; note: string | null;
    components: [number, number][];
  }
  const priced: Priced[] = [];
  const needs: [number, number][] = [];
  let subtotal = 0; let lineDiscounts = 0;
  for (const l of input.lines) {
    if (l.qty_milli <= 0) throw new Error("qty penjualan harus lebih dari nol");
    const discount = l.discount_rupiah ?? 0;
    if (discount < 0) throw new Error("diskon baris tidak boleh negatif");
    let name: string; let unit = "paket"; let unitPrice: number;
    let components: [number, number][]; let variantName: string | null = null;
    if (l.item_id != null && l.package_id == null) {
      const item = s.items.find((i) => i.id === l.item_id);
      if (!item) throw new Error("item penjualan tidak ditemukan");
      if (!item.active) throw new Error(`item ${item.name} nonaktif`);
      name = item.name; unit = item.unit;
      if (l.variant_id != null) {
        const v = item.variants.find((x) => x.id === l.variant_id);
        if (!v) throw new Error("varian bukan milik item ini");
        unitPrice = item.sell_price_rupiah + v.price_delta_rupiah;
        variantName = v.name;
      } else if (item.wholesale_price_rupiah > 0
          && l.qty_milli >= item.wholesale_min_qty_milli) {
        unitPrice = item.wholesale_price_rupiah;
      } else {
        unitPrice = item.sell_price_rupiah;
      }
      components = [[item.id, l.qty_milli]];
      needs.push([item.id, l.qty_milli]);
    } else if (l.package_id != null && l.item_id == null) {
      if (l.variant_id != null) throw new Error("paket tidak punya varian");
      const pkg = s.packages.find((p) => p.id === l.package_id);
      if (!pkg) throw new Error("paket tidak ditemukan");
      if (!pkg.active) throw new Error(`paket ${pkg.name} nonaktif`);
      name = pkg.name; unitPrice = pkg.price_rupiah;
      components = pkg.components.map((c) => {
        const num = c.qty_milli * l.qty_milli;
        if (num % 1000 !== 0) throw new Error("qty paket tidak sebanding komponennya");
        needs.push([c.item_id, num / 1000]);
        return [c.item_id, num / 1000] as [number, number];
      });
    } else {
      throw new Error("setiap baris harus tepat satu item atau paket");
    }
    if (unitPrice < 0) throw new Error("harga jual tidak boleh negatif");
    const gross = Math.trunc((l.qty_milli * unitPrice) / 1000);
    if (discount > gross) throw new Error(`diskon baris ${name} melebihi harga baris`);
    subtotal += gross; lineDiscounts += discount;
    priced.push({ item_id: l.item_id ?? null, package_id: l.package_id ?? null,
      variant_id: l.variant_id ?? null, variant_name: variantName, name, unit,
      qty_milli: l.qty_milli, unit_price: unitPrice, discount,
      note: l.note ?? null, components });
  }
  if (totalDiscountInput > subtotal - lineDiscounts) {
    throw new Error("diskon total melebihi subtotal setelah diskon baris");
  }
  const total = subtotal - lineDiscounts - totalDiscountInput;
  let paid = 0; let bonAmount = 0; let dpAmount = 0; let tunaiAmount = 0;
  for (const p of input.payments) {
    if (p.amount_rupiah <= 0) throw new Error("nominal pembayaran harus lebih dari nol");
    if (p.method === "tunai") tunaiAmount += p.amount_rupiah;
    else if (p.method === "bon") bonAmount += p.amount_rupiah;
    else if (p.method === "dp") dpAmount += p.amount_rupiah;
    else if (p.method !== "qris") throw new Error("metode pembayaran tidak dikenal");
    paid += p.amount_rupiah;
  }
  if (paid !== total) {
    throw new Error(`jumlah pembayaran harus sama persis dengan total (total Rp${total}, dibayar Rp${paid})`);
  }
  let change = 0;
  if (input.cash_received_rupiah != null) {
    if (input.cash_received_rupiah < tunaiAmount) {
      throw new Error("uang tunai diterima kurang dari porsi tunai");
    }
    change = input.cash_received_rupiah - tunaiAmount;
  }
  checkStock(s, needs);
  let dp: DpOrder | undefined;
  if (dpId != null) {
    dp = s.dps.find((x) => x.id === dpId);
    if (!dp) throw new Error("DP tidak ditemukan");
    if (dp.status !== "open") throw new Error("DP ini sudah dilunasi/dibatalkan");
    if (dpAmount !== dp.paid_rupiah) {
      throw new Error(`porsi DP harus sama dengan DP terbayar Rp${dp.paid_rupiah}`);
    }
  } else if (dpAmount > 0) {
    throw new Error("pembayaran DP hanya lewat pelunasan DP");
  }
  const customer = resolveCustomer(s, input.customer_id, input.customer_name,
    input.customer_whatsapp);
  if (bonAmount > 0) {
    if (customer === null) throw new Error("bon wajib atas nama pelanggan");
    const cust = s.customers.find((c) => c.id === customer)!;
    if (cust.bon_limit_rupiah > 0) {
      const outstanding = s.receivables
        .filter((r) => r.customer_id === customer && r.status === "open")
        .reduce((sum, r) => sum + r.remaining_rupiah, 0);
      const overrideOk = (input.bon_override_reason ?? "").trim().length > 0;
      const warnMode = s.settings["bon_limit_mode"] === "peringatan";
      if (outstanding + bonAmount > cust.bon_limit_rupiah && !overrideOk && !warnMode) {
        throw new Error(`bon melewati batas pelanggan (batas Rp${cust.bon_limit_rupiah}, bon berjalan Rp${outstanding}, bon baru Rp${bonAmount}); isi alasan override untuk melanjutkan`);
      }
    }
  }
  const tx = mkTx(s, "penjualan", total);
  tx.subtotal_rupiah = subtotal;
  tx.discount_rupiah = lineDiscounts + totalDiscountInput;
  tx.customer_id = customer;
  tx.customer_name = customer !== null
    ? s.customers.find((c) => c.id === customer)?.name ?? null : null;
  tx.note = input.note ?? "";
  tx.cash_received_rupiah = input.cash_received_rupiah ?? tunaiAmount;
  tx.change_rupiah = change;
  tx.bon_override_reason = input.bon_override_reason ?? null;
  let cogs = 0;
  for (const line of priced) {
    let lineCogs = 0;
    for (const [itemId, qty] of line.components) {
      const item = s.items.find((i) => i.id === itemId)!;
      lineCogs += consumeStock(s, tx, item, qty);
      item.usage_count += 1;
    }
    cogs += lineCogs;
    tx.lines.push({ item_id: line.item_id ?? 0, item_name: line.name,
      unit: line.unit, qty_milli: line.qty_milli,
      unit_price_rupiah: line.unit_price, package_id: line.package_id,
      variant_id: line.variant_id, variant_name: line.variant_name,
      discount_rupiah: line.discount, cogs_rupiah: lineCogs, note: line.note });
  }
  tx.cogs_rupiah = cogs;
  tx.payments = input.payments;
  for (const p of input.payments) {
    if (p.method === "tunai") addCash(s, p.amount_rupiah, "laci", tx, "penjualan");
    else if (p.method === "qris") addCash(s, p.amount_rupiah, "qris", tx, "penjualan");
    else if (p.method === "bon") {
      s.receivables.push({ id: s.seq.receivable++, customer_id: customer,
        customer_name: tx.customer_name, transaction_id: tx.id,
        amount_rupiah: p.amount_rupiah, remaining_rupiah: p.amount_rupiah,
        due_date: input.bon_due_date ?? null, status: "open",
        created_at: tx.created_at });
    }
  }
  if (dp) {
    dp.status = "settled"; dp.remaining_rupiah = 0;
    dp.sale_transaction_id = tx.id;
  }
  if (input.idempotency_key) s.idem[input.idempotency_key] = tx.id;
  return { transaction_id: tx.id, subtotal_rupiah: subtotal,
    discount_rupiah: tx.discount_rupiah, total_rupiah: total,
    cogs_rupiah: cogs, change_rupiah: change, payments: input.payments };
}

function voidInState(s: MockState, txId: number, reason: string): number {
  if (!reason.trim()) throw new Error("void wajib beralasan");
  const tx = s.txs.find((t) => t.id === txId);
  if (!tx) throw new Error("transaksi tidak ditemukan");
  if (tx.status === "voided") throw new Error("transaksi sudah di-void");
  if (tx.kind === "void") throw new Error("entri void tidak bisa di-void");
  if (tx.kind === "produksi") {
    const batch = s.batches.find((b) => b.transaction_id === txId && b.status === "posted");
    if (batch) {
      if (batch.remaining_qty_milli < batch.output_qty_milli) {
        throw new Error("void produksi ditolak: hasil batch ini sudah terjual sebagian");
      }
      batch.status = "voided"; batch.remaining_qty_milli = 0;
      const menu = s.items.find((i) => i.id === batch.menu_item_id);
      if (menu) {
        const latest = [...s.batches].filter((b) => b.menu_item_id === menu.id
          && b.status === "posted").at(-1);
        menu.last_hpp_rupiah = latest?.hpp_rupiah ?? 0;
      }
    }
  } else if (tx.kind === "penjualan") {
    if (s.txs.some((t) => t.kind === "retur" && t.status === "posted"
        && t.ref_transaction_id === txId)) {
      throw new Error("void penjualan ditolak: penjualan ini sudah diretur");
    }
    if (s.receivables.some((r) => r.transaction_id === txId
        && r.remaining_rupiah < r.amount_rupiah && r.status !== "voided")) {
      throw new Error("void penjualan ditolak: bon penjualan ini sudah dibayar sebagian");
    }
    for (const a of tx.allocations) {
      const batch = s.batches.find((b) => b.id === a.batch_id);
      if (batch) batch.remaining_qty_milli += a.qty_milli;
    }
    for (const dp of s.dps.filter((x) => x.sale_transaction_id === txId
        && x.status === "settled")) {
      dp.status = "open"; dp.sale_transaction_id = null;
      dp.remaining_rupiah = Math.max(0, dp.total_rupiah - dp.paid_rupiah);
    }
  } else if (tx.kind === "belanja") {
    if (s.payables.some((p) => p.transaction_id === txId
        && p.remaining_rupiah < p.amount_rupiah && p.status !== "voided")) {
      throw new Error("void belanja ditolak: hutang belanja ini sudah dibayar sebagian");
    }
  } else if (tx.kind === "retur") {
    for (const a of tx.retur_allocations) {
      const batch = s.batches.find((b) => b.id === a.batch_id);
      if (batch) batch.remaining_qty_milli -= a.qty_milli;
      const sale = s.txs.find((t) => t.id === tx.ref_transaction_id);
      const alloc = sale?.allocations.find((x) => x.batch_id === a.batch_id);
      if (alloc) alloc.qty_milli += a.qty_milli;
      else sale?.allocations.push({ ...a });
    }
    const bonRefund = tx.payments.filter((p) => p.method === "bon")
      .reduce((sum, p) => sum + p.amount_rupiah, 0);
    if (bonRefund > 0) {
      const recv = s.receivables.find((r) =>
        r.transaction_id === tx.ref_transaction_id && r.status !== "voided");
      if (recv) { recv.remaining_rupiah += bonRefund; recv.status = "open"; }
    }
  } else if (tx.kind === "pelunasan") {
    for (const a of tx.pay_allocations) {
      const row = a.kind === "receivable"
        ? s.receivables.find((r) => r.id === a.id)
        : s.payables.find((p) => p.id === a.id);
      if (row && row.status !== "voided") {
        row.remaining_rupiah += a.amount_rupiah; row.status = "open";
      }
    }
    if (tx.dp_id != null) {
      const dp = s.dps.find((x) => x.id === tx.dp_id);
      if (dp && dp.status !== "voided") {
        dp.paid_rupiah -= tx.total_rupiah;
        dp.remaining_rupiah += tx.total_rupiah;
        dp.status = "open";
      }
    }
  } else if (tx.kind === "dp") {
    const dp = s.dps.find((x) => x.transaction_id === txId);
    if (dp) {
      if (dp.status === "settled") {
        throw new Error("void DP ditolak: DP sudah dilunasi jadi penjualan");
      }
      if (dp.paid_rupiah > tx.total_rupiah) {
        throw new Error("void DP ditolak: sudah ada pelunasan DP, void pelunasannya dulu");
      }
      dp.status = "voided";
    }
  }
  // Stock reversal, never into negative.
  const moves = s.moves.filter((m) => m.transaction_id === txId);
  const net = new Map<number, number>();
  for (const m of moves) net.set(m.item_id, (net.get(m.item_id) ?? 0) - m.delta_milli);
  for (const [itemId, delta] of net) {
    const item = s.items.find((i) => i.id === itemId);
    if (item && item.stock_milli + delta < 0) {
      throw new Error(`void ditolak: stok ${item.name} sudah terpakai, pembalikan membuat stok minus`);
    }
  }
  const reversal = mkTx(s, "void", 0);
  reversal.ref_transaction_id = txId;
  reversal.void_reason = reason;
  reversal.note = reason;
  for (const m of moves) {
    const item = s.items.find((i) => i.id === m.item_id);
    if (item) addMove(s, item, -m.delta_milli, m.avg_cost_rupiah, reversal.id, "void");
  }
  for (const e of s.cash.filter((x) => x.transaction_id === txId)) {
    addCash(s, -e.delta_rupiah, e.wallet, reversal, "void");
  }
  for (const r of s.receivables.filter((x) => x.transaction_id === txId && x.status === "open")) {
    r.status = "voided"; r.remaining_rupiah = 0;
  }
  for (const p of s.payables.filter((x) => x.transaction_id === txId && x.status === "open")) {
    p.status = "voided"; p.remaining_rupiah = 0;
  }
  tx.status = "voided";
  tx.void_reason = reason;
  return reversal.id;
}

const mock2 = {
  checkout(input: SaleInput): SaleResult {
    const s = loadMock();
    const r = checkoutInState(s, input, null);
    saveMock(s);
    return r;
  },
  voidTransaction(txId: number, reason: string): TxDetail {
    const s = loadMock();
    voidInState(s, txId, reason);
    saveMock(s);
    return detailOf(s.txs.find((t) => t.id === txId)!);
  },
  holdOrder(name: string, payloadJson: string, totalRupiah: number,
            idempotencyKey: string | null): number {
    const s = loadMock();
    if (!name.trim()) throw new Error("pesanan tertahan wajib bernama/nomor");
    if (!payloadJson.trim()) throw new Error("isi pesanan tertahan kosong");
    if (idempotencyKey && s.idem[`held:${idempotencyKey}`] !== undefined) {
      return s.idem[`held:${idempotencyKey}`];
    }
    const id = s.seq.held++;
    s.held.push({ id, name: name.trim(), payload_json: payloadJson,
      total_rupiah: totalRupiah, created_at: nowIso(), updated_at: nowIso() });
    if (idempotencyKey) s.idem[`held:${idempotencyKey}`] = id;
    saveMock(s);
    return id;
  },
  updateHeldOrder(id: number, name: string, payloadJson: string, totalRupiah: number): void {
    const s = loadMock();
    const held = s.held.find((h) => h.id === id);
    if (!held) throw new Error("pesanan tertahan tidak ditemukan");
    held.name = name.trim(); held.payload_json = payloadJson;
    held.total_rupiah = totalRupiah; held.updated_at = nowIso();
    saveMock(s);
  },
  listHeldOrders(): HeldOrder[] {
    return [...loadMock().held].sort((a, b) => b.id - a.id);
  },
  getHeldOrder(id: number): HeldOrder {
    const held = loadMock().held.find((h) => h.id === id);
    if (!held) throw new Error("pesanan tertahan tidak ditemukan");
    return held;
  },
  deleteHeldOrder(id: number): void {
    const s = loadMock();
    if (!s.held.some((h) => h.id === id)) throw new Error("pesanan tertahan tidak ditemukan");
    s.held = s.held.filter((h) => h.id !== id);
    saveMock(s);
  },
  saveCartDraft(payloadJson: string): void {
    if (!payloadJson.trim()) throw new Error("draf keranjang kosong");
    const s = loadMock();
    s.draft = payloadJson;
    saveMock(s);
  },
  getCartDraft(): string | null { return loadMock().draft; },
  clearCartDraft(): void {
    const s = loadMock();
    s.draft = null;
    saveMock(s);
  },
  createDp(input: CreateDpInput): DpOrder {
    const s = loadMock();
    if (input.idempotency_key && s.idem[input.idempotency_key] !== undefined) {
      const dp = s.dps.find((x) => x.transaction_id === s.idem[input.idempotency_key!]);
      if (dp) return dp;
    }
    if (input.total_rupiah <= 0) throw new Error("total pesanan DP harus lebih dari nol");
    if (input.dp_rupiah <= 0 || input.dp_rupiah >= input.total_rupiah) {
      throw new Error("DP harus lebih dari nol dan kurang dari total pesanan");
    }
    const wallet = walletFor(input.method);
    if (!wallet) throw new Error("metode DP harus tunai atau QRIS");
    const customer = resolveCustomer(s, input.customer_id, input.customer_name,
      input.customer_whatsapp);
    if (customer === null) throw new Error("DP wajib atas nama pelanggan");
    const tx = mkTx(s, "dp", input.dp_rupiah);
    tx.customer_id = customer;
    tx.customer_name = s.customers.find((c) => c.id === customer)?.name ?? null;
    tx.note = input.order_name ?? "";
    tx.payments = [{ method: input.method, amount_rupiah: input.dp_rupiah }];
    addCash(s, input.dp_rupiah, wallet, tx, "dp");
    const dp: DpOrder = { id: s.seq.dp++, transaction_id: tx.id,
      customer_id: customer, customer_name: tx.customer_name,
      order_name: input.order_name ?? "", total_rupiah: input.total_rupiah,
      paid_rupiah: input.dp_rupiah,
      remaining_rupiah: input.total_rupiah - input.dp_rupiah,
      status: "open", sale_transaction_id: null,
      due_date: input.due_date ?? null, created_at: tx.created_at };
    s.dps.push(dp);
    if (input.idempotency_key) s.idem[input.idempotency_key] = tx.id;
    saveMock(s);
    return dp;
  },
  getDp(id: number): DpOrder {
    const dp = loadMock().dps.find((x) => x.id === id);
    if (!dp) throw new Error("DP tidak ditemukan");
    return dp;
  },
  listDps(includeSettled: boolean): DpOrder[] {
    return loadMock().dps.filter((x) => includeSettled || x.status === "open")
      .sort((a, b) => b.id - a.id);
  },
  payDp(dpId: number, amount: number, method: string,
        idempotencyKey: string | null): DpOrder {
    const s = loadMock();
    if (idempotencyKey && s.idem[idempotencyKey] !== undefined) {
      return mock2.getDp(dpId);
    }
    if (amount <= 0) throw new Error("nominal pelunasan DP harus lebih dari nol");
    const wallet = walletFor(method);
    if (!wallet) throw new Error("metode pelunasan harus tunai atau QRIS");
    const dp = s.dps.find((x) => x.id === dpId);
    if (!dp) throw new Error("DP tidak ditemukan");
    if (dp.status !== "open") throw new Error("DP ini sudah dilunasi/dibatalkan");
    if (amount > dp.remaining_rupiah) {
      throw new Error(`pelunasan melebihi sisa DP Rp${dp.remaining_rupiah}`);
    }
    const tx = mkTx(s, "pelunasan", amount);
    tx.ref_transaction_id = dp.transaction_id;
    tx.customer_id = dp.customer_id; tx.customer_name = dp.customer_name;
    tx.note = "Pelunasan DP"; tx.dp_id = dpId;
    tx.payments = [{ method, amount_rupiah: amount }];
    addCash(s, amount, wallet, tx, "pelunasan dp");
    dp.paid_rupiah += amount;
    dp.remaining_rupiah -= amount;
    if (idempotencyKey) s.idem[idempotencyKey] = tx.id;
    saveMock(s);
    return dp;
  },
  settleDp(dpId: number, input: SaleInput): SaleResult {
    const s = loadMock();
    const dp = s.dps.find((x) => x.id === dpId);
    if (!dp) throw new Error("DP tidak ditemukan");
    const merged: SaleInput = { ...input,
      customer_id: input.customer_id ?? (input.customer_name ? null : dp.customer_id) };
    const r = checkoutInState(s, merged, dpId);
    saveMock(s);
    return r;
  },
  returSale(saleTxId: number, lines: ReturLineInput[], reason: string,
            refundMethod: string, idempotencyKey: string | null): ReturResult {
    const s = loadMock();
    if (!reason.trim()) throw new Error("retur wajib beralasan");
    if (lines.length === 0) throw new Error("retur harus punya minimal satu baris");
    const wallet = walletFor(refundMethod);
    if (!wallet) throw new Error("metode refund harus tunai atau QRIS");
    if (idempotencyKey && s.idem[idempotencyKey] !== undefined) {
      const t = s.txs.find((x) => x.id === s.idem[idempotencyKey!])!;
      return { transaction_id: t.id, refund_rupiah: t.total_rupiah,
        cogs_rupiah: t.cogs_rupiah };
    }
    const sale = s.txs.find((t) => t.id === saleTxId);
    if (!sale || sale.kind !== "penjualan" || sale.status !== "posted") {
      throw new Error("retur hanya untuk penjualan yang masih berlaku");
    }
    // Retur sebagian berulang: batas kumulatif per item/paket.
    const alreadyItems = new Map<number, number>();
    const alreadyPkgs = new Map<number, number>();
    let alreadyRefunded = 0;
    for (const t of s.txs.filter((x) => x.kind === "retur"
        && x.status === "posted" && x.ref_transaction_id === saleTxId)) {
      alreadyRefunded += t.total_rupiah;
      for (const rl of t.retur_lines ?? []) {
        if (rl.package_id != null) {
          alreadyPkgs.set(rl.package_id,
            (alreadyPkgs.get(rl.package_id) ?? 0) + rl.qty_milli);
        } else if (rl.item_id != null) {
          alreadyItems.set(rl.item_id,
            (alreadyItems.get(rl.item_id) ?? 0) + rl.qty_milli);
        }
      }
    }
    interface Sold { qty: number; net: number; components: [number, number][] }
    const soldItems = new Map<number, Sold>();
    const soldPkgs = new Map<number, Sold>();
    let soldNetTotal = 0;
    for (const l of sale.lines) {
      const net = Math.trunc((l.qty_milli * l.unit_price_rupiah) / 1000) - l.discount_rupiah;
      soldNetTotal += net;
      if (l.package_id != null) {
        const pkg = s.packages.find((p) => p.id === l.package_id);
        if (!pkg) throw new Error("paket penjualan tidak ditemukan");
        const e = soldPkgs.get(l.package_id) ?? { qty: 0, net: 0,
          components: pkg.components.map((c) => [c.item_id, c.qty_milli] as [number, number]) };
        e.qty += l.qty_milli; e.net += net;
        soldPkgs.set(l.package_id, e);
      } else {
        const e = soldItems.get(l.item_id) ?? { qty: 0, net: 0,
          components: [[l.item_id, 1000]] as [number, number][] };
        e.qty += l.qty_milli; e.net += net;
        soldItems.set(l.item_id, e);
      }
    }
    const wantItems = new Map<number, [number, number]>();
    const wantPkgs = new Map<number, [number, number]>();
    for (const l of lines) {
      if (l.qty_milli <= 0) throw new Error("qty retur harus lebih dari nol");
      const back = l.damaged ? 0 : l.qty_milli;
      if (l.item_id != null && l.package_id == null) {
        const e = wantItems.get(l.item_id) ?? [0, 0];
        e[0] += l.qty_milli; e[1] += back; wantItems.set(l.item_id, e);
      } else if (l.package_id != null && l.item_id == null) {
        const e = wantPkgs.get(l.package_id) ?? [0, 0];
        e[0] += l.qty_milli; e[1] += back; wantPkgs.set(l.package_id, e);
      } else {
        throw new Error("setiap baris retur tepat satu item atau paket");
      }
    }
    let refundNet = 0;
    const restore: [number, number][] = [];
    const damagedRestore: [number, number][] = [];
    for (const [itemId, [qty, back]] of wantItems) {
      const sold = soldItems.get(itemId);
      if (!sold) throw new Error("item ini tidak ada di penjualan");
      if ((alreadyItems.get(itemId) ?? 0) + qty > sold.qty) {
        throw new Error("qty retur kumulatif melebihi qty terjual");
      }
      refundNet += Math.trunc((sold.net * qty) / sold.qty);
      if (back > 0) restore.push([itemId, back]);
      if (qty > back) damagedRestore.push([itemId, qty - back]);
    }
    for (const [pkgId, [qty, back]] of wantPkgs) {
      const sold = soldPkgs.get(pkgId);
      if (!sold) throw new Error("paket ini tidak ada di penjualan");
      if ((alreadyPkgs.get(pkgId) ?? 0) + qty > sold.qty) {
        throw new Error("qty retur kumulatif melebihi qty terjual");
      }
      refundNet += Math.trunc((sold.net * qty) / sold.qty);
      for (const [itemId, perPkg] of sold.components) {
        const num = perPkg * back;
        const dnum = perPkg * (qty - back);
        if (num % 1000 !== 0 || dnum % 1000 !== 0) {
          throw new Error("qty retur paket tidak sebanding komponennya");
        }
        if (num > 0) restore.push([itemId, num / 1000]);
        if (dnum > 0) damagedRestore.push([itemId, dnum / 1000]);
      }
    }
    const allReturned =
      [...soldItems].every(([id, sold]) =>
        (alreadyItems.get(id) ?? 0) + (wantItems.get(id)?.[0] ?? 0) === sold.qty)
      && [...soldPkgs].every(([id, sold]) =>
        (alreadyPkgs.get(id) ?? 0) + (wantPkgs.get(id)?.[0] ?? 0) === sold.qty);
    const totalDiscount = Math.max(0,
      sale.discount_rupiah - (sale.subtotal_rupiah - soldNetTotal));
    const refund = Math.min(
      Math.max(0, sale.total_rupiah - alreadyRefunded),
      Math.max(0, allReturned ? sale.total_rupiah - alreadyRefunded
        : soldNetTotal > 0
          ? refundNet - Math.trunc((totalDiscount * refundNet) / soldNetTotal)
          : refundNet));
    const tx = mkTx(s, "retur", refund);
    tx.retur_lines = lines;
    tx.ref_transaction_id = saleTxId;
    tx.note = reason.trim();
    tx.customer_id = sale.customer_id; tx.customer_name = sale.customer_name;
    const agg = new Map<number, number>();
    for (const [itemId, qty] of restore) agg.set(itemId, (agg.get(itemId) ?? 0) + qty);
    let cogs = 0;
    for (const [itemId, qty] of agg) {
      const item = s.items.find((i) => i.id === itemId)!;
      const lineCogs = restoreStock(s, tx, sale, item, qty);
      cogs += lineCogs;
      tx.lines.push({ item_id: itemId, item_name: item.name, unit: item.unit,
        qty_milli: qty, unit_price_rupiah: item.avg_cost_rupiah,
        package_id: null, variant_id: null, variant_name: null,
        discount_rupiah: 0, cogs_rupiah: lineCogs, note: null });
    }
    for (const [itemId, qty] of damagedRestore) {
      const item = s.items.find((i) => i.id === itemId)!;
      tx.lines.push({ item_id: itemId, item_name: item.name, unit: item.unit,
        qty_milli: qty, unit_price_rupiah: item.avg_cost_rupiah,
        package_id: null, variant_id: null, variant_name: null,
        discount_rupiah: 0, cogs_rupiah: 0,
        note: "rusak — tidak kembali ke stok" });
    }
    tx.cogs_rupiah = cogs;
    let cashRefund = refund;
    const recv = s.receivables.find((r) =>
      r.transaction_id === saleTxId && r.status === "open");
    if (recv) {
      const absorbed = Math.min(recv.remaining_rupiah, refund);
      if (absorbed > 0) {
        recv.remaining_rupiah -= absorbed;
        if (recv.remaining_rupiah === 0) recv.status = "paid";
        tx.payments.push({ method: "bon", amount_rupiah: absorbed });
        cashRefund -= absorbed;
      }
    }
    if (cashRefund > 0) {
      tx.payments.push({ method: refundMethod, amount_rupiah: cashRefund });
      addCash(s, -cashRefund, wallet, tx, "retur");
    }
    if (idempotencyKey) s.idem[idempotencyKey] = tx.id;
    saveMock(s);
    return { transaction_id: tx.id, refund_rupiah: refund, cogs_rupiah: cogs };
  },

  /* ---------------- S6 kas ---------------- */
  recordCash(kind: string, amount: number, categoryName: string | null,
             note: string | null, idempotencyKey: string | null): number {
    const s = loadMock();
    if (amount <= 0) throw new Error("nominal harus lebih dari nol");
    const delta = kind === "biaya" || kind === "prive" ? -amount
      : kind === "pendapatan" || kind === "modal" ? amount : null;
    if (delta === null) throw new Error("jenis kas tidak dikenal");
    if (idempotencyKey && s.idem[idempotencyKey] !== undefined) {
      return s.idem[idempotencyKey];
    }
    const tx = mkTx(s, kind, amount);
    tx.note = note ?? "";
    if (categoryName?.trim() && (kind === "biaya" || kind === "pendapatan")) {
      const name = categoryName.trim();
      if (!s.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
        s.categories.push({ id: s.seq.category++, name });
      }
      tx.category_name = s.categories
        .find((c) => c.name.toLowerCase() === name.toLowerCase())!.name;
    }
    addCash(s, delta, "laci", tx, kind);
    if (idempotencyKey) s.idem[idempotencyKey] = tx.id;
    saveMock(s);
    return tx.id;
  },
  listCategories(): CashCategory[] {
    return [...loadMock().categories].sort((a, b) => a.name.localeCompare(b.name));
  },
  addCategory(name: string): number {
    const s = loadMock();
    const n = name.trim();
    if (!n) throw new Error("kategori wajib diisi");
    const found = s.categories.find((c) => c.name.toLowerCase() === n.toLowerCase());
    if (found) return found.id;
    const id = s.seq.category++;
    s.categories.push({ id, name: n });
    saveMock(s);
    return id;
  },
  cashLedgerList(limit: number): CashEntry[] {
    const s = loadMock();
    let balance = 0;
    const out = [...s.cash].sort((a, b) => a.id - b.id).map((e) => {
      balance += e.delta_rupiah;
      const tx = e.transaction_id !== null
        ? s.txs.find((t) => t.id === e.transaction_id) : undefined;
      return { ...e, kind: tx?.kind ?? e.kind,
        note: tx ? (tx.note || null) : e.note,
        category_name: tx?.category_name ?? e.category_name,
        balance_rupiah: balance };
    });
    return out.reverse().slice(0, Math.max(0, limit));
  },
  closeCash(closingDate: string, physical: number, note: string,
            idempotencyKey: string | null): CashClosing {
    const s = loadMock();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(closingDate)) {
      throw new Error("tanggal tutup kas harus YYYY-MM-DD");
    }
    if (physical < 0) throw new Error("uang fisik tidak boleh negatif");
    if (idempotencyKey && s.idem[`closing:${idempotencyKey}`] !== undefined) {
      return s.closings.find((c) => c.id === s.idem[`closing:${idempotencyKey}`])!;
    }
    if (s.closings.some((c) => c.closing_date === closingDate)) {
      throw new Error("kas tanggal ini sudah ditutup; tutup kas tidak bisa dobel di hari yang sama");
    }
    const expected = s.cash.filter((e) => e.wallet === "laci")
      .reduce((sum, e) => sum + e.delta_rupiah, 0);
    const variance = physical - expected;
    if (variance !== 0 && !note.trim()) {
      throw new Error("selisih tutup kas wajib dicatat alasannya");
    }
    const closing: CashClosing = { id: s.seq.closing++,
      closing_date: closingDate, expected_rupiah: expected,
      physical_rupiah: physical, variance_rupiah: variance,
      note: note.trim() || null, created_at: nowIso() };
    s.closings.push(closing);
    if (idempotencyKey) s.idem[`closing:${idempotencyKey}`] = closing.id;
    saveMock(s);
    return closing;
  },
  listCashClosings(): CashClosing[] {
    return [...loadMock().closings]
      .sort((a, b) => b.closing_date.localeCompare(a.closing_date) || b.id - a.id);
  },
  listReceivables(includePaid: boolean): Receivable[] {
    return loadMock().receivables
      .filter((r) => includePaid ? r.status !== "voided" : r.status === "open")
      .sort((a, b) => a.id - b.id);
  },
  listPayables(includePaid: boolean): Payable[] {
    return loadMock().payables
      .filter((p) => includePaid ? p.status !== "voided" : p.status === "open")
      .sort((a, b) => a.id - b.id);
  },
  payAllocations(isReceivable: boolean, ownerId: number | null,
                 singleId: number | null, amount: number, method: string,
                 idempotencyKey: string | null): PaymentResult {
    const s = loadMock();
    if (amount <= 0) throw new Error("nominal pembayaran harus lebih dari nol");
    const wallet = walletFor(method);
    if (!wallet) throw new Error("metode pembayaran harus tunai atau QRIS");
    if (idempotencyKey && s.idem[idempotencyKey] !== undefined) {
      const tx = s.txs.find((t) => t.id === s.idem[idempotencyKey!])!;
      return { transaction_id: tx.id, total_rupiah: tx.total_rupiah,
        allocations: tx.pay_allocations.map((a) => ({ id: a.id, amount_rupiah: a.amount_rupiah })) };
    }
    const rows = (isReceivable ? s.receivables : s.payables).filter((r) =>
      r.status === "open" && (singleId !== null ? r.id === singleId
        : (isReceivable
            ? (r as Receivable).customer_id === ownerId
            : (r as Payable).supplier_id === ownerId)))
      .sort((a, b) => a.id - b.id);
    if (rows.length === 0) {
      throw new Error(isReceivable
        ? "piutang tidak ditemukan/sudah lunas" : "hutang tidak ditemukan/sudah lunas");
    }
    const outstanding = rows.reduce((sum, r) => sum + r.remaining_rupiah, 0);
    if (amount > outstanding) {
      throw new Error(`nominal melebihi sisa ${isReceivable ? "bon" : "hutang"} Rp${outstanding}`);
    }
    const tx = mkTx(s, "pelunasan", amount);
    tx.note = isReceivable ? "Bayar bon" : "Bayar hutang supplier";
    if (isReceivable) {
      tx.customer_id = (rows[0] as Receivable).customer_id;
      tx.customer_name = (rows[0] as Receivable).customer_name;
    } else {
      tx.supplier = (rows[0] as Payable).supplier_name ?? "";
      tx.supplier_name = tx.supplier || null;
    }
    tx.payments = [{ method, amount_rupiah: amount }];
    addCash(s, isReceivable ? amount : -amount, wallet, tx,
      isReceivable ? "bayar bon" : "bayar hutang supplier");
    let left = amount;
    const allocations: PayAllocation[] = [];
    for (const row of rows) {
      if (left <= 0) break;
      const take = Math.min(left, row.remaining_rupiah);
      row.remaining_rupiah -= take;
      if (row.remaining_rupiah === 0) row.status = "paid";
      tx.pay_allocations.push({ kind: isReceivable ? "receivable" : "payable",
        id: row.id, amount_rupiah: take });
      allocations.push({ id: row.id, amount_rupiah: take });
      left -= take;
    }
    if (idempotencyKey) s.idem[idempotencyKey] = tx.id;
    saveMock(s);
    return { transaction_id: tx.id, total_rupiah: amount, allocations };
  },
};


/* ---------------- mock S10+S11 ---------------- */

const normalizeName = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/gi, " ").trim().replace(/\s+/g, " ");
const supplierKeyOf = (s?: string | null) => (s ? normalizeName(s) : "");
/** Hash mock (bukan SHA-256 native; hanya untuk dedupe di pratinjau). */
const mockHash = (input: string) => {
  let h1 = 0x811c9dc5; let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    h1 = Math.imul(h1 ^ input.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 + input.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0"))
    .repeat(4);
};
function decodePhotoMock(b64: string): { size: number; mime: string } {
  const data = b64.trim().startsWith("data:")
    ? b64.trim().split(",", 2)[1] ?? "" : b64.trim();
  let bin: string;
  try { bin = atob(data.replace(/\s/g, "")); }
  catch { throw new Error("foto struk bukan base64 valid"); }
  if (bin.length === 0) throw new Error("foto struk kosong");
  if (bin.length > 3 * 1024 * 1024) {
    throw new Error("foto struk terlalu besar; kompres dulu di layar cek (maks 3 MB)");
  }
  const b = (i: number) => bin.charCodeAt(i);
  const mime = b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff ? "image/jpeg"
    : b(0) === 0x89 && bin.slice(1, 4) === "PNG" ? "image/png"
    : bin.slice(0, 4) === "RIFF" && bin.slice(8, 12) === "WEBP" ? "image/webp"
    : null;
  if (!mime) throw new Error("format foto struk harus JPEG/PNG/WebP");
  return { size: bin.length, mime };
}
const receiptLinesJson = (lines: ReceiptLineInput[], operationalTotal: number) => {
  const tuples = lines.map((l) => `${l.item_id}:${l.qty_milli}:${l.total_cost_rupiah}`);
  if (operationalTotal > 0) tuples.push(`operasional:${operationalTotal}`);
  return JSON.stringify(tuples.sort());
};
const lineSimilarityBp = (aJson: string, bJson: string) => {
  const a = JSON.parse(aJson) as string[];
  const b = JSON.parse(bJson) as string[];
  if (a.length === 0 || b.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const x of b) counts.set(x, (counts.get(x) ?? 0) + 1);
  let inter = 0;
  for (const x of a) {
    const c = counts.get(x) ?? 0;
    if (c > 0) { counts.set(x, c - 1); inter += 1; }
  }
  return Math.trunc((inter * 10_000) / Math.max(a.length, b.length));
};

type TplTuple = [string, string, string, number, number];
const tpl = (id: string, name: string, description: string,
             items: TplTuple[]): BusinessTemplate => ({
  id, name, description,
  items: items.map(([n, kind, unit, sell, min]) => ({
    name: n, kind, unit, sell_price_rupiah: sell, min_stock_milli: min,
    aliases: n === "Beras" ? ["BRAS", "BERAS PREMIUM"]
      : n === "Telur Ayam" ? ["TELOR"]
      : n === "Beras 5 kg" ? ["BRAS 5KG"]
      : n === "Tepung Terigu" ? ["TERIGU"] : [],
    purchase_units: n === "Beras" || n === "Tepung Terigu" ? [["karung", 25_000]]
      : n === "Telur Ayam" ? [["tray", 30_000]]
      : n === "Beras 5 kg" ? [["karung", 5_000]] : [],
  })),
});
const BUSINESS_TEMPLATES: BusinessTemplate[] = [
  tpl("warung-makan", "Warung Makan",
    "Nasi, lauk, dan minuman; bahan + kemasan untuk HPP per porsi.", [
    ["Beras", "bahan", "kg", 0, 5_000], ["Ayam Potong", "bahan", "kg", 0, 2_000],
    ["Telur Ayam", "bahan", "pcs", 0, 30_000], ["Minyak Goreng", "bahan", "liter", 0, 2_000],
    ["Bawang Merah", "bahan", "kg", 0, 1_000], ["Cabai Merah", "bahan", "kg", 0, 1_000],
    ["Gula Pasir", "bahan", "kg", 0, 1_000], ["Teh Celup", "bahan", "pcs", 0, 20_000],
    ["Kotak Nasi", "kemasan", "pcs", 0, 50_000], ["Plastik Kresek", "kemasan", "pcs", 0, 50_000],
    ["Nasi Ayam Geprek", "menu", "pcs", 12_000, 0], ["Nasi Telur Dadar", "menu", "pcs", 10_000, 0],
    ["Es Teh Manis", "menu", "gelas", 5_000, 0], ["Kopi Hitam", "menu", "gelas", 5_000, 0],
  ]),
  tpl("toko-kelontong", "Toko Kelontong / Sembako",
    "Barang jual ulang harian; stok minimum untuk daftar belanja.", [
    ["Beras 5 kg", "produk", "pcs", 72_000, 5_000], ["Minyak Goreng 1 L", "produk", "pcs", 19_000, 12_000],
    ["Gula Pasir 1 kg", "produk", "pcs", 17_000, 10_000], ["Telur Ayam", "produk", "pcs", 2_500, 30_000],
    ["Mie Instan", "produk", "pcs", 3_500, 40_000], ["Kopi Sachet", "produk", "pcs", 2_000, 50_000],
    ["Susu Kental Manis", "produk", "kaleng", 12_000, 12_000], ["Sabun Mandi", "produk", "pcs", 5_000, 24_000],
    ["Deterjen Sachet", "produk", "pcs", 2_000, 50_000], ["Air Mineral 600 ml", "produk", "botol", 4_000, 24_000],
    ["Plastik Kresek", "kemasan", "pcs", 0, 100_000],
  ]),
  tpl("kopi-minuman", "Kopi & Minuman",
    "Kedai kopi/minuman kekinian; bahan per gelas untuk HPP.", [
    ["Biji Kopi", "bahan", "gram", 0, 500_000], ["Susu UHT", "bahan", "ml", 0, 2_000_000],
    ["Gula Aren Cair", "bahan", "ml", 0, 500_000], ["Sirup Karamel", "bahan", "ml", 0, 250_000],
    ["Bubuk Matcha", "bahan", "gram", 0, 100_000], ["Es Batu Kristal", "bahan", "kg", 0, 5_000],
    ["Cup Plastik 16 oz", "kemasan", "pcs", 0, 100_000], ["Sedotan", "kemasan", "pcs", 0, 100_000],
    ["Es Kopi Susu", "menu", "gelas", 15_000, 0], ["Americano", "menu", "gelas", 13_000, 0],
    ["Matcha Latte", "menu", "gelas", 17_000, 0], ["Kopi Tubruk", "menu", "gelas", 8_000, 0],
  ]),
  tpl("roti-kue", "Roti & Kue Rumahan",
    "Produksi batch roti/kue; tepung dan kemasan masuk HPP.", [
    ["Tepung Terigu", "bahan", "kg", 0, 5_000], ["Gula Pasir", "bahan", "kg", 0, 2_000],
    ["Telur Ayam", "bahan", "pcs", 0, 30_000], ["Mentega", "bahan", "kg", 0, 1_000],
    ["Ragi Instan", "bahan", "gram", 0, 100_000], ["Cokelat Batang", "bahan", "kg", 0, 1_000],
    ["Keju Parut", "bahan", "kg", 0, 1_000], ["Kotak Kue", "kemasan", "pcs", 0, 50_000],
    ["Plastik Roti", "kemasan", "pcs", 0, 100_000], ["Roti Cokelat", "menu", "pcs", 8_000, 0],
    ["Roti Keju", "menu", "pcs", 9_000, 0], ["Bolu Original", "menu", "loyang", 35_000, 0],
  ]),
  tpl("buah-sayur", "Kios Buah & Sayur",
    "Jual per kg/ikat; stok minimum kecil karena cepat rusak.", [
    ["Pisang", "produk", "kg", 15_000, 5_000], ["Jeruk", "produk", "kg", 20_000, 5_000],
    ["Apel", "produk", "kg", 35_000, 3_000], ["Mangga", "produk", "kg", 25_000, 5_000],
    ["Cabai Rawit", "produk", "kg", 45_000, 2_000], ["Bawang Merah", "produk", "kg", 38_000, 3_000],
    ["Tomat", "produk", "kg", 12_000, 3_000], ["Kentang", "produk", "kg", 16_000, 5_000],
    ["Sayur Bayam", "produk", "ikat", 5_000, 10_000], ["Plastik Kresek", "kemasan", "pcs", 0, 100_000],
  ]),
  tpl("frozen-camilan", "Frozen Food & Camilan",
    "Produksi camilan beku/kering untuk dijual ulang dan titip jual.", [
    ["Daging Ayam Giling", "bahan", "kg", 0, 3_000], ["Tepung Tapioka", "bahan", "kg", 0, 5_000],
    ["Tepung Terigu", "bahan", "kg", 0, 5_000], ["Bawang Putih", "bahan", "kg", 0, 1_000],
    ["Kulit Pangsit", "bahan", "pcs", 0, 100_000], ["Minyak Goreng", "bahan", "liter", 0, 2_000],
    ["Plastik Vakum", "kemasan", "pcs", 0, 100_000], ["Stiker Label", "kemasan", "pcs", 0, 100_000],
    ["Dimsum Ayam (isi 10)", "menu", "pack", 25_000, 0], ["Cireng Bumbu Rujak", "menu", "pack", 15_000, 0],
    ["Risol Mayo (isi 5)", "menu", "pack", 20_000, 0],
  ]),
  tpl("jasa", "Jasa Sederhana",
    "Laundry, cukur, servis ringan; jasa sebagai menu, bahan habis pakai tercatat.", [
    ["Deterjen Cair", "bahan", "ml", 0, 1_000_000], ["Pewangi Pakaian", "bahan", "ml", 0, 500_000],
    ["Plastik Laundry", "kemasan", "pcs", 0, 100_000], ["Minyak Rambut", "bahan", "ml", 0, 250_000],
    ["Cuci Kering per kg", "menu", "kg", 7_000, 0], ["Cuci Setrika per kg", "menu", "kg", 10_000, 0],
    ["Potong Rambut", "menu", "kali", 25_000, 0], ["Servis Ringan", "menu", "kali", 50_000, 0],
  ]),
];

function classifyDiagnostic(message: string): [string, string] {
  const m = message.toLowerCase();
  if (m.startsWith("database:")) return ["database", "Kesalahan database lokal"];
  if (m.includes("stok") && m.includes("tidak cukup")) return ["stok_tidak_cukup", "Stok tidak cukup untuk transaksi"];
  if (m.includes("struk_dobel")) return ["struk_dobel", "Peringatan struk dobel ditampilkan"];
  if (m.includes("tidak ditemukan")) return ["tidak_ditemukan", "Data yang dirujuk tidak ditemukan"];
  if (m.includes("sudah")) return ["sudah_diproses", "Transaksi/data sudah diproses sebelumnya"];
  if (m.includes("melebihi") || m.includes("melewati batas")) return ["melebihi_batas", "Nominal/qty melebihi batas yang diizinkan"];
  if (m.includes("wajib")) return ["wajib_diisi", "Kolom wajib belum diisi"];
  if (m.includes("pin") || m.includes("kode pemulihan")) return ["auth", "Kesalahan PIN/kode pemulihan"];
  if (m.includes("backup")) return ["backup", "Kesalahan backup/restore"];
  if (m.includes("tidak valid") || m.includes("tidak boleh")
      || m.includes("tidak dikenal") || m.includes("harus")) {
    return ["tidak_valid", "Input tidak valid"];
  }
  return ["lainnya", "Kesalahan lain pada aplikasi"];
}

const mock3 = {
  /* ---- alias + barcode ---- */
  linkItemAlias(itemId: number, alias: string,
                supplierName: string | null): ItemAlias {
    const s = loadMock();
    const norm = normalizeName(alias);
    if (!norm) throw new Error("alias wajib diisi");
    const item = s.items.find((i) => i.id === itemId);
    if (!item) throw new Error("item tidak ditemukan");
    const hijack = s.items.find((i) => i.id !== itemId
      && normalizeName(i.name) === norm);
    if (hijack) {
      throw new Error(`alias itu persis nama item lain (${hijack.name}); pilih item itu atau ubah aliasnya`);
    }
    const skey = supplierKeyOf(supplierName);
    const existing = s.aliases.find((a) => a.normalized_alias === norm
      && supplierKeyOf(a.supplier_name) === skey);
    if (existing) {
      existing.item_id = itemId; existing.item_name = item.name;
      existing.alias = alias.trim();
      existing.supplier_name = supplierName?.trim() || null;
      saveMock(s); return existing;
    }
    const row: ItemAlias = { id: s.seq.alias++, item_id: itemId,
      item_name: item.name, alias: alias.trim(), normalized_alias: norm,
      supplier_name: supplierName?.trim() || null, use_count: 0,
      created_at: nowIso(), last_used_at: null };
    s.aliases.push(row); saveMock(s); return row;
  },
  listItemAliases(itemId: number | null): ItemAlias[] {
    return loadMock().aliases
      .filter((a) => itemId === null || a.item_id === itemId)
      .sort((a, b) => a.alias.localeCompare(b.alias));
  },
  deleteItemAlias(aliasId: number): void {
    const s = loadMock();
    if (!s.aliases.some((a) => a.id === aliasId)) {
      throw new Error("alias tidak ditemukan");
    }
    s.aliases = s.aliases.filter((a) => a.id !== aliasId);
    saveMock(s);
  },
  matchItemByName(query: string, supplierName: string | null): AliasMatch | null {
    const s = loadMock();
    const norm = normalizeName(query);
    if (!norm) return null;
    const skey = supplierKeyOf(supplierName);
    const candidates = s.aliases.filter((a) => a.normalized_alias === norm
      && (supplierKeyOf(a.supplier_name) === skey
        || supplierKeyOf(a.supplier_name) === ""));
    candidates.sort((a, b) =>
      (supplierKeyOf(b.supplier_name) === skey && skey ? 1 : 0)
      - (supplierKeyOf(a.supplier_name) === skey && skey ? 1 : 0));
    const found = candidates[0];
    if (found) {
      const item = s.items.find((i) => i.id === found.item_id);
      if (item) {
        found.use_count += 1; found.last_used_at = nowIso(); saveMock(s);
        return { item, matched_by: skey && supplierKeyOf(found.supplier_name) === skey
          ? "alias_supplier" : "alias", alias: found.alias, score_bp: 10_000 };
      }
    }
    const byName = s.items.find((i) => normalizeName(i.name) === norm);
    return byName ? { item: byName, matched_by: "nama", alias: null,
      score_bp: 10_000 } : null;
  },
  suggestItemMatches(query: string, supplierName: string | null,
                     limit: number): AliasMatch[] {
    const exact = mock3.matchItemByName(query, supplierName);
    if (exact) return [exact];
    const s = loadMock();
    const norm = normalizeName(query);
    if (!norm) return [];
    const qtokens = new Set(norm.split(" "));
    const scored: AliasMatch[] = [];
    for (const item of s.items.filter((i) => i.active)) {
      let best = 0; let bestAlias: string | null = null;
      const consider = (text: string, alias: string | null) => {
        const n = normalizeName(text);
        if (!n) return;
        const tokens = new Set(n.split(" "));
        const inter = [...qtokens].filter((t) => tokens.has(t)).length;
        const score = n === norm ? 10_000
          : n.startsWith(norm) || norm.startsWith(n) ? 8_000
          : inter === 0 ? 0
          : inter === qtokens.size ? 7_000
          : Math.trunc((inter * 6_000) / Math.max(1, qtokens.size));
        if (score > best) { best = score; bestAlias = alias; }
      };
      consider(item.name, null);
      for (const a of s.aliases.filter((x) => x.item_id === item.id)) {
        consider(a.alias, a.alias);
      }
      if (best >= 3_000) {
        scored.push({ item, matched_by: "mirip", alias: bestAlias, score_bp: best });
      }
    }
    return scored.sort((a, b) => b.score_bp - a.score_bp
      || a.item.name.localeCompare(b.item.name)).slice(0, Math.min(20, Math.max(1, limit)));
  },
  linkBarcode(itemId: number, barcode: string): Item {
    const s = loadMock();
    const code = barcode.trim();
    if (code.length < 4 || code.length > 64 || !/^[A-Za-z0-9-]+$/.test(code)) {
      throw new Error("barcode tidak valid (4-64 karakter huruf/angka/strip)");
    }
    const item = s.items.find((i) => i.id === itemId);
    if (!item) throw new Error("item tidak ditemukan");
    const other = s.items.find((i) => i.id !== itemId && i.barcode === code);
    if (other) throw new Error(`barcode sudah terhubung ke item ${other.name}`);
    item.barcode = code; saveMock(s); return item;
  },
  unlinkBarcode(itemId: number): void {
    const s = loadMock();
    const item = s.items.find((i) => i.id === itemId);
    if (!item) throw new Error("item tidak ditemukan");
    item.barcode = null; saveMock(s);
  },

  /* ---- foto struk ---- */
  saveReceiptPhoto(photoBase64: string, transactionId: number | null,
                   supplierName: string | null, receiptDate: string | null,
                   totalRupiah: number | null): ReceiptPhoto {
    const s = loadMock();
    const { size, mime } = decodePhotoMock(photoBase64);
    const hash = mockHash(photoBase64);
    const existing = s.photos.find((p) => p.sha256 === hash);
    if (existing) {
      if (transactionId !== null && existing.transaction_id === null) {
        existing.transaction_id = transactionId; saveMock(s);
      }
      return { ...existing, base64: null };
    }
    const photo: ReceiptPhoto = { id: s.seq.photo++,
      transaction_id: transactionId, sha256: hash, mime_type: mime,
      size_bytes: size, width: null, height: null,
      supplier_name: supplierName, receipt_date: receiptDate,
      total_rupiah: totalRupiah, created_at: nowIso(),
      base64: photoBase64 };
    s.photos.push(photo); saveMock(s);
    return { ...photo, base64: null };
  },
  getReceiptPhoto(photoId: number): ReceiptPhoto {
    const photo = loadMock().photos.find((p) => p.id === photoId);
    if (!photo) throw new Error("foto struk tidak ditemukan");
    return photo;
  },
  getTransactionPhoto(transactionId: number): ReceiptPhoto | null {
    const photos = loadMock().photos
      .filter((p) => p.transaction_id === transactionId)
      .sort((a, b) => b.id - a.id);
    return photos[0] ?? null;
  },
  listReceiptPhotos(limit: number): ReceiptPhoto[] {
    return [...loadMock().photos].sort((a, b) => b.id - a.id)
      .slice(0, Math.min(500, Math.max(1, limit)))
      .map((p) => ({ ...p, base64: null }));
  },
  deleteReceiptPhoto(photoId: number): CleanupResult {
    const s = loadMock();
    const photo = s.photos.find((p) => p.id === photoId);
    if (!photo) throw new Error("foto struk tidak ditemukan");
    s.photos = s.photos.filter((p) => p.id !== photoId);
    for (const r of s.receiptRecords) {
      if (r.photo_id === photoId) r.photo_id = null;
    }
    saveMock(s);
    return { deleted_count: 1, freed_bytes: photo.size_bytes };
  },
  photoStorageStats(): PhotoStorageStats {
    const photos = loadMock().photos;
    const total = photos.reduce((sum, p) => sum + p.size_bytes, 0);
    const dates = photos.map((p) => p.created_at).sort();
    return { photo_count: photos.length, total_bytes: total,
      avg_bytes: photos.length ? Math.trunc(total / photos.length) : 0,
      oldest_at: dates[0] ?? null, newest_at: dates.at(-1) ?? null,
      legacy_path_only_count: photos.filter((p) => !p.base64).length };
  },
  cleanupOldPhotos(olderThanDays: number): CleanupResult {
    if (olderThanDays < 0) {
      throw new Error("umur foto untuk dibersihkan tidak boleh negatif");
    }
    const s = loadMock();
    const cutoff = new Date(Date.now() - olderThanDays * 86_400_000)
      .toISOString().slice(0, 10);
    const old = s.photos.filter((p) =>
      (p.receipt_date ?? p.created_at.slice(0, 10)) < cutoff);
    const freed = old.reduce((sum, p) => sum + p.size_bytes, 0);
    const oldIds = new Set(old.map((p) => p.id));
    s.photos = s.photos.filter((p) => !oldIds.has(p.id));
    for (const r of s.receiptRecords) {
      if (r.photo_id !== null && oldIds.has(r.photo_id)) r.photo_id = null;
    }
    saveMock(s);
    return { deleted_count: old.length, freed_bytes: freed };
  },

  /* ---- struk dobel + belanja struk ---- */
  checkReceiptDuplicate(input: DuplicateCheckInput): DuplicateCheck {
    const s = loadMock();
    if (input.total_rupiah < 0) throw new Error("total struk tidak valid");
    const photoHash = input.photo_base64?.trim()
      ? (decodePhotoMock(input.photo_base64), mockHash(input.photo_base64))
      : null;
    const skey = supplierKeyOf(input.supplier_name);
    const linesJson = receiptLinesJson(input.lines,
      input.operational_total_rupiah ?? 0);
    const fingerprint = mockHash(
      `${photoHash ?? ""}|${skey}|${input.receipt_date ?? ""}|${input.total_rupiah}|${linesJson}`);
    interface Cand { tx: number; photo_hash: string | null; supplier_key: string;
      supplier_name: string | null; date: string | null; total: number;
      lines_json: string; created_at: string; fingerprint: string | null }
    const cands: Cand[] = s.receiptRecords
      .filter((r) => s.txs.find((t) => t.id === r.transaction_id)?.status === "posted")
      .map((r) => ({ tx: r.transaction_id, photo_hash: r.photo_hash,
        supplier_key: r.supplier_key, supplier_name: r.supplier_name,
        date: r.receipt_date, total: r.total_rupiah,
        lines_json: r.lines_json, created_at: r.created_at,
        fingerprint: r.fingerprint }));
    const recorded = new Set(s.receiptRecords.map((r) => r.transaction_id));
    for (const t of s.txs.filter((x) => x.kind === "belanja"
        && x.status === "posted" && !recorded.has(x.id))) {
      cands.push({ tx: t.id, photo_hash: null,
        supplier_key: normalizeName(t.supplier || ""),
        supplier_name: t.supplier || null,
        date: t.created_at.slice(0, 10), total: t.total_rupiah,
        lines_json: receiptLinesJson(t.lines.map((l) => ({
          item_id: l.item_id, qty_milli: l.qty_milli,
          total_cost_rupiah: Math.trunc((l.qty_milli * l.unit_price_rupiah) / 1000),
        })), 0),
        created_at: t.created_at, fingerprint: null });
    }
    const matches: DuplicateMatch[] = [];
    for (const c of cands) {
      const reasons: string[] = [];
      let score = 0;
      const photoSame = photoHash !== null && photoHash === c.photo_hash;
      if (photoSame) { reasons.push("foto struk sama persis"); score = 10_000; }
      if (c.fingerprint === fingerprint) {
        reasons.push("sidik jari struk sama"); score = Math.max(score, 10_000);
      }
      const supplierSame = skey !== "" && skey === c.supplier_key;
      const dateSame = !!input.receipt_date && input.receipt_date === c.date;
      const totalSame = input.total_rupiah === c.total && input.total_rupiah > 0;
      const sim = lineSimilarityBp(linesJson, c.lines_json);
      if (supplierSame) reasons.push("supplier sama");
      if (dateSame) reasons.push("tanggal sama");
      if (totalSame) reasons.push("total sama");
      if (sim >= 8_000) reasons.push(`isi baris ${Math.trunc(sim / 100)}% sama`);
      const suspect = photoSame
        || (supplierSame && dateSame && totalSame && sim >= 8_000)
        || (skey === "" && dateSame && totalSame && sim >= 9_000)
        || (supplierSame && totalSame && sim >= 9_500 && !input.receipt_date);
      if (suspect) {
        matches.push({ transaction_id: c.tx,
          score_bp: Math.min(10_000, Math.max(score, 8_000 + Math.trunc(sim / 5))),
          reasons, supplier_name: c.supplier_name, receipt_date: c.date,
          total_rupiah: c.total, created_at: c.created_at });
      }
    }
    matches.sort((a, b) => b.score_bp - a.score_bp);
    return { is_suspect: matches.length > 0,
      score_bp: matches[0]?.score_bp ?? 0, fingerprint,
      photo_hash: photoHash, matches: matches.slice(0, 5) };
  },
  saveReceiptPurchase(input: ReceiptPurchaseInput): ReceiptPurchaseResult {
    const s = loadMock();
    if (input.idempotency_key && s.idem[input.idempotency_key] !== undefined) {
      const txId = s.idem[input.idempotency_key];
      const rec = s.receiptRecords.find((r) => r.transaction_id === txId);
      const tx = s.txs.find((t) => t.id === txId);
      return { transaction_id: txId, total_rupiah: tx?.total_rupiah ?? 0,
        operational_total_rupiah: 0, operational_transaction_ids: [],
        photo_id: rec?.photo_id ?? null, fingerprint: rec?.fingerprint ?? "",
        duplicate_forced: rec?.force_duplicate ?? false,
        duplicate_of_transaction_id: rec?.duplicate_of_transaction_id ?? null };
    }
    if (input.lines.length === 0 && input.operational_lines.length === 0) {
      throw new Error("struk harus punya minimal satu baris");
    }
    if (input.receipt_date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.receipt_date)) {
        throw new Error("tanggal harus format YYYY-MM-DD");
      }
      if (input.receipt_date > new Date().toISOString().slice(0, 10)) {
        throw new Error("tanggal struk tidak boleh di masa depan");
      }
    }
    let operationalTotal = 0;
    for (const o of input.operational_lines) {
      if (o.amount_rupiah <= 0) throw new Error("nominal gas/listrik harus lebih dari nol");
      const cat = normalizeName(o.category_name);
      if (cat !== "gas" && cat !== "listrik") {
        throw new Error("baris operasional struk hanya Gas/Listrik; biaya lain catat lewat Kas");
      }
      operationalTotal += o.amount_rupiah;
    }
    for (const l of input.lines) {
      const item = s.items.find((i) => i.id === l.item_id);
      if (!item) throw new Error("item belanja tidak ditemukan");
      if (l.qty_milli <= 0 || l.total_cost_rupiah < 0) {
        throw new Error("qty/harga baris struk tidak valid");
      }
      if (!item.active) throw new Error("item nonaktif tidak bisa dibelanjakan");
    }
    const stockTotal = input.lines.reduce((sum, l) => sum + l.total_cost_rupiah, 0);
    const grandTotal = stockTotal + operationalTotal;
    const check = mock3.checkReceiptDuplicate({
      photo_base64: input.photo_base64, supplier_name: input.supplier_name,
      receipt_date: input.receipt_date, total_rupiah: grandTotal,
      lines: input.lines, operational_total_rupiah: operationalTotal,
    });
    if (check.is_suspect && !input.force_duplicate) {
      const m = check.matches[0];
      throw new Error(`STRUK_DOBEL: struk ini mirip belanja #${m.transaction_id} (${m.reasons.join(", ")}). Periksa dulu; bila memang belanja berbeda, simpan dengan konfirmasi tetap simpan.`);
    }
    const supplier = input.supplier_name?.trim() || "";
    const operationalIds: number[] = [];
    const recordOperational = (o: OperationalLineInput, key?: string | null) => {
      const tx = mkTx(s, "biaya", o.amount_rupiah);
      tx.note = o.note ?? "";
      const catName = normalizeName(o.category_name) === "gas" ? "Gas" : "Listrik";
      if (!s.categories.some((c) => c.name === catName)) {
        s.categories.push({ id: s.seq.category++, name: catName });
      }
      tx.category_name = catName;
      addCash(s, -o.amount_rupiah, "laci", tx, "biaya");
      if (key) s.idem[key] = tx.id;
      operationalIds.push(tx.id);
      return tx.id;
    };
    let txId: number;
    if (input.lines.length === 0) {
      txId = recordOperational(input.operational_lines[0], input.idempotency_key);
      for (const o of input.operational_lines.slice(1)) recordOperational(o);
    } else {
      const tx = mkTx(s, "belanja", stockTotal);
      tx.note = input.note?.trim()
        ? `${input.note}${input.receipt_date ? ` (struk ${input.receipt_date})` : ""}`
        : input.receipt_date ? `Foto struk ${input.receipt_date}` : "Foto struk";
      tx.supplier = supplier; tx.supplier_name = supplier || null;
      tx.paid = !input.pay_later;
      for (const l of input.lines) {
        const item = s.items.find((i) => i.id === l.item_id)!;
        const newStock = item.stock_milli + l.qty_milli;
        item.avg_cost_rupiah = item.stock_milli > 0
          ? Math.trunc((item.stock_milli * item.avg_cost_rupiah
              + l.total_cost_rupiah * 1000) / newStock)
          : Math.trunc((l.total_cost_rupiah * 1000) / l.qty_milli);
        item.last_buy_price_rupiah = Math.trunc((l.total_cost_rupiah * 1000) / l.qty_milli);
        item.usage_count += 1;
        tx.lines.push({ item_id: item.id, item_name: item.name, unit: item.unit,
          qty_milli: l.qty_milli, unit_price_rupiah: item.last_buy_price_rupiah,
          package_id: null, variant_id: null, variant_name: null,
          discount_rupiah: 0, cogs_rupiah: 0, note: null });
        addMove(s, item, l.qty_milli, item.avg_cost_rupiah, tx.id, "belanja");
      }
      if (input.pay_later) {
        tx.payments = [{ method: "hutang", amount_rupiah: stockTotal }];
        const sup = supplier ? ensureSupplier(s, supplier) : null;
        s.payables.push({ id: s.seq.payable++, supplier_id: sup,
          supplier_name: supplier || null, transaction_id: tx.id,
          amount_rupiah: stockTotal, remaining_rupiah: stockTotal,
          due_date: null, status: "open", created_at: tx.created_at });
      } else {
        tx.payments = [{ method: "tunai", amount_rupiah: stockTotal }];
        addCash(s, -stockTotal, "laci", tx, "belanja");
      }
      if (input.idempotency_key) s.idem[input.idempotency_key] = tx.id;
      txId = tx.id;
      for (const o of input.operational_lines) recordOperational(o);
    }
    saveMock(s);
    for (const l of input.lines) {
      if (l.alias?.trim()) {
        try { mock3.linkItemAlias(l.item_id, l.alias, supplier || null); }
        catch { /* alias menabrak nama item lain: lewati saja */ }
      }
    }
    let photoId: number | null = null;
    if (input.photo_base64?.trim()) {
      photoId = mock3.saveReceiptPhoto(input.photo_base64, txId,
        supplier || null, input.receipt_date ?? null, grandTotal).id;
    }
    const s2 = loadMock();
    s2.receiptRecords.push({ transaction_id: txId, photo_id: photoId,
      fingerprint: check.fingerprint, photo_hash: check.photo_hash,
      supplier_name: supplier || null, supplier_key: supplierKeyOf(supplier),
      receipt_date: input.receipt_date ?? null, total_rupiah: grandTotal,
      lines_json: receiptLinesJson(input.lines, operationalTotal),
      force_duplicate: check.is_suspect && !!input.force_duplicate,
      duplicate_of_transaction_id: check.is_suspect
        ? check.matches[0].transaction_id : null,
      created_at: nowIso() });
    saveMock(s2);
    return { transaction_id: txId,
      total_rupiah: input.lines.length === 0 ? operationalTotal : stockTotal,
      operational_total_rupiah: operationalTotal,
      operational_transaction_ids: operationalIds, photo_id: photoId,
      fingerprint: check.fingerprint,
      duplicate_forced: check.is_suspect && !!input.force_duplicate,
      duplicate_of_transaction_id: check.is_suspect
        ? check.matches[0].transaction_id : null };
  },

  /* ---- template + CSV ---- */
  listTemplates(): BusinessTemplate[] { return BUSINESS_TEMPLATES; },
  applyTemplate(templateId: string): ApplyTemplateResult {
    const template = BUSINESS_TEMPLATES.find((t) => t.id === templateId);
    if (!template) throw new Error("template tidak dikenal");
    const s = loadMock();
    if (s.items.length > 0 || s.txs.length > 0) {
      throw new Error("template hanya untuk usaha baru/kosong; data yang sudah ada tidak ditimpa");
    }
    const ids: number[] = [];
    for (const item of template.items) {
      const created = mock.createItemFull({ name: item.name, kind: item.kind,
        unit: item.unit, sellPriceRupiah: item.sell_price_rupiah,
        minStockMilli: item.min_stock_milli, openingStockMilli: 0,
        openingCostRupiah: 0 });
      ids.push(created.id);
      for (const [unitName, factor] of item.purchase_units) {
        mock.addItemUnit(created.id, unitName, factor);
      }
      for (const alias of item.aliases) {
        try { mock3.linkItemAlias(created.id, alias, null); } catch { /* lewati */ }
      }
    }
    const s2 = loadMock();
    if (s2.profile) s2.profile.business_type = template.name;
    s2.settings["applied_template_id"] = template.id;
    saveMock(s2);
    return { template_id: template.id, created_item_ids: ids,
      created_count: ids.length };
  },
  previewImportCsv(csv: string): CsvImportPreview {
    if (csv.length > 2 * 1024 * 1024) throw new Error("file CSV terlalu besar (maks 2 MB)");
    const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) throw new Error("CSV kosong");
    const delim = lines[0].includes(";") ? ";" : ",";
    const split = (line: string) => {
      const out: string[] = []; let cur = ""; let quoted = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quoted) {
          if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
          else if (c === '"') quoted = false;
          else cur += c;
        } else if (c === '"' && cur.trim() === "") { quoted = true; cur = ""; }
        else if (c === delim) { out.push(cur.trim()); cur = ""; }
        else cur += c;
      }
      out.push(cur.trim());
      return out;
    };
    const cols = split(lines[0]).map((c) => normalizeName(c).replace(/ /g, "_"));
    const col = (names: string[]) => {
      const i = cols.findIndex((c) => names.includes(c));
      return i >= 0 ? i : null;
    };
    const cName = col(["nama", "name", "item"]);
    const cKind = col(["jenis", "kind", "tipe"]);
    const cUnit = col(["satuan", "unit"]);
    if (cName === null || cKind === null || cUnit === null) {
      throw new Error("header CSV wajib memuat kolom nama, jenis, satuan (lihat contoh file)");
    }
    const cPrice = col(["harga_jual", "harga", "sell_price", "price"]);
    const cStock = col(["stok_awal", "stok", "opening_stock"]);
    const cCost = col(["nilai_stok_awal", "nilai_stok", "opening_cost"]);
    const cMin = col(["stok_minimum", "min_stok", "min_stock"]);
    const cBarcode = col(["barcode", "kode_barcode"]);
    const s = loadMock();
    const existing = new Set(s.items.map((i) => `${normalizeName(i.name)}|${i.kind}`));
    const existingBarcodes = new Set(s.items.map((i) => i.barcode).filter(Boolean));
    const seen = new Set<string>(); const seenBarcodes = new Set<string>();
    const kindOf = (raw: string) => {
      const k = normalizeName(raw);
      return k === "bahan" || k === "bahan baku" ? "bahan"
        : k === "kemasan" ? "kemasan"
        : k === "menu" || k === "jasa" ? "menu"
        : k === "produk" || k === "barang" ? "produk" : "";
    };
    const parseNum = (raw: string): number | null => {
      const cleaned = raw.trim().replace(/^Rp/i, "").replace(/\s/g, "");
      if (!cleaned) return 0;
      const normalized = cleaned.includes(",")
        ? cleaned.replace(/\./g, "").replace(",", ".")
        : /\.\d{3}$/.test(cleaned) ? cleaned.replace(/\./g, "") : cleaned;
      const v = Number(normalized);
      return Number.isFinite(v) && v >= 0 ? v : null;
    };
    const rows: CsvImportRow[] = [];
    lines.slice(1).forEach((line, idx) => {
      if (rows.length >= 5_000) throw new Error("CSV melebihi 5.000 baris; pecah file-nya");
      const cells = split(line);
      const get = (c: number | null) => (c === null ? "" : cells[c] ?? "");
      const name = get(cName); const kindRaw = get(cKind); const unit = get(cUnit);
      const errors: string[] = [];
      if (!name.trim()) errors.push("nama kosong");
      if (isOperationalName(name)) {
        errors.push("gas/listrik adalah biaya operasional, bukan item stok");
      }
      const kind = kindOf(kindRaw);
      if (!kind) errors.push(`jenis '${kindRaw}' tidak dikenal (bahan/kemasan/menu/produk)`);
      if (!unit.trim()) errors.push("satuan kosong");
      const num = (c: number | null, label: string) => {
        const raw = get(c);
        if (!raw.trim()) return 0;
        const v = parseNum(raw);
        if (v === null) { errors.push(`${label} '${raw}' bukan angka valid`); return 0; }
        return v;
      };
      const barcode = get(cBarcode).trim() || null;
      if (barcode && (barcode.length < 4 || !/^[A-Za-z0-9-]+$/.test(barcode))) {
        errors.push(`barcode '${barcode}' tidak valid`);
      }
      const row: CsvImportRow = { row_number: idx + 2, name, kind, unit,
        sell_price_rupiah: Math.round(num(cPrice, "harga_jual")),
        opening_stock_milli: Math.round(num(cStock, "stok_awal") * 1000),
        opening_cost_rupiah: Math.round(num(cCost, "nilai_stok_awal")),
        min_stock_milli: Math.round(num(cMin, "stok_minimum") * 1000),
        barcode, status: "valid", message: "siap diimport" };
      if (errors.length > 0) {
        row.status = "error"; row.message = errors.join("; ");
      } else {
        const key = `${normalizeName(name)}|${kind}`;
        const dupName = existing.has(key) || seen.has(key);
        const dupBarcode = !!barcode
          && (existingBarcodes.has(barcode) || seenBarcodes.has(barcode));
        if (dupName || dupBarcode) {
          row.status = "duplikat";
          row.message = dupBarcode && !dupName
            ? "barcode sudah dipakai item lain; baris dilewati"
            : "item nama+jenis ini sudah ada; baris dilewati";
        } else {
          seen.add(key);
          if (barcode) seenBarcodes.add(barcode);
        }
      }
      rows.push(row);
    });
    return { rows,
      valid_count: rows.filter((r) => r.status === "valid").length,
      error_count: rows.filter((r) => r.status === "error").length,
      duplicate_count: rows.filter((r) => r.status === "duplikat").length,
      delimiter: delim };
  },
  importCsv(csv: string): CsvImportResult {
    const preview = mock3.previewImportCsv(csv);
    const ids: number[] = [];
    for (const row of preview.rows.filter((r) => r.status === "valid")) {
      const created = mock.createItemFull({ name: row.name, kind: row.kind,
        unit: row.unit, sellPriceRupiah: row.sell_price_rupiah,
        minStockMilli: row.min_stock_milli,
        openingStockMilli: row.opening_stock_milli,
        openingCostRupiah: row.opening_cost_rupiah,
        barcode: row.barcode });
      ids.push(created.id);
    }
    return { imported_count: ids.length,
      duplicate_count: preview.duplicate_count,
      error_count: preview.error_count, imported_item_ids: ids,
      rows: preview.rows };
  },
  csvImportExample(): TextFile {
    return { filename: "contoh-import-item.csv",
      content: "nama;jenis;satuan;harga_jual;stok_awal;nilai_stok_awal;stok_minimum;barcode\n"
        + "Beras;bahan;kg;0;25;350000;5;\n"
        + "Telur Ayam;bahan;pcs;0;60;120000;30;\n"
        + "Nasi Ayam Geprek;menu;pcs;12000;0;0;0;\n"
        + "Minyak Goreng 1 L;produk;pcs;19000;12;204000;6;8991234567890\n" };
  },

  /* ---- margin ---- */
  targetMarginBp(): number {
    const v = Number(loadMock().settings["target_margin_bp"] ?? 5_500);
    return Math.min(9_000, Math.max(0, Number.isFinite(v) ? v : 5_500));
  },
  setTargetMarginBp(bp: number): void {
    if (bp < 0 || bp > 9_000) throw new Error("target margin harus 0% sampai 90%");
    mock.setSetting("target_margin_bp", String(bp));
  },
  priceSuggestions(): PriceSuggestion[] {
    const s = loadMock();
    const target = mock3.targetMarginBp();
    const now = Math.trunc(Date.now() / 1000);
    const ceil500 = (v: number) => (v <= 0 ? 0 : Math.ceil(v / 500) * 500);
    const forMargin = (hpp: number, bp: number) =>
      hpp <= 0 || bp >= 10_000 ? null
        : ceil500(Math.trunc((hpp * 10_000) / (10_000 - bp)));
    const out: PriceSuggestion[] = [];
    for (const item of s.items.filter((i) => i.active
        && (i.kind === "menu" || i.kind === "produk"))) {
      const recipe = mock.getRecipe(item.id);
      const [hpp, source] = recipe && recipe.est_hpp_rupiah > 0
        ? [recipe.est_hpp_rupiah, "resep"]
        : item.last_hpp_rupiah > 0 ? [item.last_hpp_rupiah, "batch_terakhir"]
        : item.avg_cost_rupiah > 0 ? [item.avg_cost_rupiah, "rata_rata_beli"]
        : [0, "belum_ada"];
      const price = item.sell_price_rupiah;
      const marginBp = price > 0 && hpp > 0
        ? Math.trunc(((price - hpp) * 10_000) / price) : null;
      const status = hpp <= 0 ? "tanpa_hpp" : price <= 0 ? "tanpa_harga"
        : price < hpp ? "rugi" : (marginBp ?? 0) < target ? "tipis" : "sehat";
      const snooze = s.marginSnoozes[String(item.id)];
      let snoozed = false; let dismissed = false;
      let until: number | null = null;
      if (snooze && snooze.hpp_rupiah === hpp
          && snooze.sell_price_rupiah === price) {
        if (snooze.action === "snooze" && (snooze.until_epoch ?? 0) > now) {
          snoozed = true; until = snooze.until_epoch;
        } else if (snooze.action === "dismiss") dismissed = true;
      }
      out.push({ item_id: item.id, item_name: item.name, unit: item.unit,
        sell_price_rupiah: price, hpp_rupiah: hpp, hpp_source: source,
        margin_bp: marginBp, target_margin_bp: target,
        suggested_price_rupiah: forMargin(hpp, target),
        suggested_low_rupiah: forMargin(hpp, Math.max(0, target - 1_000)),
        suggested_high_rupiah: forMargin(hpp, Math.min(9_000, target + 1_000)),
        status, snoozed, dismissed, snooze_until_epoch: until,
        action_needed: ["rugi", "tipis", "tanpa_harga"].includes(status)
          && !snoozed && !dismissed });
    }
    const rank = (x: PriceSuggestion) => x.status === "rugi" ? 0
      : x.status === "tanpa_harga" ? 1 : x.status === "tipis" ? 2
      : x.status === "sehat" ? 3 : 4;
    return out.sort((a, b) => rank(a) - rank(b)
      || a.item_name.localeCompare(b.item_name));
  },
  snoozeMargin(itemId: number, days: number | null): void {
    const s = loadMock();
    const d = days ?? Number(s.settings["margin_snooze_days"] ?? 7);
    if (d < 1 || d > 90) throw new Error("snooze margin harus 1 sampai 90 hari");
    const item = s.items.find((i) => i.id === itemId);
    if (!item) throw new Error("item tidak ditemukan");
    const sug = mock3.priceSuggestions().find((x) => x.item_id === itemId);
    s.marginSnoozes[String(itemId)] = { action: "snooze",
      until_epoch: Math.trunc(Date.now() / 1000) + d * 86_400,
      hpp_rupiah: sug?.hpp_rupiah ?? item.avg_cost_rupiah,
      sell_price_rupiah: item.sell_price_rupiah };
    saveMock(s);
  },
  dismissMargin(itemId: number): void {
    const s = loadMock();
    const item = s.items.find((i) => i.id === itemId);
    if (!item) throw new Error("item tidak ditemukan");
    const sug = mock3.priceSuggestions().find((x) => x.item_id === itemId);
    s.marginSnoozes[String(itemId)] = { action: "dismiss", until_epoch: null,
      hpp_rupiah: sug?.hpp_rupiah ?? item.avg_cost_rupiah,
      sell_price_rupiah: item.sell_price_rupiah };
    saveMock(s);
  },
  clearMarginSnooze(itemId: number): void {
    const s = loadMock();
    delete s.marginSnoozes[String(itemId)];
    saveMock(s);
  },

  /* ---- daftar belanja + rencana ---- */
  setProductionPlan(lines: ProductionPlanInput[]): ProductionPlanLine[] {
    const s = loadMock();
    for (const l of lines) {
      if (l.qty_milli <= 0) throw new Error("qty rencana produksi harus lebih dari nol");
      const item = s.items.find((i) => i.id === l.menu_item_id);
      if (!item) throw new Error("menu rencana produksi tidak ditemukan");
      if (item.kind !== "menu" && item.kind !== "produk") {
        throw new Error("rencana produksi hanya untuk menu/produk jadi");
      }
      if (!mock.getRecipe(l.menu_item_id)) {
        throw new Error("menu rencana produksi belum punya resep; buat resep dulu agar kebutuhan bahan bisa dihitung");
      }
    }
    s.productionPlan = lines.map((l) => {
      const item = s.items.find((i) => i.id === l.menu_item_id)!;
      return { id: s.seq.plan++, menu_item_id: l.menu_item_id,
        menu_name: item.name, unit: item.unit, qty_milli: l.qty_milli,
        planned_date: l.planned_date ?? null, note: l.note ?? null };
    });
    saveMock(s);
    return s.productionPlan;
  },
  getProductionPlan(): ProductionPlanLine[] {
    return loadMock().productionPlan;
  },
  shoppingSuggestions(plan: ProductionPlanInput[] | null): ShoppingSuggestions {
    const s = loadMock();
    const planInputs = plan ?? s.productionPlan.map((l) => ({
      menu_item_id: l.menu_item_id, qty_milli: l.qty_milli,
      planned_date: l.planned_date, note: l.note,
    }));
    const need = new Map<number, number>();
    for (const p of planInputs) {
      if (p.qty_milli <= 0) throw new Error("qty rencana produksi harus lebih dari nol");
      const recipe = mock.getRecipe(p.menu_item_id);
      if (!recipe) throw new Error("menu rencana produksi belum punya resep");
      for (const line of recipe.lines) {
        const qty = Math.ceil((line.qty_milli * p.qty_milli) / recipe.yield_milli);
        need.set(line.item_id, (need.get(line.item_id) ?? 0) + qty);
      }
    }
    const lines: ShoppingSuggestion[] = [];
    for (const item of s.items.filter((i) => i.active && i.kind !== "menu")) {
      const planNeed = need.get(item.id) ?? 0;
      const shortage = Math.max(0, planNeed - item.stock_milli);
      const low = item.min_stock_milli > 0 && item.stock_milli <= item.min_stock_milli;
      const habis = item.stock_milli <= 0 && item.usage_count > 0;
      if (!low && !habis && shortage <= 0) continue;
      const target = Math.max(
        item.min_stock_milli > 0 ? item.min_stock_milli * 2 : item.stock_milli,
        planNeed);
      let suggested = Math.max(target - item.stock_milli, shortage);
      if (suggested <= 0 && habis) suggested = 1_000;
      if (suggested <= 0) continue;
      const estPrice = item.last_buy_price_rupiah > 0
        ? item.last_buy_price_rupiah : item.avg_cost_rupiah;
      lines.push({ item_id: item.id, item_name: item.name, kind: item.kind,
        unit: item.unit, stock_milli: item.stock_milli,
        min_stock_milli: item.min_stock_milli, plan_need_milli: planNeed,
        target_stock_milli: target, suggested_qty_milli: suggested,
        est_cost_rupiah: Math.trunc((suggested * estPrice) / 1000),
        est_price_rupiah: estPrice,
        reason: habis ? "habis" : shortage > 0 ? "rencana_produksi" : "stok_menipis",
        checked: !!s.shoppingChecks[String(item.id)] });
    }
    const rank = (r: string) => r === "habis" ? 0 : r === "rencana_produksi" ? 1 : 2;
    lines.sort((a, b) => rank(a.reason) - rank(b.reason)
      || a.item_name.localeCompare(b.item_name));
    return { lines,
      total_est_cost_rupiah: lines.reduce((sum, l) => sum + l.est_cost_rupiah, 0),
      plan: s.productionPlan };
  },
  setShoppingChecked(itemId: number, checked: boolean): void {
    const s = loadMock();
    if (!s.items.some((i) => i.id === itemId)) throw new Error("item tidak ditemukan");
    s.shoppingChecks[String(itemId)] = checked;
    saveMock(s);
  },
  clearShoppingChecks(): void {
    const s = loadMock();
    s.shoppingChecks = {};
    saveMock(s);
  },
  shoppingListText(plan: ProductionPlanInput[] | null): TextFile {
    const s = mock3.shoppingSuggestions(plan);
    const store = mock.getProfile().store_name;
    let out = `Daftar Belanja${store ? ` ${store}` : ""}\n`;
    if (s.lines.length === 0) out += "Tidak ada yang perlu dibeli. Stok aman.\n";
    for (const l of s.lines) {
      out += `${l.checked ? "[x]" : "[ ]"} ${l.item_name} — ${fmtQty(l.suggested_qty_milli)} ${l.unit} (stok ${fmtQty(l.stock_milli)})${l.est_cost_rupiah > 0 ? `, perkiraan Rp${l.est_cost_rupiah}` : ""}\n`;
    }
    if (s.total_est_cost_rupiah > 0) {
      out += `Total perkiraan: Rp${s.total_est_cost_rupiah}\n`;
    }
    return { filename: "daftar-belanja.txt", content: out };
  },

  /* ---- notifikasi ---- */
  generateNotifications(): NotificationList {
    const s = loadMock();
    const active = new Set<string>();
    const upsert = (kind: string, key: string, title: string, body: string,
                    target: string, targetId: number | null, severity: string) => {
      active.add(key);
      const existing = s.notifications.find((n) => n.dedupe_key === key);
      if (existing) {
        Object.assign(existing, { kind, title, body,
          target_screen: target, target_id: targetId, severity });
      } else {
        s.notifications.push({ id: s.seq.notification++, kind, title, body,
          read: false, created_at: nowIso(), target_screen: target,
          target_id: targetId, severity, dedupe_key: key });
      }
    };
    for (const item of s.items.filter((i) => i.active && i.kind !== "menu")) {
      const low = item.min_stock_milli > 0 && item.stock_milli <= item.min_stock_milli;
      const habis = item.stock_milli <= 0 && item.usage_count > 0;
      if (!low && !habis) continue;
      upsert("stok_menipis", `stok_menipis:${item.id}`,
        `Stok ${item.name} ${habis ? "habis" : "menipis"}`,
        `Tersisa ${fmtQty(item.stock_milli)} ${item.unit} (minimum ${fmtQty(item.min_stock_milli)} ${item.unit}). Masuk daftar belanja.`,
        "stok", item.id, habis ? "penting" : "peringatan");
    }
    // Mock browser tidak punya backup file; pengingat tampil sampai
    // setting backup_reminder_days=0 (nonaktif), sama seperti native
    // yang belum pernah backup.
    if (s.settings["backup_reminder_days"] !== "0") {
      upsert("backup_lama", "backup_lama", "Backup data sudah lama",
        "Belum pernah backup. Buat backup terenkripsi agar data aman bila HP hilang/rusak.",
        "backup", null, "peringatan");
    }
    for (const sug of mock3.priceSuggestions().filter((x) => x.action_needed)) {
      upsert("margin", `margin:${sug.item_id}`,
        `Margin ${sug.item_name} ${sug.status === "rugi" ? "rugi" : "tipis"}`,
        `Harga Rp${sug.sell_price_rupiah} vs HPP Rp${sug.hpp_rupiah}. Saran harga Rp${sug.suggested_price_rupiah ?? 0}.`,
        "harga", sug.item_id, sug.status === "rugi" ? "penting" : "peringatan");
    }
    const dash = mock.dashboard();
    if (dash.penjualan_hari_ini_rupiah > 0) {
      const today = new Date().toISOString().slice(0, 10);
      upsert("ringkasan", `ringkasan:${today}`, "Ringkasan hari ini",
        `Penjualan hari ini Rp${dash.penjualan_hari_ini_rupiah}. Saldo kas Rp${dash.saldo_rupiah}.`,
        "beranda", null, "info");
    }
    s.notifications = s.notifications.filter((n) =>
      n.kind === "ringkasan" || !n.dedupe_key || active.has(n.dedupe_key));
    saveMock(s);
    return mock3.listNotifications(100);
  },
  listNotifications(limit: number): NotificationList {
    const all = [...loadMock().notifications]
      .sort((a, b) => Number(a.read) - Number(b.read) || b.id - a.id);
    return { notifications: all.slice(0, Math.min(500, Math.max(1, limit)))
        .map(({ dedupe_key: _k, ...n }) => n),
      unread_count: all.filter((n) => !n.read).length };
  },
  notificationUnreadCount(): number {
    return loadMock().notifications.filter((n) => !n.read).length;
  },
  markNotificationRead(id: number): number {
    const s = loadMock();
    const n = s.notifications.find((x) => x.id === id);
    if (!n) throw new Error("notifikasi tidak ditemukan");
    n.read = true; saveMock(s);
    return s.notifications.filter((x) => !x.read).length;
  },
  markAllNotificationsRead(): number {
    const s = loadMock();
    for (const n of s.notifications) n.read = true;
    saveMock(s);
    return 0;
  },

  /* ---- penyimpanan + diagnostik + bon ---- */
  storageStats(): StorageStats {
    const s = loadMock();
    let dbBytes = 0;
    try { dbBytes = (localStorage.getItem(MOCK_KEY) ?? "").length; } catch { /* abaikan */ }
    return { database_bytes: dbBytes, photo: mock3.photoStorageStats(),
      backup_count: 0, backup_bytes: 0, item_count: s.items.length,
      transaction_count: s.txs.length, logo_bytes: 0 };
  },
  logDiagnostic(source: string, message: string): DiagnosticLog {
    const s = loadMock();
    const [code, generic] = classifyDiagnostic(message);
    const cleanSource = source.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 64) || "app";
    const log: DiagnosticLog = { id: s.seq.diagnostic++, level: "error",
      source: cleanSource, code, message: generic, created_at: nowIso() };
    s.diagnosticLogs.push(log);
    s.diagnosticLogs = s.diagnosticLogs.slice(-500);
    saveMock(s);
    return log;
  },
  listDiagnosticLogs(limit: number): DiagnosticLog[] {
    return [...loadMock().diagnosticLogs].sort((a, b) => b.id - a.id)
      .slice(0, Math.min(500, Math.max(1, limit)));
  },
  clearDiagnosticLogs(): void {
    const s = loadMock();
    s.diagnosticLogs = [];
    saveMock(s);
  },
  diagnosticsInfo(): DiagnosticsInfo {
    return { app_version: "0.1.0", schema_version: 5,
      storage: mock3.storageStats(),
      log_count: loadMock().diagnosticLogs.length,
      generated_at: nowIso() };
  },
  exportDiagnosticLog(): TextFile {
    const info = mock3.diagnosticsInfo();
    let out = `Diagnostik UsahaKu\nVersi aplikasi: ${info.app_version}\nVersi skema database: ${info.schema_version}\nDibuat: ${info.generated_at}\nUkuran database: ${info.storage.database_bytes} byte\nFoto struk: ${info.storage.photo.photo_count} file, ${info.storage.photo.total_bytes} byte\nBackup tercatat: ${info.storage.backup_count} (${info.storage.backup_bytes} byte)\nItem: ${info.storage.item_count}, transaksi: ${info.storage.transaction_count}\n\nLog error lokal (tanpa data usaha):\n`;
    const logs = mock3.listDiagnosticLogs(500).reverse();
    if (logs.length === 0) out += "(belum ada error tercatat)\n";
    for (const log of logs) {
      out += `${log.created_at} [${log.level}] ${log.source} ${log.code}: ${log.message}\n`;
    }
    return { filename: "diagnostik-usahaku.txt", content: out };
  },
  bonLimitMode(): string {
    return loadMock().settings["bon_limit_mode"] === "peringatan"
      ? "peringatan" : "blokir";
  },
  setBonLimitMode(mode: string): void {
    if (mode !== "blokir" && mode !== "peringatan") {
      throw new Error("mode batas bon harus 'blokir' atau 'peringatan'");
    }
    mock.setSetting("bon_limit_mode", mode);
  },
  bonReminder(customerId: number): BonReminder {
    const customer = mock.listCustomers().find((c) => c.id === customerId);
    if (!customer) throw new Error("pelanggan tidak ditemukan");
    if (customer.outstanding_rupiah <= 0) {
      throw new Error("pelanggan ini tidak punya bon berjalan");
    }
    const store = mock.getProfile().store_name;
    const due = customer.nearest_due_date
      ? ` Jatuh tempo terdekat: ${customer.nearest_due_date}.` : "";
    const text = `Halo ${customer.name}, ini pengingat dari ${store || "toko kami"}: sisa bon Anda Rp${customer.outstanding_rupiah} (${customer.open_count} catatan).${due} Terima kasih.`;
    let waUrl: string | null = null;
    if (customer.whatsapp) {
      const digits = customer.whatsapp.replace(/\D/g, "");
      const intl = digits.startsWith("0") ? `62${digits.slice(1)}` : digits;
      if (intl.length >= 10) {
        waUrl = `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
      }
    }
    return { customer_id: customerId, customer_name: customer.name,
      whatsapp: customer.whatsapp,
      total_remaining_rupiah: customer.outstanding_rupiah,
      open_count: customer.open_count,
      oldest_due_date: customer.nearest_due_date, text, wa_url: waUrl };
  },
};

/* ------------------------------------------------------------------ */
/* Public adapter. Native commands per backend contract; create/add   */
/* may return the row or just its id, so normalize by refetching.     */
/* ------------------------------------------------------------------ */

async function resolveItem(result: Item | number | null, fallbackName?: string): Promise<Item> {
  if (result && typeof result === "object") return result;
  const items = await api.items.list(true);
  const found = typeof result === "number"
    ? items.find((i) => i.id === result)
    : items.filter((i) => i.name === fallbackName).at(-1);
  if (!found) throw new Error("Item tersimpan tapi tidak terbaca ulang");
  return found;
}
const mockCall = <T,>(f: () => T): Promise<T> => Promise.resolve().then(f);
const normSummary = (t: TxSummary): TxSummary => ({ ...t, note: t.note ?? "" });
const normDetail = (t: TxDetail): TxDetail => ({ ...t, note: t.note ?? "" });

export const api = {
  profile: {
    get: (): Promise<Profile> =>
      isNative ? invoke<Profile>("get_profile") : mockCall(() => mock.getProfile()),
    set: (owner: string, store: string, businessType: string, openingCash: number): Promise<Profile> =>
      isNative
        ? invoke<Profile | null>("set_profile", { owner, store, businessType, openingCash })
            .then((p) => p ?? api.profile.get())
        : mockCall(() => mock.setProfile(owner, store, businessType, openingCash)),
  },
  dashboard: {
    get: (): Promise<Dashboard> =>
      isNative
        ? invoke<Dashboard>("get_dashboard")
            .then((d) => ({ ...d, recent: d.recent.map(normSummary) }))
        : mockCall(() => mock.dashboard()),
  },
  items: {
    list: (includeInactive = false): Promise<Item[]> =>
      isNative
        ? invoke<Item[]>("list_items", { includeInactive })
        : mockCall(() => mock.listItems(includeInactive)),
    createFull: (a: {
      name: string; kind: string; unit: string; sellPriceRupiah: number;
      minStockMilli: number; openingStockMilli: number; openingCostRupiah: number;
      barcode?: string | null; wholesalePriceRupiah?: number;
      wholesaleMinQtyMilli?: number;
    }): Promise<Item> =>
      isNative
        ? invoke<Item | number | null>("create_item_ext", {
            ...a, barcode: a.barcode ?? null,
            wholesalePriceRupiah: a.wholesalePriceRupiah ?? 0,
            wholesaleMinQtyMilli: a.wholesaleMinQtyMilli ?? 10_000,
          }).then((r) => resolveItem(r, a.name))
        : mockCall(() => mock.createItemFull(a)),
    update: async (id: number, a: {
      name: string; kind: string; unit: string; sellPriceRupiah: number;
      minStockMilli: number; barcode?: string | null;
      wholesalePriceRupiah?: number; wholesaleMinQtyMilli?: number;
    }): Promise<Item> => {
      if (!isNative) {
        const item = mock.updateItem(id, a);
        if (a.barcode !== undefined || a.wholesalePriceRupiah !== undefined
            || a.wholesaleMinQtyMilli !== undefined) {
          return mock.updateItemPricing(id, {
            sellPriceRupiah: a.sellPriceRupiah,
            wholesalePriceRupiah: a.wholesalePriceRupiah ?? item.wholesale_price_rupiah,
            wholesaleMinQtyMilli: a.wholesaleMinQtyMilli ?? item.wholesale_min_qty_milli,
            barcode: a.barcode !== undefined ? a.barcode : item.barcode,
          });
        }
        return item;
      }
      await invoke("update_item", { id, name: a.name, kind: a.kind, unit: a.unit,
        sellPriceRupiah: a.sellPriceRupiah, minStockMilli: a.minStockMilli });
      if (a.barcode !== undefined || a.wholesalePriceRupiah !== undefined
          || a.wholesaleMinQtyMilli !== undefined) {
        const current = (await api.items.list(true)).find((i) => i.id === id);
        await invoke("update_item_pricing", { id,
          sellPriceRupiah: a.sellPriceRupiah,
          wholesalePriceRupiah: a.wholesalePriceRupiah ?? current?.wholesale_price_rupiah ?? 0,
          wholesaleMinQtyMilli: a.wholesaleMinQtyMilli ?? current?.wholesale_min_qty_milli ?? 10_000,
          barcode: a.barcode !== undefined ? a.barcode : current?.barcode ?? null });
      }
      return resolveItem(id);
    },
    updatePricing: (id: number, a: {
      sellPriceRupiah: number; wholesalePriceRupiah: number;
      wholesaleMinQtyMilli: number; barcode: string | null;
    }): Promise<Item> =>
      isNative
        ? invoke("update_item_pricing", { id, ...a }).then(() => resolveItem(id))
        : mockCall(() => mock.updateItemPricing(id, a)),
    byBarcode: (barcode: string): Promise<Item | null> =>
      isNative
        ? invoke<Item | null>("find_item_by_barcode", { barcode })
        : mockCall(() => mock.findByBarcode(barcode)),
    setActive: (id: number, active: boolean): Promise<Item> =>
      isNative
        ? invoke<Item | number | null>("set_item_active", { id, active }).then((r) => resolveItem(r ?? id))
        : mockCall(() => mock.setItemActive(id, active)),
    addUnit: (itemId: number, unitName: string, factorMilli: number): Promise<Item> =>
      isNative
        ? invoke<Item | number | null>("add_item_unit", { itemId, unitName, factorMilli })
            .then((r) => resolveItem(r ?? itemId))
        : mockCall(() => mock.addItemUnit(itemId, unitName, factorMilli)),
    addVariant: (itemId: number, name: string, priceDeltaRupiah: number): Promise<Item> =>
      isNative
        ? invoke("add_variant", { itemId, name, priceDeltaRupiah })
            .then(() => resolveItem(itemId))
        : mockCall(() => mock.addVariant(itemId, name, priceDeltaRupiah)),
    updateVariant: (itemId: number, variantId: number, name: string,
                    priceDeltaRupiah: number): Promise<Item> =>
      isNative
        ? invoke("update_variant", { variantId, name, priceDeltaRupiah })
            .then(() => resolveItem(itemId))
        : mockCall(() => mock.updateVariant(variantId, name, priceDeltaRupiah)),
    deleteVariant: (itemId: number, variantId: number): Promise<Item> =>
      isNative
        ? invoke("delete_variant", { variantId }).then(() => resolveItem(itemId))
        : Promise.resolve().then(() => { mock.deleteVariant(variantId); return resolveItemMock(itemId); }),
    history: (itemId: number): Promise<StockMove[]> =>
      isNative
        ? invoke<StockMove[]>("item_history", { itemId })
            .then((rows) => rows.map((m) => ({ ...m, reason: m.reason ?? "" })))
        : mockCall(() => mock.itemHistory(itemId)),
    opname: (itemId: number, physicalMilli: number, reason: string,
             idempotencyKey?: string | null): Promise<unknown> =>
      isNative
        ? invoke("opname", { itemId, physicalMilli, reason,
            idempotencyKey: idempotencyKey ?? null })
        : mockCall(() => mock.opname(itemId, physicalMilli, reason, idempotencyKey)),
    shoppingList: async (): Promise<Item[]> => {
      if (!isNative) return mock.shoppingList();
      const raw = await invoke<unknown[]>("shopping_list");
      return raw.map((r) => {
        const row = r as { item?: Item };
        return row.item ?? (r as Item);
      });
    },
  },
  purchase: {
    multi: (a: {
      lines: PurchaseLine[]; payLater: boolean; supplierName: string;
      note: string; idempotencyKey: string;
    }): Promise<TxSummary | number | null> =>
      isNative ? invoke("purchase_multi", a) : mockCall(() => mock.purchaseMulti(a)),
  },
  transactions: {
    list: (kind: string | null): Promise<TxSummary[]> =>
      isNative
        ? invoke<TxSummary[]>("list_transactions", { kind })
            .then((rows) => rows.map(normSummary))
        : mockCall(() => mock.listTransactions(kind)),
    get: (id: number): Promise<TxDetail> =>
      isNative
        ? invoke<TxDetail>("get_transaction", { id }).then(normDetail)
        : mockCall(() => mock.getTransaction(id)),
    void: (transactionId: number, reason: string): Promise<unknown> =>
      isNative
        ? invoke("void_transaction", { transactionId, reason })
        : mockCall(() => mock2.voidTransaction(transactionId, reason)),
  },
  recipes: {
    get: (menuItemId: number): Promise<Recipe | null> =>
      isNative
        ? invoke<Recipe | null>("get_recipe", { menuItemId })
        : mockCall(() => mock.getRecipe(menuItemId)),
    list: (): Promise<Recipe[]> =>
      isNative ? invoke<Recipe[]>("list_recipes") : mockCall(() => mock.listRecipes()),
    set: (menuItemId: number, yieldMilli: number, lines: RecipeLineInput[]): Promise<unknown> =>
      isNative
        ? invoke("set_recipe", { menuItemId, yieldMilli, lines })
        : mockCall(() => mock.setRecipe(menuItemId, yieldMilli, lines)),
  },
  production: {
    produce: (a: { menuItemId: number; outputQtyMilli: number;
                   note?: string | null; idempotencyKey?: string | null })
      : Promise<ProductionResult> =>
      isNative
        ? invoke<ProductionResult>("produce", {
            menuItemId: a.menuItemId, outputQtyMilli: a.outputQtyMilli,
            note: a.note ?? null, idempotencyKey: a.idempotencyKey ?? null })
        : mockCall(() => mock.produce(a.menuItemId, a.outputQtyMilli,
            a.note ?? null, a.idempotencyKey ?? null)),
    list: (): Promise<ProductionSummary[]> =>
      isNative
        ? invoke<ProductionSummary[]>("list_productions")
        : mockCall(() => mock.listProductions()),
    get: (transactionId: number): Promise<ProductionDetail> =>
      isNative
        ? invoke<ProductionDetail>("get_production", { transactionId })
        : mockCall(() => mock.getProduction(transactionId)),
    void: (transactionId: number, reason: string): Promise<unknown> =>
      isNative
        ? invoke("void_production", { transactionId, reason })
        : mockCall(() => mock2.voidTransaction(transactionId, reason)),
  },
  packages: {
    list: (includeInactive = false): Promise<Package[]> =>
      isNative
        ? invoke<Package[]>("list_packages", { includeInactive })
        : mockCall(() => mock.listPackages(includeInactive)),
    save: (a: { id?: number | null; name: string; priceRupiah: number;
                components: PackageComponentInput[] }): Promise<number> =>
      isNative
        ? invoke<number>("save_package", { id: a.id ?? null, name: a.name,
            priceRupiah: a.priceRupiah, components: a.components })
        : mockCall(() => mock.savePackage(a.id ?? null, a.name, a.priceRupiah, a.components)),
    setActive: (id: number, active: boolean): Promise<unknown> =>
      isNative
        ? invoke("set_package_active", { id, active })
        : mockCall(() => mock.setPackageActive(id, active)),
  },
  customers: {
    list: (): Promise<Customer[]> =>
      isNative ? invoke<Customer[]>("list_customers") : mockCall(() => mock.listCustomers()),
    save: (a: { id?: number | null; name: string; whatsapp?: string | null;
                bonLimitRupiah?: number }): Promise<number> =>
      isNative
        ? invoke<number>("save_customer", { id: a.id ?? null, name: a.name,
            whatsapp: a.whatsapp ?? null, bonLimitRupiah: a.bonLimitRupiah ?? 0 })
        : mockCall(() => mock.saveCustomer(a.id ?? null, a.name,
            a.whatsapp ?? null, a.bonLimitRupiah ?? 0)),
  },
  suppliers: {
    list: (): Promise<Supplier[]> =>
      isNative ? invoke<Supplier[]>("list_suppliers") : mockCall(() => mock.listSuppliers()),
    save: (a: { id?: number | null; name: string; whatsapp?: string | null }): Promise<number> =>
      isNative
        ? invoke<number>("save_supplier", { id: a.id ?? null, name: a.name,
            whatsapp: a.whatsapp ?? null })
        : mockCall(() => mock.saveSupplier(a.id ?? null, a.name, a.whatsapp ?? null)),
  },
  kasir: {
    checkout: (input: SaleInput): Promise<SaleResult> =>
      isNative
        ? invoke<SaleResult>("checkout", { input })
        : mockCall(() => mock2.checkout(input)),
    hold: (a: { name: string; payloadJson: string; totalRupiah: number;
                idempotencyKey?: string | null }): Promise<number> =>
      isNative
        ? invoke<number>("hold_order", { name: a.name, payloadJson: a.payloadJson,
            totalRupiah: a.totalRupiah, idempotencyKey: a.idempotencyKey ?? null })
        : mockCall(() => mock2.holdOrder(a.name, a.payloadJson, a.totalRupiah,
            a.idempotencyKey ?? null)),
    updateHeld: (id: number, a: { name: string; payloadJson: string;
                                  totalRupiah: number }): Promise<unknown> =>
      isNative
        ? invoke("update_held_order", { id, ...a })
        : mockCall(() => mock2.updateHeldOrder(id, a.name, a.payloadJson, a.totalRupiah)),
    listHeld: (): Promise<HeldOrder[]> =>
      isNative ? invoke<HeldOrder[]>("list_held_orders") : mockCall(() => mock2.listHeldOrders()),
    getHeld: (id: number): Promise<HeldOrder> =>
      isNative ? invoke<HeldOrder>("get_held_order", { id }) : mockCall(() => mock2.getHeldOrder(id)),
    deleteHeld: (id: number): Promise<unknown> =>
      isNative ? invoke("delete_held_order", { id }) : mockCall(() => mock2.deleteHeldOrder(id)),
    saveDraft: (payloadJson: string): Promise<unknown> =>
      isNative ? invoke("save_cart_draft", { payloadJson }) : mockCall(() => mock2.saveCartDraft(payloadJson)),
    getDraft: (): Promise<string | null> =>
      isNative ? invoke<string | null>("get_cart_draft") : mockCall(() => mock2.getCartDraft()),
    clearDraft: (): Promise<unknown> =>
      isNative ? invoke("clear_cart_draft") : mockCall(() => mock2.clearCartDraft()),
    createDp: (input: CreateDpInput): Promise<DpOrder> =>
      isNative
        ? invoke<DpOrder>("create_dp", { input })
        : mockCall(() => mock2.createDp(input)),
    getDp: (id: number): Promise<DpOrder> =>
      isNative ? invoke<DpOrder>("get_dp", { id }) : mockCall(() => mock2.getDp(id)),
    listDps: (includeSettled = false): Promise<DpOrder[]> =>
      isNative
        ? invoke<DpOrder[]>("list_dps", { includeSettled })
        : mockCall(() => mock2.listDps(includeSettled)),
    payDp: (dpId: number, amountRupiah: number, method: string,
            idempotencyKey?: string | null): Promise<DpOrder> =>
      isNative
        ? invoke<DpOrder>("pay_dp", { dpId, amountRupiah, method,
            idempotencyKey: idempotencyKey ?? null })
        : mockCall(() => mock2.payDp(dpId, amountRupiah, method, idempotencyKey ?? null)),
    settleDp: (dpId: number, input: SaleInput): Promise<SaleResult> =>
      isNative
        ? invoke<SaleResult>("settle_dp", { dpId, input })
        : mockCall(() => mock2.settleDp(dpId, input)),
    retur: (a: { saleTransactionId: number; lines: ReturLineInput[];
                 reason: string; refundMethod: string;
                 idempotencyKey?: string | null }): Promise<ReturResult> =>
      isNative
        ? invoke<ReturResult>("retur_sale", { saleTransactionId: a.saleTransactionId,
            lines: a.lines, reason: a.reason, refundMethod: a.refundMethod,
            idempotencyKey: a.idempotencyKey ?? null })
        : mockCall(() => mock2.returSale(a.saleTransactionId, a.lines, a.reason,
            a.refundMethod, a.idempotencyKey ?? null)),
  },
  kas: {
    record: (a: { kind: "biaya" | "pendapatan" | "prive" | "modal";
                  amountRupiah: number; categoryName?: string | null;
                  note?: string | null; idempotencyKey?: string | null })
      : Promise<number> =>
      isNative
        ? invoke<number>("record_cash", { kind: a.kind, amountRupiah: a.amountRupiah,
            categoryName: a.categoryName ?? null, note: a.note ?? null,
            idempotencyKey: a.idempotencyKey ?? null })
        : mockCall(() => mock2.recordCash(a.kind, a.amountRupiah,
            a.categoryName ?? null, a.note ?? null, a.idempotencyKey ?? null)),
    categories: (): Promise<CashCategory[]> =>
      isNative ? invoke<CashCategory[]>("list_categories") : mockCall(() => mock2.listCategories()),
    addCategory: (name: string): Promise<number> =>
      isNative ? invoke<number>("add_category", { name }) : mockCall(() => mock2.addCategory(name)),
    ledger: (limit = 100): Promise<CashEntry[]> =>
      isNative
        ? invoke<CashEntry[]>("cash_ledger_list", { limit })
        : mockCall(() => mock2.cashLedgerList(limit)),
    closeCash: (a: { closingDate: string; physicalRupiah: number; note: string;
                     idempotencyKey?: string | null }): Promise<CashClosing> =>
      isNative
        ? invoke<CashClosing>("close_cash", { closingDate: a.closingDate,
            physicalRupiah: a.physicalRupiah, note: a.note,
            idempotencyKey: a.idempotencyKey ?? null })
        : mockCall(() => mock2.closeCash(a.closingDate, a.physicalRupiah,
            a.note, a.idempotencyKey ?? null)),
    listClosings: (): Promise<CashClosing[]> =>
      isNative ? invoke<CashClosing[]>("list_cash_closings") : mockCall(() => mock2.listCashClosings()),
    receivables: (includePaid = false): Promise<Receivable[]> =>
      isNative
        ? invoke<Receivable[]>("list_receivables", { includePaid })
        : mockCall(() => mock2.listReceivables(includePaid)),
    payReceivable: (receivableId: number, amountRupiah: number, method: string,
                    idempotencyKey?: string | null): Promise<PaymentResult> =>
      isNative
        ? invoke<PaymentResult>("pay_receivable", { receivableId, amountRupiah,
            method, idempotencyKey: idempotencyKey ?? null })
        : mockCall(() => mock2.payAllocations(true, null, receivableId,
            amountRupiah, method, idempotencyKey ?? null)),
    payCustomerBon: (customerId: number, amountRupiah: number, method: string,
                     idempotencyKey?: string | null): Promise<PaymentResult> =>
      isNative
        ? invoke<PaymentResult>("pay_customer_bon", { customerId, amountRupiah,
            method, idempotencyKey: idempotencyKey ?? null })
        : mockCall(() => mock2.payAllocations(true, customerId, null,
            amountRupiah, method, idempotencyKey ?? null)),
    payables: (includePaid = false): Promise<Payable[]> =>
      isNative
        ? invoke<Payable[]>("list_payables", { includePaid })
        : mockCall(() => mock2.listPayables(includePaid)),
    payPayable: (payableId: number, amountRupiah: number, method: string,
                 idempotencyKey?: string | null): Promise<PaymentResult> =>
      isNative
        ? invoke<PaymentResult>("pay_payable", { payableId, amountRupiah,
            method, idempotencyKey: idempotencyKey ?? null })
        : mockCall(() => mock2.payAllocations(false, null, payableId,
            amountRupiah, method, idempotencyKey ?? null)),
    paySupplier: (supplierId: number, amountRupiah: number, method: string,
                  idempotencyKey?: string | null): Promise<PaymentResult> =>
      isNative
        ? invoke<PaymentResult>("pay_supplier_hutang", { supplierId, amountRupiah,
            method, idempotencyKey: idempotencyKey ?? null })
        : mockCall(() => mock2.payAllocations(false, supplierId, null,
            amountRupiah, method, idempotencyKey ?? null)),
  },

  receipt: {
    matchByName: (query: string, supplierName?: string | null)
      : Promise<AliasMatch | null> =>
      isNative
        ? invoke<AliasMatch | null>("match_item_by_name",
            { query, supplierName: supplierName ?? null })
        : mockCall(() => mock3.matchItemByName(query, supplierName ?? null)),
    suggestMatches: (query: string, supplierName?: string | null, limit = 5)
      : Promise<AliasMatch[]> =>
      isNative
        ? invoke<AliasMatch[]>("suggest_item_matches",
            { query, supplierName: supplierName ?? null, limit })
        : mockCall(() => mock3.suggestItemMatches(query, supplierName ?? null, limit)),
    linkAlias: (itemId: number, alias: string, supplierName?: string | null)
      : Promise<ItemAlias> =>
      isNative
        ? invoke<ItemAlias>("link_item_alias",
            { itemId, alias, supplierName: supplierName ?? null })
        : mockCall(() => mock3.linkItemAlias(itemId, alias, supplierName ?? null)),
    listAliases: (itemId?: number | null): Promise<ItemAlias[]> =>
      isNative
        ? invoke<ItemAlias[]>("list_item_aliases", { itemId: itemId ?? null })
        : mockCall(() => mock3.listItemAliases(itemId ?? null)),
    deleteAlias: (aliasId: number): Promise<unknown> =>
      isNative
        ? invoke("delete_item_alias", { aliasId })
        : mockCall(() => mock3.deleteItemAlias(aliasId)),
    linkBarcode: (itemId: number, barcode: string): Promise<Item> =>
      isNative
        ? invoke<Item>("link_barcode", { itemId, barcode })
        : mockCall(() => mock3.linkBarcode(itemId, barcode)),
    unlinkBarcode: (itemId: number): Promise<unknown> =>
      isNative
        ? invoke("unlink_barcode", { itemId })
        : mockCall(() => mock3.unlinkBarcode(itemId)),
    savePhoto: (a: { photoBase64: string; transactionId?: number | null;
                      supplierName?: string | null; receiptDate?: string | null;
                      totalRupiah?: number | null }): Promise<ReceiptPhoto> =>
      isNative
        ? invoke<ReceiptPhoto>("save_receipt_photo", {
            photoBase64: a.photoBase64,
            transactionId: a.transactionId ?? null,
            supplierName: a.supplierName ?? null,
            receiptDate: a.receiptDate ?? null,
            totalRupiah: a.totalRupiah ?? null })
        : mockCall(() => mock3.saveReceiptPhoto(a.photoBase64,
            a.transactionId ?? null, a.supplierName ?? null,
            a.receiptDate ?? null, a.totalRupiah ?? null)),
    getPhoto: (photoId: number): Promise<ReceiptPhoto> =>
      isNative
        ? invoke<ReceiptPhoto>("get_receipt_photo", { photoId })
        : mockCall(() => mock3.getReceiptPhoto(photoId)),
    transactionPhoto: (transactionId: number): Promise<ReceiptPhoto | null> =>
      isNative
        ? invoke<ReceiptPhoto | null>("get_transaction_photo", { transactionId })
        : mockCall(() => mock3.getTransactionPhoto(transactionId)),
    listPhotos: (limit = 100): Promise<ReceiptPhoto[]> =>
      isNative
        ? invoke<ReceiptPhoto[]>("list_receipt_photos", { limit })
        : mockCall(() => mock3.listReceiptPhotos(limit)),
    deletePhoto: (photoId: number): Promise<CleanupResult> =>
      isNative
        ? invoke<CleanupResult>("delete_receipt_photo", { photoId })
        : mockCall(() => mock3.deleteReceiptPhoto(photoId)),
    photoStats: (): Promise<PhotoStorageStats> =>
      isNative
        ? invoke<PhotoStorageStats>("photo_storage_stats")
        : mockCall(() => mock3.photoStorageStats()),
    cleanupOldPhotos: (olderThanDays: number): Promise<CleanupResult> =>
      isNative
        ? invoke<CleanupResult>("cleanup_old_photos", { olderThanDays })
        : mockCall(() => mock3.cleanupOldPhotos(olderThanDays)),
    checkDuplicate: (input: DuplicateCheckInput): Promise<DuplicateCheck> =>
      isNative
        ? invoke<DuplicateCheck>("check_receipt_duplicate", { input: {
            photo_base64: input.photo_base64 ?? null,
            supplier_name: input.supplier_name ?? null,
            receipt_date: input.receipt_date ?? null,
            total_rupiah: input.total_rupiah, lines: input.lines,
            operational_total_rupiah: input.operational_total_rupiah ?? 0 } })
        : mockCall(() => mock3.checkReceiptDuplicate(input)),
    savePurchase: (input: ReceiptPurchaseInput)
      : Promise<ReceiptPurchaseResult> =>
      isNative
        ? invoke<ReceiptPurchaseResult>("save_receipt_purchase", { input: {
            lines: input.lines, operational_lines: input.operational_lines,
            pay_later: input.pay_later ?? false,
            supplier_name: input.supplier_name ?? null,
            receipt_date: input.receipt_date ?? null,
            note: input.note ?? null,
            photo_base64: input.photo_base64 ?? null,
            force_duplicate: input.force_duplicate ?? false,
            duplicate_reason: input.duplicate_reason ?? null,
            idempotency_key: input.idempotency_key ?? null } })
        : mockCall(() => mock3.saveReceiptPurchase(input)),
  },
  templates: {
    list: (): Promise<BusinessTemplate[]> =>
      isNative
        ? invoke<BusinessTemplate[]>("list_templates")
        : mockCall(() => mock3.listTemplates()),
    apply: (templateId: string): Promise<ApplyTemplateResult> =>
      isNative
        ? invoke<ApplyTemplateResult>("apply_template", { templateId })
        : mockCall(() => mock3.applyTemplate(templateId)),
  },
  importCsv: {
    preview: (csv: string): Promise<CsvImportPreview> =>
      isNative
        ? invoke<CsvImportPreview>("preview_import_csv", { csv })
        : mockCall(() => mock3.previewImportCsv(csv)),
    import: (csv: string): Promise<CsvImportResult> =>
      isNative
        ? invoke<CsvImportResult>("import_csv", { csv })
        : mockCall(() => mock3.importCsv(csv)),
    example: (): Promise<TextFile> =>
      isNative
        ? invoke<TextFile>("csv_import_example")
        : mockCall(() => mock3.csvImportExample()),
  },
  pricing: {
    suggestions: (): Promise<PriceSuggestion[]> =>
      isNative
        ? invoke<PriceSuggestion[]>("price_suggestions")
        : mockCall(() => mock3.priceSuggestions()),
    targetMarginBp: (): Promise<number> =>
      isNative
        ? invoke<number>("get_target_margin_bp")
        : mockCall(() => mock3.targetMarginBp()),
    setTargetMarginBp: (bp: number): Promise<unknown> =>
      isNative
        ? invoke("set_target_margin_bp", { bp })
        : mockCall(() => mock3.setTargetMarginBp(bp)),
    snooze: (itemId: number, days?: number | null): Promise<unknown> =>
      isNative
        ? invoke("snooze_margin", { itemId, days: days ?? null })
        : mockCall(() => mock3.snoozeMargin(itemId, days ?? null)),
    dismiss: (itemId: number): Promise<unknown> =>
      isNative
        ? invoke("dismiss_margin", { itemId })
        : mockCall(() => mock3.dismissMargin(itemId)),
    clearSnooze: (itemId: number): Promise<unknown> =>
      isNative
        ? invoke("clear_margin_snooze", { itemId })
        : mockCall(() => mock3.clearMarginSnooze(itemId)),
  },
  shopping: {
    suggestions: (plan?: ProductionPlanInput[] | null)
      : Promise<ShoppingSuggestions> =>
      isNative
        ? invoke<ShoppingSuggestions>("shopping_suggestions",
            { plan: plan ?? null })
        : mockCall(() => mock3.shoppingSuggestions(plan ?? null)),
    setPlan: (lines: ProductionPlanInput[]): Promise<ProductionPlanLine[]> =>
      isNative
        ? invoke<ProductionPlanLine[]>("set_production_plan", { lines })
        : mockCall(() => mock3.setProductionPlan(lines)),
    getPlan: (): Promise<ProductionPlanLine[]> =>
      isNative
        ? invoke<ProductionPlanLine[]>("get_production_plan")
        : mockCall(() => mock3.getProductionPlan()),
    setChecked: (itemId: number, checked: boolean): Promise<unknown> =>
      isNative
        ? invoke("set_shopping_checked", { itemId, checked })
        : mockCall(() => mock3.setShoppingChecked(itemId, checked)),
    clearChecked: (): Promise<unknown> =>
      isNative
        ? invoke("clear_shopping_checks")
        : mockCall(() => mock3.clearShoppingChecks()),
    listText: (plan?: ProductionPlanInput[] | null): Promise<TextFile> =>
      isNative
        ? invoke<TextFile>("shopping_list_text", { plan: plan ?? null })
        : mockCall(() => mock3.shoppingListText(plan ?? null)),
  },
  notifications: {
    generate: (): Promise<NotificationList> =>
      isNative
        ? invoke<NotificationList>("generate_notifications")
        : mockCall(() => mock3.generateNotifications()),
    list: (limit = 100): Promise<NotificationList> =>
      isNative
        ? invoke<NotificationList>("list_notifications", { limit })
        : mockCall(() => mock3.listNotifications(limit)),
    unreadCount: (): Promise<number> =>
      isNative
        ? invoke<number>("notification_unread_count")
        : mockCall(() => mock3.notificationUnreadCount()),
    markRead: (id: number): Promise<number> =>
      isNative
        ? invoke<number>("mark_notification_read", { id })
        : mockCall(() => mock3.markNotificationRead(id)),
    markAllRead: (): Promise<number> =>
      isNative
        ? invoke<number>("mark_all_notifications_read")
        : mockCall(() => mock3.markAllNotificationsRead()),
  },
  diagnostics: {
    storageStats: (): Promise<StorageStats> =>
      isNative
        ? invoke<StorageStats>("storage_stats")
        : mockCall(() => mock3.storageStats()),
    info: (): Promise<DiagnosticsInfo> =>
      isNative
        ? invoke<DiagnosticsInfo>("diagnostics_info")
        : mockCall(() => mock3.diagnosticsInfo()),
    logs: (limit = 100): Promise<DiagnosticLog[]> =>
      isNative
        ? invoke<DiagnosticLog[]>("list_diagnostic_logs", { limit })
        : mockCall(() => mock3.listDiagnosticLogs(limit)),
    exportLog: (): Promise<TextFile> =>
      isNative
        ? invoke<TextFile>("export_diagnostic_log")
        : mockCall(() => mock3.exportDiagnosticLog()),
    log: (source: string, message: string): Promise<DiagnosticLog> =>
      isNative
        ? invoke<DiagnosticLog>("log_diagnostic", { source, message })
        : mockCall(() => mock3.logDiagnostic(source, message)),
    clearLogs: (): Promise<unknown> =>
      isNative
        ? invoke("clear_diagnostic_logs")
        : mockCall(() => mock3.clearDiagnosticLogs()),
  },
  bon: {
    limitMode: (): Promise<string> =>
      isNative
        ? invoke<string>("get_bon_limit_mode")
        : mockCall(() => mock3.bonLimitMode()),
    setLimitMode: (mode: "blokir" | "peringatan"): Promise<unknown> =>
      isNative
        ? invoke("set_bon_limit_mode", { mode })
        : mockCall(() => mock3.setBonLimitMode(mode)),
    reminder: (customerId: number): Promise<BonReminder> =>
      isNative
        ? invoke<BonReminder>("bon_reminder", { customerId })
        : mockCall(() => mock3.bonReminder(customerId)),
  },
  settings: {
    get: (key: string): Promise<string | null> =>
      isNative ? invoke<string | null>("get_setting", { key }) : mockCall(() => mock.getSetting(key)),
    set: (key: string, value: string): Promise<unknown> =>
      isNative ? invoke("set_setting", { key, value }) : mockCall(() => mock.setSetting(key, value)),
    resetAllData: (): Promise<unknown> =>
      isNative ? invoke("reset_all_data") : mockCall(() => mock.resetAllData()),
  },
};
function resolveItemMock(id: number): Item {
  const item = mock.listItems(true).find((i) => i.id === id);
  if (!item) throw new Error("item tidak ditemukan");
  return item;
}

/** Human labels for backend kind/status vocab (tolerant of synonyms so a
 *  backend wording change never leaks raw codes into the UI). */
export function kindLabel(kind: string): string {
  const k = kind.toLowerCase();
  if (["belanja", "purchase", "pembelian"].includes(k)) return "Belanja";
  if (["penjualan", "sale", "sales", "kasir"].includes(k)) return "Penjualan";
  if (["produksi", "production"].includes(k)) return "Produksi";
  if (["biaya", "expense"].includes(k)) return "Biaya";
  if (["pendapatan", "income"].includes(k)) return "Pendapatan";
  if (k === "prive") return "Ambil Uang Pemilik";
  if (k === "modal") return "Tambah Modal";
  if (k === "retur") return "Retur";
  if (k === "dp") return "DP Pesanan";
  if (k === "pelunasan") return "Pelunasan";
  if (k === "penyesuaian") return "Penyesuaian Stok";
  if (k === "void") return "Pembatalan";
  return kind;
}
export const isPurchase = (kind: string) =>
  ["belanja", "purchase", "pembelian"].includes(kind.toLowerCase());
export const isVoidTx = (t: { status: string; void_reason?: string | null }) =>
  t.void_reason != null || /void|batal/.test(t.status.toLowerCase());
export const isDebtTx = (t: { status: string }) =>
  /hutang|bon|belum/.test(t.status.toLowerCase());
export function statusLabel(status: string): string | null {
  const s = status.toLowerCase();
  if (/void|batal/.test(s)) return "Dibatalkan";
  if (/hutang|bon|belum/.test(s)) return "Bayar nanti";
  return null; // lunas/paid needs no badge
}

/** Item kind normalization (bahan | kemasan | menu). */
export type ItemKind = "bahan" | "kemasan" | "menu";
export function itemKind(kind: string): ItemKind {
  const k = kind.toLowerCase();
  if (k.includes("kemas") || k.includes("pack")) return "kemasan";
  if (k.includes("menu") || k.includes("siap") || k.includes("jadi")
      || k.includes("produk")) return "menu";
  return "bahan";
}
export const KIND_LABEL: Record<ItemKind, string> = {
  bahan: "Bahan", kemasan: "Kemasan", menu: "Menu Siap Jual",
};
export const isLowStock = (i: Item) => isLow(i);

/** Gas/listrik are operational costs, never stock items (DESIGN.md §3). */
export const isOperationalName = (name: string) =>
  /\b(gas|elpiji|lpg|listrik|token listrik|pln)\b/i.test(name.trim());

export const errMsg = (e: unknown) =>
  e instanceof Error ? e.message : typeof e === "string" ? e : "Terjadi kesalahan, coba lagi";
