import { invoke } from "@tauri-apps/api/core";

/** Data adapter per domain (dependency inversion): this is the ONLY file
 *  that calls Tauri invoke(). Screens depend on `api.*`, never on Tauri.
 *
 *  Native: thin commands over the Rust core + SQLite (DTO field names are
 *  the backend contract, snake_case; invoke args are camelCase per Tauri).
 *  Browser preview: a localStorage mock implementing the same behaviour
 *  (profile, item CRUD, multi-line purchase + moving average, opname,
 *  void, dashboard) so flows can be verified by screenshot. The mock
 *  starts EMPTY -> onboarding; it never seeds hidden sample data, and the
 *  UI labels it "pratinjau browser" wherever it runs. */

export interface Profile {
  owner_name: string; store_name: string; business_type: string;
  opening_cash_rupiah: number; exists: boolean;
}
export interface TrendDay { date: string; total_rupiah: number }
export interface TxSummary {
  id: number; kind: string; total_rupiah: number; status: string;
  note: string; created_at: string;
}
export interface Dashboard {
  saldo_rupiah: number; laba_bersih_rupiah: number; piutang_rupiah: number;
  hutang_rupiah: number; item_count: number; penjualan_hari_ini_rupiah: number;
  low_stock_count: number; trend7: TrendDay[]; recent: TxSummary[];
}
export interface ItemUnit { unit_name: string; factor_milli: number }
export interface Item {
  id: number; name: string; kind: string; unit: string;
  sell_price_rupiah: number; avg_cost_rupiah: number; stock_milli: number;
  min_stock_milli: number; active: boolean; last_buy_price_rupiah: number;
  usage_count: number; units: ItemUnit[];
}
export interface PurchaseLine { item_id: number; qty_milli: number; total_cost_rupiah: number }
export interface TxLine {
  item_id: number; item_name: string; unit: string;
  qty_milli: number; unit_price_rupiah: number;
}
export interface TxPayment { method: string; amount_rupiah: number }
export interface TxDetail {
  id: number; kind: string; total_rupiah: number; status: string;
  note: string; void_reason: string | null; created_at: string;
  lines: TxLine[]; payments: TxPayment[];
}
export interface StockMove {
  id: number; delta_milli: number; avg_cost_rupiah: number; reason: string;
  transaction_id: number | null; created_at: string; balance_milli: number;
}

export const isNative = "__TAURI_INTERNALS__" in window;

/* ------------------------------------------------------------------ */
/* Browser-preview mock (localStorage). Mirrors core rules: money is   */
/* integer rupiah, qty integer milli-units, stock/saldo derive from    */
/* transactions, void reverses, idempotency key dedupes purchases.    */
/* ------------------------------------------------------------------ */

interface MockTx extends TxDetail { supplier: string; paid: boolean }
interface MockState {
  profile: Profile | null;
  items: Item[];
  txs: MockTx[];
  moves: (StockMove & { item_id: number })[];
  settings: Record<string, string>;
  seq: { item: number; tx: number; move: number };
  idem: Record<string, number>;
}
const MOCK_KEY = "usahaku-mock-v1";
const emptyMock = (): MockState => ({
  profile: null, items: [], txs: [], moves: [], settings: {},
  seq: { item: 1, tx: 1, move: 1 }, idem: {},
});
function loadMock(): MockState {
  try {
    const raw = localStorage.getItem(MOCK_KEY);
    if (raw) return { ...emptyMock(), ...(JSON.parse(raw) as MockState) };
  } catch { /* corrupted preview data -> start empty, never crash */ }
  return emptyMock();
}
function saveMock(s: MockState) { localStorage.setItem(MOCK_KEY, JSON.stringify(s)); }
const nowIso = () => new Date().toISOString();
// Low = at/under the per-item threshold the user set. No threshold, no
// nagging (a fresh menu item at 0 stock is not "menipis").
const isLow = (i: Item) =>
  i.active && i.min_stock_milli > 0 && i.stock_milli <= i.min_stock_milli;
const summary = (t: MockTx): TxSummary => ({
  id: t.id, kind: t.kind, total_rupiah: t.total_rupiah, status: t.status,
  note: [t.supplier, t.note].filter(Boolean).join(" · "), created_at: t.created_at,
});

const mock = {
  getProfile(): Profile {
    const s = loadMock();
    return s.profile ?? { owner_name: "", store_name: "", business_type: "", opening_cash_rupiah: 0, exists: false };
  },
  setProfile(owner: string, store: string, businessType: string, openingCash: number): Profile {
    const s = loadMock();
    s.profile = {
      owner_name: owner, store_name: store, business_type: businessType,
      opening_cash_rupiah: openingCash, exists: true,
    };
    saveMock(s);
    return s.profile;
  },
  listItems(includeInactive: boolean): Item[] {
    return loadMock().items.filter((i) => includeInactive || i.active);
  },
  createItemFull(a: {
    name: string; kind: string; unit: string; sellPriceRupiah: number;
    minStockMilli: number; openingStockMilli: number; openingCostRupiah: number;
  }): Item {
    const s = loadMock();
    const avg = a.openingStockMilli > 0
      ? Math.round((a.openingCostRupiah * 1000) / a.openingStockMilli) : 0;
    const item: Item = {
      id: s.seq.item++, name: a.name, kind: a.kind, unit: a.unit,
      sell_price_rupiah: a.sellPriceRupiah, avg_cost_rupiah: avg,
      stock_milli: a.openingStockMilli, min_stock_milli: a.minStockMilli,
      active: true, last_buy_price_rupiah: avg, usage_count: 0, units: [],
    };
    s.items.push(item);
    if (a.openingStockMilli !== 0) {
      s.moves.push({
        id: s.seq.move++, item_id: item.id, delta_milli: a.openingStockMilli,
        avg_cost_rupiah: avg, reason: "Stok awal", transaction_id: null,
        created_at: nowIso(), balance_milli: item.stock_milli,
      });
    }
    saveMock(s);
    return item;
  },
  updateItem(id: number, a: { name: string; kind: string; unit: string; sellPriceRupiah: number; minStockMilli: number }): Item {
    const s = loadMock();
    const item = s.items.find((i) => i.id === id);
    if (!item) throw new Error("Item tidak ditemukan");
    Object.assign(item, {
      name: a.name, kind: a.kind, unit: a.unit,
      sell_price_rupiah: a.sellPriceRupiah, min_stock_milli: a.minStockMilli,
    });
    saveMock(s);
    return item;
  },
  setItemActive(id: number, active: boolean): Item {
    const s = loadMock();
    const item = s.items.find((i) => i.id === id);
    if (!item) throw new Error("Item tidak ditemukan");
    item.active = active;
    saveMock(s);
    return item;
  },
  addItemUnit(itemId: number, unitName: string, factorMilli: number): Item {
    const s = loadMock();
    const item = s.items.find((i) => i.id === itemId);
    if (!item) throw new Error("Item tidak ditemukan");
    item.units = [...item.units.filter((u) => u.unit_name !== unitName),
      { unit_name: unitName, factor_milli: factorMilli }];
    saveMock(s);
    return item;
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
    if (a.lines.length === 0) throw new Error("Belanja kosong");
    const tx: MockTx = {
      id: s.seq.tx++, kind: "belanja",
      total_rupiah: a.lines.reduce((sum, l) => sum + l.total_cost_rupiah, 0),
      status: a.payLater ? "hutang" : "lunas", note: a.note, void_reason: null,
      created_at: nowIso(), lines: [], payments: [],
      supplier: a.supplierName, paid: !a.payLater,
    };
    for (const l of a.lines) {
      const item = s.items.find((i) => i.id === l.item_id);
      if (!item) throw new Error("Item tidak ditemukan");
      if (l.qty_milli <= 0) throw new Error(`Jumlah ${item.name} harus lebih dari 0`);
      // Moving average per base unit; value kept in milli-rupiah to avoid drift.
      const newStock = item.stock_milli + l.qty_milli;
      item.avg_cost_rupiah = item.stock_milli > 0
        ? Math.round((item.stock_milli * item.avg_cost_rupiah + l.total_cost_rupiah * 1000) / newStock)
        : Math.round((l.total_cost_rupiah * 1000) / l.qty_milli);
      item.stock_milli = newStock;
      item.last_buy_price_rupiah = Math.round((l.total_cost_rupiah * 1000) / l.qty_milli);
      item.usage_count += 1;
      tx.lines.push({
        item_id: item.id, item_name: item.name, unit: item.unit, qty_milli: l.qty_milli,
        unit_price_rupiah: item.last_buy_price_rupiah,
      });
      s.moves.push({
        id: s.seq.move++, item_id: item.id, delta_milli: l.qty_milli,
        avg_cost_rupiah: item.avg_cost_rupiah, reason: "Belanja",
        transaction_id: tx.id, created_at: tx.created_at, balance_milli: item.stock_milli,
      });
    }
    if (!a.payLater) tx.payments = [{ method: "tunai", amount_rupiah: tx.total_rupiah }];
    s.txs.push(tx);
    s.idem[a.idempotencyKey] = tx.id;
    saveMock(s);
    return summary(tx);
  },
  listTransactions(kind: string): TxSummary[] {
    return loadMock().txs.filter((t) => t.kind === kind)
      .sort((x, y) => y.id - x.id).map(summary);
  },
  getTransaction(id: number): TxDetail {
    const t = loadMock().txs.find((x) => x.id === id);
    if (!t) throw new Error("Transaksi tidak ditemukan");
    const { supplier: _s, paid: _p, ...detail } = t;
    return { ...detail, note: [t.supplier, t.note].filter(Boolean).join(" · ") };
  },
  voidTransaction(transactionId: number, reason: string): TxDetail {
    const s = loadMock();
    const tx = s.txs.find((t) => t.id === transactionId);
    if (!tx) throw new Error("Transaksi tidak ditemukan");
    if (tx.void_reason !== null || tx.status === "void") {
      throw new Error("Transaksi ini sudah dibatalkan");
    }
    for (const l of tx.lines) {
      const item = s.items.find((i) => i.id === l.item_id);
      if (!item) continue;
      const prevStock = item.stock_milli - l.qty_milli;
      if (prevStock > 0) {
        const prevValue = item.stock_milli * item.avg_cost_rupiah
          - l.unit_price_rupiah * l.qty_milli;
        item.avg_cost_rupiah = Math.max(0, Math.round(prevValue / prevStock));
      }
      item.stock_milli = prevStock;
      s.moves.push({
        id: s.seq.move++, item_id: item.id, delta_milli: -l.qty_milli,
        avg_cost_rupiah: item.avg_cost_rupiah, reason: `Pembatalan belanja: ${reason}`,
        transaction_id: tx.id, created_at: nowIso(), balance_milli: item.stock_milli,
      });
    }
    tx.status = "void";
    tx.void_reason = reason;
    saveMock(s);
    return mock.getTransaction(tx.id);
  },
  opname(itemId: number, physicalMilli: number, reason: string): StockMove {
    const s = loadMock();
    const item = s.items.find((i) => i.id === itemId);
    if (!item) throw new Error("Item tidak ditemukan");
    const delta = physicalMilli - item.stock_milli;
    item.stock_milli = physicalMilli;
    const move: StockMove & { item_id: number } = {
      id: s.seq.move++, item_id: item.id, delta_milli: delta,
      avg_cost_rupiah: item.avg_cost_rupiah, reason: `Opname: ${reason}`,
      transaction_id: null, created_at: nowIso(), balance_milli: item.stock_milli,
    };
    s.moves.push(move);
    saveMock(s);
    return move;
  },
  itemHistory(itemId: number): StockMove[] {
    return loadMock().moves.filter((m) => m.item_id === itemId)
      .sort((x, y) => y.id - x.id);
  },
  shoppingList(): Item[] {
    return loadMock().items.filter(isLow)
      .sort((a, b) => a.stock_milli - a.min_stock_milli - (b.stock_milli - b.min_stock_milli));
  },
  dashboard(): Dashboard {
    const s = loadMock();
    const live = s.txs.filter((t) => t.void_reason === null && t.status !== "void");
    const paidOut = live.filter((t) => t.kind === "belanja" && t.paid)
      .reduce((sum, t) => sum + t.total_rupiah, 0);
    const hutang = live.filter((t) => t.kind === "belanja" && !t.paid)
      .reduce((sum, t) => sum + t.total_rupiah, 0);
    const trend7: TrendDay[] = Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return { date: key, total_rupiah: 0 }; // no sales until Kasir (next sprint)
    });
    return {
      saldo_rupiah: (s.profile?.opening_cash_rupiah ?? 0) - paidOut,
      laba_bersih_rupiah: 0, piutang_rupiah: 0, hutang_rupiah: hutang,
      item_count: s.items.filter((i) => i.active).length,
      penjualan_hari_ini_rupiah: 0,
      low_stock_count: s.items.filter(isLow).length,
      trend7,
      recent: [...s.txs].sort((x, y) => y.id - x.id).slice(0, 10).map(summary),
    };
  },
  resetAllData() { saveMock(emptyMock()); },
  getSetting(key: string): string | null { return loadMock().settings[key] ?? null; },
  setSetting(key: string, value: string) {
    const s = loadMock();
    s.settings[key] = value;
    saveMock(s);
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

export const api = {
  profile: {
    get: (): Promise<Profile> =>
      isNative ? invoke<Profile>("get_profile") : Promise.resolve(mock.getProfile()),
    set: (owner: string, store: string, businessType: string, openingCash: number): Promise<Profile> =>
      isNative
        ? invoke<Profile | null>("set_profile", { owner, store, businessType, openingCash })
            .then((p) => p ?? api.profile.get())
        : Promise.resolve(mock.setProfile(owner, store, businessType, openingCash)),
  },
  dashboard: {
    get: (): Promise<Dashboard> =>
      isNative ? invoke<Dashboard>("get_dashboard") : Promise.resolve(mock.dashboard()),
  },
  items: {
    list: (includeInactive = false): Promise<Item[]> =>
      isNative
        ? invoke<Item[]>("list_items", { includeInactive })
        : Promise.resolve(mock.listItems(includeInactive)),
    createFull: (a: {
      name: string; kind: string; unit: string; sellPriceRupiah: number;
      minStockMilli: number; openingStockMilli: number; openingCostRupiah: number;
    }): Promise<Item> =>
      isNative
        ? invoke<Item | number | null>("create_item_full", a).then((r) => resolveItem(r, a.name))
        : Promise.resolve(mock.createItemFull(a)),
    update: (id: number, a: {
      name: string; kind: string; unit: string; sellPriceRupiah: number; minStockMilli: number;
    }): Promise<Item> =>
      isNative
        ? invoke<Item | number | null>("update_item", { id, ...a }).then((r) => resolveItem(r ?? id))
        : Promise.resolve(mock.updateItem(id, a)),
    setActive: (id: number, active: boolean): Promise<Item> =>
      isNative
        ? invoke<Item | number | null>("set_item_active", { id, active }).then((r) => resolveItem(r ?? id))
        : Promise.resolve(mock.setItemActive(id, active)),
    addUnit: (itemId: number, unitName: string, factorMilli: number): Promise<Item> =>
      isNative
        ? invoke<Item | number | null>("add_item_unit", { itemId, unitName, factorMilli })
            .then((r) => resolveItem(r ?? itemId))
        : Promise.resolve(mock.addItemUnit(itemId, unitName, factorMilli)),
    history: (itemId: number): Promise<StockMove[]> =>
      isNative
        ? invoke<StockMove[]>("item_history", { itemId })
        : Promise.resolve(mock.itemHistory(itemId)),
    opname: (itemId: number, physicalMilli: number, reason: string): Promise<unknown> =>
      isNative
        ? invoke("opname", { itemId, physicalMilli, reason })
        : Promise.resolve(mock.opname(itemId, physicalMilli, reason)),
    shoppingList: async (): Promise<Item[]> => {
      if (!isNative) return mock.shoppingList();
      const raw = await invoke<unknown[]>("shopping_list");
      // Tolerate either Item[] or rows wrapping the item.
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
      isNative ? invoke("purchase_multi", a) : Promise.resolve(mock.purchaseMulti(a)),
  },
  transactions: {
    list: (kind: string): Promise<TxSummary[]> =>
      isNative
        ? invoke<TxSummary[]>("list_transactions", { kind })
        : Promise.resolve(mock.listTransactions(kind)),
    get: (id: number): Promise<TxDetail> =>
      isNative ? invoke<TxDetail>("get_transaction", { id }) : Promise.resolve(mock.getTransaction(id)),
    void: (transactionId: number, reason: string): Promise<unknown> =>
      isNative
        ? invoke("void_transaction", { transactionId, reason })
        : Promise.resolve(mock.voidTransaction(transactionId, reason)),
  },
  settings: {
    get: (key: string): Promise<string | null> =>
      isNative ? invoke<string | null>("get_setting", { key }) : Promise.resolve(mock.getSetting(key)),
    set: (key: string, value: string): Promise<unknown> =>
      isNative ? invoke("set_setting", { key, value }) : Promise.resolve(mock.setSetting(key, value)),
    resetAllData: (): Promise<unknown> =>
      isNative ? invoke("reset_all_data") : Promise.resolve(mock.resetAllData()),
  },
};

/** Human labels for backend kind/status vocab (tolerant of synonyms so a
 *  backend wording change never leaks raw codes into the UI). */
export function kindLabel(kind: string): string {
  const k = kind.toLowerCase();
  if (["belanja", "purchase", "pembelian"].includes(k)) return "Belanja";
  if (["penjualan", "sale", "sales", "kasir"].includes(k)) return "Penjualan";
  if (["produksi", "production"].includes(k)) return "Produksi";
  if (["biaya", "expense"].includes(k)) return "Biaya";
  if (["pendapatan", "income"].includes(k)) return "Pendapatan";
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
  if (k.includes("menu") || k.includes("siap") || k.includes("jadi")) return "menu";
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
