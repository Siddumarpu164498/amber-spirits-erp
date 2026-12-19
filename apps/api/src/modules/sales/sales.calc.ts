import { round2 } from '../../lib/money.js';

export interface PricedProduct {
  id: string;
  name: string;
  selling_price: number;
  cost_price: number;
  tax_rate: number;
  tax_inclusive: boolean;
  /** Maximum retail price per unit, inclusive of all taxes (null when not printed). */
  mrp?: number | null;
}

export interface CalculatedLine {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  taxRate: number;
  gross: number;
  discount: number;
  tax: number;
  lineTotal: number;
}

export interface SaleTotals {
  lines: CalculatedLine[];
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  cost: number;
}

/**
 * Prices a cart from catalogue data. A bill-level discount is spread across lines in proportion to
 * their value; tax is then computed per line (extracted for tax-inclusive prices, added otherwise).
 */
export function calculateSale(
  items: { productId: string; quantity: number; /** Imports only: price recorded in the source sheet. */ unitPrice?: number }[],
  products: Map<string, PricedProduct>,
  billDiscount: number,
): SaleTotals {
  const grossLines = items.map((item) => {
    const product = products.get(item.productId);
    if (!product) throw new Error(`Unknown product ${item.productId}`);
    const unitPrice = item.unitPrice ?? product.selling_price;
    return { item, product, unitPrice, gross: round2(unitPrice * item.quantity) };
  });
  const subtotal = round2(grossLines.reduce((sum, line) => sum + line.gross, 0));
  const discount = Math.min(round2(billDiscount), subtotal);

  let allocated = 0;
  const lines = grossLines.map((line, index) => {
    const share = index === grossLines.length - 1
      ? round2(discount - allocated)
      : subtotal > 0 ? round2((discount * line.gross) / subtotal) : 0;
    allocated = round2(allocated + share);
    const net = round2(line.gross - share);
    const rate = line.product.tax_rate;
    const tax = line.product.tax_inclusive ? round2((net * rate) / (100 + rate)) : round2((net * rate) / 100);
    const lineTotal = line.product.tax_inclusive ? net : round2(net + tax);
    return {
      productId: line.product.id,
      name: line.product.name,
      quantity: line.item.quantity,
      unitPrice: line.unitPrice,
      unitCost: line.product.cost_price,
      taxRate: rate,
      gross: line.gross,
      discount: share,
      tax,
      lineTotal,
    };
  });

  return {
    lines,
    subtotal,
    discount,
    tax: round2(lines.reduce((sum, line) => sum + line.tax, 0)),
    total: round2(lines.reduce((sum, line) => sum + line.lineTotal, 0)),
    cost: round2(lines.reduce((sum, line) => sum + line.unitCost * line.quantity, 0)),
  };
}

/** Price per unit the customer pays before any bill discount, including GST. */
export function unitPriceWithTax(product: Pick<PricedProduct, 'selling_price' | 'tax_rate' | 'tax_inclusive'>) {
  return product.tax_inclusive ? round2(product.selling_price) : round2(product.selling_price * (1 + product.tax_rate / 100));
}

/**
 * Products whose GST-inclusive shelf price is above the printed MRP. MRP is inclusive of all taxes, so a
 * tax-exclusive selling price below the MRP can still breach it once GST is added.
 */
export function mrpViolations(products: Iterable<PricedProduct>) {
  const violations: { productId: string; name: string; price: number; mrp: number }[] = [];
  for (const product of products) {
    if (product.mrp == null || !(product.mrp > 0)) continue;
    const price = unitPriceWithTax(product);
    if (price > round2(product.mrp)) violations.push({ productId: product.id, name: product.name, price, mrp: round2(product.mrp) });
  }
  return violations;
}

/**
 * Plans how a customer's unallocated advance receipts settle a new invoice, oldest receipt first.
 * `available` is the customer's net advance (receipts minus refunds of advances), which caps the total used.
 */
export function planAdvanceUse(receipts: { id: string; amount: number }[], available: number, due: number) {
  const plan: { id: string; amount: number; whole: boolean }[] = [];
  let left = round2(Math.max(0, Math.min(available, due)));
  for (const receipt of receipts) {
    if (left <= 0) break;
    const part = round2(Math.min(left, receipt.amount));
    if (part <= 0) continue;
    plan.push({ id: receipt.id, amount: part, whole: part >= round2(receipt.amount) });
    left = round2(left - part);
  }
  return plan;
}

export interface GstSummaryRow {
  rate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  tax: number;
  total: number;
}

/**
 * GST summary for a tax invoice, grouped by rate. Intra-state supply: the tax is split equally into CGST and
 * SGST (SGST takes the odd paisa so the halves always add back to the charged tax).
 */
export function gstSummary(lines: { tax_rate: number; tax_amount: number; line_total: number }[]) {
  const byRate = new Map<number, { taxable: number; tax: number }>();
  for (const line of lines) {
    const rate = Number(line.tax_rate) || 0;
    const entry = byRate.get(rate) ?? { taxable: 0, tax: 0 };
    entry.tax = round2(entry.tax + line.tax_amount);
    entry.taxable = round2(entry.taxable + line.line_total - line.tax_amount);
    byRate.set(rate, entry);
  }
  const rows: GstSummaryRow[] = [...byRate.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rate, { taxable, tax }]) => {
      const cgst = round2(Math.floor(tax * 50 + 1e-6) / 100);
      return { rate, taxable, cgst, sgst: round2(tax - cgst), tax, total: round2(taxable + tax) };
    });
  const sum = (key: keyof GstSummaryRow) => round2(rows.reduce((acc, row) => acc + row[key], 0));
  return { rows, taxable: sum('taxable'), cgst: sum('cgst'), sgst: sum('sgst'), tax: sum('tax'), total: sum('total') };
}
