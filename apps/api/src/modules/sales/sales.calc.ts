import { round2 } from '../../lib/paging.js';

export interface PricedProduct {
  id: string;
  name: string;
  selling_price: number;
  cost_price: number;
  tax_rate: number;
  tax_inclusive: boolean;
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
