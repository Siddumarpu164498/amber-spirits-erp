import { financeMaterialsService } from '@/services/finance-materials.service'
import { AHW_STOCK_TEMPLATE } from './ahwStockTemplate'

/** Insert every row from the Amber Excel AHW layout (names, sizes, optional seeded numbers). */
export async function seedAhwStockForPeriod(periodId: string) {
  let rowOrd = 0
  for (const group of AHW_STOCK_TEMPLATE) {
    for (const line of group.lines) {
      rowOrd += 1
      await financeMaterialsService.createLine({
        period_id: periodId,
        material_name: line.material_name,
        bottle_size_ml: group.bottle_size_ml,
        brand: group.section,
        uom: line.uom ?? 'Nos',
        opening_stock: line.opening_stock ?? null,
        received_qty: line.received_qty ?? null,
        total_qty: line.total_qty ?? null,
        production_qty: group.production_cases ?? null,
        consumed_qty: line.consumed_qty ?? null,
        wastage_qty: line.wastage_qty ?? null,
        wastage_pct: line.wastage_pct ?? null,
        closing_stock: line.closing_stock ?? null,
        rate: line.rate ?? null,
        basic_amount: line.basic_amount ?? null,
        gst_amount: line.gst_amount ?? null,
        freight_amount: line.freight_amount ?? null,
        total_amount: line.total_amount ?? null,
      })
    }
  }
}