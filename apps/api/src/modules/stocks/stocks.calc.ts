import { round2 } from '../../lib/money.js';

/**
 * Pure stock / purchase-order calculations. No I/O, so every money and quantity rule here is
 * covered by unit tests (tests/unit/stocks.calc.test.ts).
 */

export const SIZES = {
  L: { ml: 1000, perCase: 12 },
  Q: { ml: 750, perCase: 12 },
  P: { ml: 375, perCase: 24 },
  N: { ml: 180, perCase: 48 },
  D: { ml: 90, perCase: 96 },
} as const;
export type SizeCode = keyof typeof SIZES;
export const SIZE_CODES = Object.keys(SIZES) as [SizeCode, ...SizeCode[]];
export const CONTAINERS = ['PET', 'GLASS'] as const;
export const COMPONENT_TYPES = ['Flavour', 'ENA', 'Spirit', 'Additive', 'Consumable'] as const;
export const PO_STATUSES = ['Draft', 'Issued', 'Received', 'Cancelled'] as const;
/** Indian GST registration number: state code, PAN, entity number, 'Z', checksum character. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export type PoStatus = (typeof PO_STATUSES)[number];

/** Cartons are counted in cases, every other packaging material in bottles. */
export const isCaseMaterial = (material: string) => /^cc box/i.test(material.trim());
export const perCaseFor = (material: string, size: SizeCode) => (isCaseMaterial(material) ? 1 : SIZES[size].perCase);

/** Units of a material consumed by producing `cases` cases of the given size. */
export const consumption = (material: string, size: SizeCode, cases: number) =>
  isCaseMaterial(material) ? cases : cases * SIZES[size].perCase;

export interface Ledger {
  opening_balance: number;
  receipts: number;
  utilised: number;
  wastage: number;
}
export const closingBalance = (r: Ledger) => round2(r.opening_balance + r.receipts - r.utilised - r.wastage);

/** Indian financial year label for a YYYY-MM-DD date, e.g. 2026-08-01 → `2026-27`, 2027-03-31 → `2026-27`. */
export function financialYear(date: string) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Line amounts, taxable value, GST and net amount — every figure rounded to paise. */
export function purchaseOrderTotals(items: { quantity: number; rate: number }[], gstRate: number) {
  const lines = items.map((i) => round2(i.quantity * i.rate));
  const subtotal = round2(lines.reduce((a, b) => a + b, 0));
  const gst = round2((subtotal * gstRate) / 100);
  return { lines, subtotal, gst, net: round2(subtotal + gst) };
}

export const LOW_STOCK_BOTTLES = 25_000;
export const LOW_STOCK_CASES = 2_000;
export const ORDER_BOTTLES = 50_000;
export const ORDER_CASES = 3_000;

export const isLowStock = (material: string, balance: number) =>
  balance < (isCaseMaterial(material) ? LOW_STOCK_CASES : LOW_STOCK_BOTTLES);

export const reorderQuantity = (material: string) => (isCaseMaterial(material) ? ORDER_CASES : ORDER_BOTTLES);

export interface SupplierRef {
  id: string;
  hsn_code: string | null;
  payment_terms: string;
}

/**
 * Preferred supplier (by supplier-master code) and an *indicative* rate for a packaging material.
 * The rate is only a fallback: the auto-PO agent prefers the last rate actually ordered for the line.
 */
export function planLine(
  row: { material_type: string; container_type: string; size_ml: number },
  byCode: Map<string, SupplierRef>,
  fallback: SupplierRef | undefined,
) {
  const m = row.material_type;
  let supplier: SupplierRef | undefined;
  let rate: number;
  if (/label/i.test(m)) { supplier = byCode.get('Silver Prints'); rate = row.size_ml >= 750 ? 0.57 : 0.2; }
  else if (/^caps?$/i.test(m)) { supplier = byCode.get('Alutop'); rate = 0.95; }
  else if (isCaseMaterial(m)) { supplier = byCode.get('Eswar PrintnPack'); rate = 18.5; }
  else if (/monocarton/i.test(m)) { supplier = byCode.get('Eswar PrintnPack'); rate = 14; }
  else if (row.container_type === 'GLASS') { supplier = byCode.get('HSIL') ?? byCode.get('SV Enterprises'); rate = 9.5; }
  else { supplier = byCode.get('Garden Poly') ?? byCode.get('HB POLY'); rate = 3.2; }
  return { supplier: supplier ?? fallback, rate };
}
