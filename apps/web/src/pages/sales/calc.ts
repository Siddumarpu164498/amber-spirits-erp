import type { CalculatedLine, ProductLookup, SaleTotals } from '@/types/sales'

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/**
 * Mirrors backend `sales.calc.ts` so the POS can show the same totals the server will charge.
 * Prefer `/sales/quote` when confirming; this is for live cart feedback.
 */
export function calculateSale(
  items: { productId: string; quantity: number }[],
  products: Map<string, Pick<ProductLookup, 'id' | 'name' | 'selling_price' | 'cost_price' | 'tax_rate' | 'tax_inclusive'>>,
  billDiscount: number,
): SaleTotals {
  const grossLines = items.map((item) => {
    const product = products.get(item.productId)
    if (!product) throw new Error(`Unknown product ${item.productId}`)
    const unitPrice = product.selling_price
    return { item, product, unitPrice, gross: round2(unitPrice * item.quantity) }
  })
  const subtotal = round2(grossLines.reduce((sum, line) => sum + line.gross, 0))
  const discount = Math.min(round2(billDiscount), subtotal)

  let allocated = 0
  const lines: CalculatedLine[] = grossLines.map((line, index) => {
    const share =
      index === grossLines.length - 1
        ? round2(discount - allocated)
        : subtotal > 0
          ? round2((discount * line.gross) / subtotal)
          : 0
    allocated = round2(allocated + share)
    const net = round2(line.gross - share)
    const rate = line.product.tax_rate
    const tax = line.product.tax_inclusive ? round2((net * rate) / (100 + rate)) : round2((net * rate) / 100)
    const lineTotal = line.product.tax_inclusive ? net : round2(net + tax)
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
    }
  })

  return {
    lines,
    subtotal,
    discount,
    tax: round2(lines.reduce((sum, line) => sum + line.tax, 0)),
    total: round2(lines.reduce((sum, line) => sum + line.lineTotal, 0)),
    cost: round2(lines.reduce((sum, line) => sum + line.unitCost * line.quantity, 0)),
  }
}

export function resolveDiscountAmount(
  type: 'none' | 'percent' | 'amount',
  value: number,
  subtotal: number,
  maxPercent: number,
): { amount: number; error: string | null } {
  if (type === 'none' || value === 0) return { amount: 0, error: null }
  const amount = type === 'percent' ? round2((subtotal * value) / 100) : round2(value)
  const percent = subtotal > 0 ? (amount / subtotal) * 100 : 0
  if (maxPercent <= 0) {
    return { amount: 0, error: 'Discounts are not enabled. An administrator can set the permitted limit in Settings → Business rules.' }
  }
  if (percent > maxPercent + 1e-9) {
    return { amount: 0, error: `Discount exceeds the permitted limit of ${maxPercent}%` }
  }
  return { amount, error: null }
}
