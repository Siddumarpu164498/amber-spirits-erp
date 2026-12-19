/**
 * Pure finance calculations (no database access) shared by the finance, materials, cost sheet and
 * expense routes, so they can be unit tested in isolation.
 */

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10_000) / 10_000;

/** True when a money amount has at most two decimal places (paise). */
export function hasAtMostTwoDecimals(value: number) {
  return Number.isFinite(value) && Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
}

const num = (value: number | null | undefined) => (value == null || !Number.isFinite(Number(value)) ? null : Number(value));

export type WastageDenominator = 'consumption' | 'production';

/** Wastage % = wastage ÷ (consumed or produced quantity) × 100. Null when it cannot be computed. */
export function wastagePercent(
  denominator: WastageDenominator,
  line: { wastage_qty?: number | null; consumed_qty?: number | null; production_qty?: number | null },
): number | null {
  const wastage = num(line.wastage_qty);
  const base = num(denominator === 'consumption' ? line.consumed_qty : line.production_qty);
  if (wastage == null || base == null || base <= 0) return null;
  return round2((wastage / base) * 100);
}

export type ClosingStockMode = 'with_transfer' | 'without_transfer';

/**
 * Closing stock = total − consumption − wastage (− transfer when B Transfer counts as an outward movement).
 * Total is the entered total quantity, or opening + received when no total was entered.
 * Null when there is not enough data (no total and no opening/received).
 */
export function closingStock(
  mode: ClosingStockMode,
  line: {
    opening_stock?: number | null; received_qty?: number | null; total_qty?: number | null;
    consumed_qty?: number | null; wastage_qty?: number | null; transfer_qty?: number | null;
  },
): number | null {
  const opening = num(line.opening_stock);
  const received = num(line.received_qty);
  const total = num(line.total_qty) ?? (opening == null && received == null ? null : (opening ?? 0) + (received ?? 0));
  if (total == null) return null;
  const out = (num(line.consumed_qty) ?? 0) + (num(line.wastage_qty) ?? 0) + (mode === 'with_transfer' ? num(line.transfer_qty) ?? 0 : 0);
  return round4(total - out);
}

/** Cost sheet line value = quantity × rate (4 decimals, as stored). Null unless both are present. */
export function lineValue(qty: number | null | undefined, rate: number | null | undefined): number | null {
  const q = num(qty);
  const r = num(rate);
  if (q == null || r == null) return null;
  return round4(q * r);
}
