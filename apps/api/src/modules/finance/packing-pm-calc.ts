/** PM sheet formulas (DEC-P-26 / novm-p-26). Values stored in DB; recalc on save when fields are editable. */

export type PackingPmNums = {
  opening_stock: number | null;
  soa_cont_qty: number | null;
  received_qty: number | null;
  total_qty: number | null;
  consumed_qty: number | null;
  wastage_pct: number | null;
  wastage_qty: number | null;
  transfer_qty: number | null;
  closing_stock: number | null;
  rate: number | null;
};

export function pmTotal(
  ob: number | null,
  soa: number | null,
  receipts: number | null,
): number | null {
  if (ob == null && soa == null && receipts == null) return null;
  return (ob ?? 0) + (soa ?? 0) + (receipts ?? 0);
}

export function pmWastageFromPct(utilized: number | null, pct: number | null): number | null {
  if (utilized == null || pct == null) return null;
  return (utilized * pct) / 100;
}

export function pmClosing(
  total: number | null,
  utilized: number | null,
  wastage: number | null,
  transfer: number | null,
): number | null {
  if (total == null) return null;
  return total - (utilized ?? 0) - (wastage ?? 0) - (transfer ?? 0);
}

export function pmStockValue(closing: number | null, rate: number | null): number | null {
  if (closing == null || rate == null) return null;
  return closing * rate;
}

/** Apply PM formulas where dependent inputs exist; preserves explicit totals when all inputs missing. */
export function recalcPackingPmLine(line: PackingPmNums): PackingPmNums {
  const total =
    line.total_qty != null && line.opening_stock == null && line.received_qty == null && line.soa_cont_qty == null
      ? line.total_qty
      : pmTotal(line.opening_stock, line.soa_cont_qty, line.received_qty);

  let wastage = line.wastage_qty;
  if (wastage == null && line.consumed_qty != null && line.wastage_pct != null) {
    wastage = pmWastageFromPct(line.consumed_qty, line.wastage_pct);
  }

  const closing =
    line.closing_stock != null && total == null
      ? line.closing_stock
      : pmClosing(total, line.consumed_qty, wastage, line.transfer_qty);

  return {
    ...line,
    total_qty: total,
    wastage_qty: wastage,
    closing_stock: closing,
  };
}