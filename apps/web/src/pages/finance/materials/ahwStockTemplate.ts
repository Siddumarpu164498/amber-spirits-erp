/**
 * Amber stock statement workbook — matches Excel “AHW Whisky Stocks” sheet (Oct 2026).
 * Values are manual entry; production cases seeded per size band only.
 */

export type StockTemplateLineSeed = {
  material_name: string
  uom?: string
  opening_stock?: number | null
  received_qty?: number | null
  total_qty?: number | null
  consumed_qty?: number | null
  wastage_qty?: number | null
  wastage_pct?: number | null
  closing_stock?: number | null
  rate?: number | null
  basic_amount?: number | null
  gst_amount?: number | null
  freight_amount?: number | null
  total_amount?: number | null
}

export type StockTemplateGroup = {
  bottle_size_ml: number
  section: string
  band: 'red' | 'blue'
  /** Merged “Production in cases” value for the size band */
  production_cases?: number | null
  lines: StockTemplateLineSeed[]
}

/** Display order on the statement (Excel top-to-bottom). */
export const AHW_GROUP_ORDER = ['180_AHW', '750_AHW', '1000_AHW', '750_AHW-GLASS'] as const

export const AHW_DEFAULT_PERIOD = {
  statement_label: 'AMBER STOCK STATEMENT 01.10.2026 To 31.10.2026 S/L CONTI',
  brand_section: 'AHW Whisky Stocks',
  period_start: '2026-10-01',
  period_end: '2026-10-31',
}

/** Exactly as on the Excel screenshot (four vertical bands). */
export const AHW_STOCK_TEMPLATE: StockTemplateGroup[] = [
  {
    bottle_size_ml: 180,
    section: 'AHW',
    band: 'red',
    production_cases: 36145,
    lines: [
      { material_name: 'AHSW- 180ML Hybrid Pet Bottles', uom: 'Nos' },
      { material_name: 'AHSW- 180ML Pet Labels', uom: 'Nos' },
      { material_name: 'AHSW- 180ML CC Boxes', uom: 'Nos' },
      { material_name: 'AHSW- 180ML Caps 25MM', uom: 'Nos' },
    ],
  },
  {
    bottle_size_ml: 750,
    section: 'AHW',
    band: 'red',
    production_cases: 7649,
    lines: [
      { material_name: 'AHW- BOTTLES', uom: 'Nos' },
      { material_name: 'AHW- LABELS AHW', uom: 'Nos' },
      { material_name: 'AHW- CCBOX', uom: 'Nos' },
      { material_name: 'AHW- 30MM PP CAP', uom: 'Nos' },
    ],
  },
  {
    bottle_size_ml: 1000,
    section: 'AHW',
    band: 'red',
    production_cases: 7967,
    lines: [
      { material_name: 'AHW- BOTTLES - 1000ml', uom: 'Nos' },
      { material_name: 'AHW- LABELS AHW 1000ml', uom: 'Nos' },
      { material_name: 'AHW- CCBOX 1000ml', uom: 'Nos' },
    ],
  },
  {
    bottle_size_ml: 750,
    section: 'AHW-GLASS',
    band: 'blue',
    production_cases: 1723,
    lines: [
      { material_name: 'HBSW- 750ML Glass Bottles', uom: 'Nos' },
      { material_name: 'HBSW- 750ML Glass Labels Front', uom: 'Nos' },
      { material_name: 'HBSW- 750ML Glass Labels Back', uom: 'Nos' },
      { material_name: 'HBSW- 750ML Glass Monocarton', uom: 'Nos' },
      { material_name: 'HBSW- 750ML Glass C.C Boxes', uom: 'Nos' },
      { material_name: 'HBSW- 750ML Pet C.C Boxes', uom: 'Nos' },
      { material_name: 'HBSW- 750ML Pet Caps', uom: 'Nos' },
      { material_name: 'HBSW- 750ML Guala caps', uom: 'Nos' },
    ],
  },
]

export function ahwGroupKey(bottle_size_ml: number, section: string) {
  return `${bottle_size_ml}_${section}`
}