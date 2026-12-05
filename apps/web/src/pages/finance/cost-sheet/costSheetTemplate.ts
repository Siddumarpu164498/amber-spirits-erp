/** Layout rows aligned with Excel cost sheet (AP-STOCK / Wens CC). Values are manual — no auto formulas. */

export const WORKBOOK_SIZE_CODES = ['1000', '750', '180'] as const

export type CostSheetRowDef = {
  line_key: string
  label: string
  section: 'raw_material' | 'packing' | 'additional' | 'summary'
  kind: 'line' | 'subtotal' | 'section'
  sort_order: number
}

export const COST_SHEET_ROWS: CostSheetRowDef[] = [
  { line_key: '_hdr_raw', label: 'RAW MATERIAL', section: 'raw_material', kind: 'section', sort_order: 5 },
  { line_key: 'ena_basic', label: 'ENA@Rs.63/-Basic', section: 'raw_material', kind: 'line', sort_order: 10 },
  { line_key: 'blend', label: 'Blend', section: 'raw_material', kind: 'line', sort_order: 20 },
  { line_key: 'raw_material', label: 'RAW MATERIAL', section: 'raw_material', kind: 'subtotal', sort_order: 30 },
  { line_key: '_hdr_packing', label: 'PACKING COST', section: 'packing', kind: 'section', sort_order: 40 },
  { line_key: 'bottles', label: 'Bottles', section: 'packing', kind: 'line', sort_order: 50 },
  { line_key: 'caps', label: 'Caps', section: 'packing', kind: 'line', sort_order: 60 },
  { line_key: 'labels', label: 'Lables', section: 'packing', kind: 'line', sort_order: 70 },
  { line_key: 'mono_carton', label: 'Mono Cortoon', section: 'packing', kind: 'line', sort_order: 80 },
  { line_key: 'cc_box', label: 'CC Box', section: 'packing', kind: 'line', sort_order: 90 },
  { line_key: 'eals', label: 'EALS', section: 'packing', kind: 'line', sort_order: 100 },
  { line_key: 'cash_discount', label: 'Cash Discount', section: 'packing', kind: 'line', sort_order: 110 },
  { line_key: 'packing_cost', label: 'PACKING COST', section: 'packing', kind: 'subtotal', sort_order: 120 },
  {
    line_key: '_hdr_mfg',
    label: 'MANUFACTURING COST',
    section: 'additional',
    kind: 'section',
    sort_order: 125,
  },
  { line_key: 'bottling_charges', label: 'Bottling Charg', section: 'additional', kind: 'line', sort_order: 130 },
  {
    line_key: 'freight_loading',
    label: 'Freight + Loading +Unloading',
    section: 'additional',
    kind: 'line',
    sort_order: 140,
  },
  { line_key: 'manufacturing_cost', label: 'MANUFACTURING COST', section: 'additional', kind: 'subtotal', sort_order: 150 },
  { line_key: 'interest', label: 'Interest', section: 'additional', kind: 'line', sort_order: 160 },
  { line_key: 'manpower', label: 'Manpower', section: 'additional', kind: 'line', sort_order: 170 },
  { line_key: 'miscellaneous', label: 'Miscellaneous', section: 'additional', kind: 'line', sort_order: 180 },
  { line_key: 'marketing', label: 'Marketing', section: 'additional', kind: 'line', sort_order: 190 },
  { line_key: 'overhead_total', label: 'Total', section: 'summary', kind: 'subtotal', sort_order: 200 },
  { line_key: 'basic_price', label: 'BASIC PRICE', section: 'summary', kind: 'line', sort_order: 210 },
  { line_key: 'gross_margin', label: 'Gross Margin', section: 'summary', kind: 'line', sort_order: 220 },
  { line_key: 'net_margin', label: 'NET Margin', section: 'summary', kind: 'line', sort_order: 230 },
]