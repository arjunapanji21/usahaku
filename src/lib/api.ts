import { invoke } from "@tauri-apps/api/core";

export interface Dashboard {
  saldo_rupiah: number; laba_bersih_rupiah: number;
  piutang_rupiah: number; hutang_rupiah: number; item_count: number;
}
export interface Item {
  id: number; name: string; kind: string; unit: string;
  sell_price_rupiah: number; avg_cost_rupiah: number; stock_milli: number;
}
const inTauri = "__TAURI_INTERNALS__" in window;
export const isNative = inTauri;

/** Browser preview (no Tauri): returns null so the UI labels itself honestly. */
export async function getDashboard(): Promise<Dashboard | null> {
  if (!inTauri) return null;
  return invoke<Dashboard>("get_dashboard");
}
export async function listItems(): Promise<Item[]> {
  if (!inTauri) return [];
  return invoke<Item[]>("list_items");
}
export const rupiah = (n: number) =>
  "Rp" + n.toLocaleString("id-ID", { maximumFractionDigits: 0 });
