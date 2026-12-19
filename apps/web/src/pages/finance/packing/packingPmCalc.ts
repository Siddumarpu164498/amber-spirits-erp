import type { MaterialStockLine } from '@/types/finance-materials'

export function pmTotal(ob: number | null, soa: number | null, receipts: number | null): number | null {
  if (ob == null && soa == null && receipts == null) return null
  return (ob ?? 0) + (soa ?? 0) + (receipts ?? 0)
}

export function pmWastageFromPct(utilized: number | null, pct: number | null): number | null {
  if (utilized == null || pct == null) return null
  return (utilized * pct) / 100
}

export function pmClosing(
  total: number | null,
  utilized: number | null,
  wastage: number | null,
  transfer: number | null,
): number | null {
  if (total == null) return null
  return total - (utilized ?? 0) - (wastage ?? 0) - (transfer ?? 0)
}

export function stockValue(line: Pick<MaterialStockLine, 'closing_stock' | 'rate'>): number | null {
  if (line.closing_stock == null || line.rate == null) return null
  return line.closing_stock * line.rate
}

export function recalcPackingLine(line: Partial<MaterialStockLine>): Partial<MaterialStockLine> {
  const total =
    line.total_qty != null &&
    line.opening_stock == null &&
    line.received_qty == null &&
    line.soa_cont_qty == null
      ? line.total_qty
      : pmTotal(line.opening_stock ?? null, line.soa_cont_qty ?? null, line.received_qty ?? null)

  let wastage = line.wastage_qty ?? null
  if (wastage == null && line.consumed_qty != null && line.wastage_pct != null) {
    wastage = pmWastageFromPct(line.consumed_qty, line.wastage_pct)
  }

  const closing =
    line.closing_stock != null && total == null
      ? line.closing_stock
      : pmClosing(total, line.consumed_qty ?? null, wastage, line.transfer_qty ?? null)

  return {
    ...line,
    total_qty: total,
    wastage_qty: wastage,
    closing_stock: closing,
    total_amount: stockValue({ closing_stock: closing, rate: line.rate ?? null }),
  }
}