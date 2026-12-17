/** Formatting/parsing for money (integer rupiah) and qty (milli-units).
 *  Single place so every screen shows numbers the same way (tabular-nums
 *  is applied via the .num class where these render). */

export const rupiah = (n: number) =>
  (n < 0 ? "−Rp" : "Rp") +
  Math.abs(Math.round(n)).toLocaleString("id-ID", { maximumFractionDigits: 0 });

/** Qty from milli-units: 25000 -> "25", 2500 -> "2,5", 333 -> "0,333". */
export const fmtQty = (milli: number) =>
  (milli / 1000).toLocaleString("id-ID", { maximumFractionDigits: 3 });

export const fmtQtyUnit = (milli: number, unit: string) => `${fmtQty(milli)} ${unit}`;

/** Parse a user qty ("2,5" / "2.5" / "25") to a float; NaN when invalid. */
export function parseQty(s: string): number {
  const t = s.trim().replace(/\s/g, "").replace(",", ".");
  if (!t) return NaN;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

/** Parse a money field ("400.000" / "400000") to integer rupiah; NaN invalid. */
export function parseMoney(s: string): number {
  const digits = s.replace(/[^\d]/g, "");
  if (!digits) return NaN;
  return parseInt(digits, 10);
}

/** Regroup money input as typed: "400000" -> "400.000". */
export const groupMoneyInput = (s: string) => {
  const digits = s.replace(/[^\d]/g, "").replace(/^0+(?=\d)/, "");
  return digits ? parseInt(digits, 10).toLocaleString("id-ID") : "";
};

/** Backend timestamps may be ISO or "YYYY-MM-DD HH:MM:SS"; parse both. */
export function parseDate(s: string): Date | null {
  if (!s) return null;
  const d = new Date(s.includes("T") ? s : s.replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d;
}

const DAY = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
export const dayLabel = (dateStr: string) => {
  const d = parseDate(dateStr);
  return d ? DAY[d.getDay()] : "";
};

export function fmtDateTime(s: string): string {
  const d = parseDate(s);
  if (!d) return s;
  const date = d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
  const time = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }).replace(":", ".");
  return `${date}, ${time}`;
}

export function fmtDate(s: string): string {
  const d = parseDate(s);
  if (!d) return s;
  return d.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "short" });
}

/** Short ledger timestamp: "17 Des, 09.15" (fits beside wallet badge). */
export function fmtDateTimeShort(s: string): string {
  const d = parseDate(s);
  if (!d) return s;
  const date = d.toLocaleDateString("id-ID", { day: "numeric", month: "short" });
  const time = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }).replace(":", ".");
  return `${date}, ${time}`;
}
