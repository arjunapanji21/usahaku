/** Navigation model shared by shell + features (single source of truth). */
export type Tab = "beranda" | "stok" | "kas" | "pengaturan";
export type Screen = Tab | "kasir" | "foto-struk" | "belanja-manual" | "produksi" | "pengaturan-detail";
export type Theme = "sistem" | "terang" | "gelap";
export const TABS: Tab[] = ["beranda", "stok", "kas", "pengaturan"];
export const isTab = (s: Screen): s is Tab => (TABS as Screen[]).includes(s);
