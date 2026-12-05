/**
 * Values transcribed from the MRP-130 side-by-side Excel workbook (GRAPE HOUSE BRANDY · AHW).
 * Saved as entered — no auto formulas.
 */

import { financeCostSheetsService } from '@/services/finance-materials.service'
import type { CostSheetDetail } from '@/types/finance-materials'
import { COST_SHEET_ROWS } from './costSheetTemplate'

export const MRP130_GHB = {
  brand: 'GHB',
  product_name: 'GRAPE HOUSE BRANDY',
  mrp: 130,
} as const

export const MRP130_AHW = {
  brand: 'AHW',
  product_name: 'AHW',
  mrp: 130,
} as const

type SizeCode = '1000' | '750' | '180'
type Cell = { qty?: number | null; rate?: number | null; value?: number | null }

type DemoGrid = Partial<Record<string, Partial<Record<SizeCode, Cell>>>>

/** GRAPE HOUSE BRANDY (left block in Excel). */
const GHB_GRID: DemoGrid = {
  ena_basic: {
    '1000': { qty: 4, rate: 67.7, value: 270.8 },
    '750': { qty: 4, rate: 67.67, value: 270.68 },
    '180': { qty: 3.94, rate: 67.65, value: 266.55 },
  },
  blend: { '1000': { value: 5 }, '750': { value: 5 }, '180': { value: 5 } },
  raw_material: { '1000': { value: 275.8 }, '750': { value: 275.68 }, '180': { value: 271.55 } },
  bottles: {
    '1000': { qty: 9, rate: 12.5, value: 112.14 },
    '750': { qty: 13, rate: 9.81, value: 127.53 },
    '180': { qty: 49, rate: 2.75, value: 134.8 },
  },
  caps: {
    '1000': { qty: 10, rate: 1.85, value: 18.5 },
    '750': { qty: 13, rate: 1.85, value: 24.05 },
    '180': { qty: 50, rate: 0.63, value: 31.5 },
  },
  labels: {
    '1000': { qty: 10, rate: 0.85, value: 8.5 },
    '750': { qty: 13, rate: 0.85, value: 11.05 },
    '180': { qty: 50, rate: 0.21, value: 10.6 },
  },
  mono_carton: { '1000': { value: 0 }, '750': { value: 0 } },
  cc_box: {
    '1000': { qty: 1, rate: 16.3, value: 16.25 },
    '750': { qty: 1, rate: 15.18, value: 15.18 },
    '180': { qty: 1, rate: 17.8, value: 17.8 },
  },
  eals: {
    '1000': { qty: 9, rate: 0.437, value: 3.93 },
    '750': { qty: 12, rate: 0.44, value: 5.24 },
    '180': { qty: 48, rate: 0.44, value: 20.96 },
  },
  cash_discount: { '1000': { value: 19.53 }, '750': { value: 19.65 }, '180': { value: 19.8 } },
  packing_cost: { '1000': { value: 178.85 }, '750': { value: 178.5 }, '180': { value: 235.28 } },
  bottling_charges: { '1000': { value: 60 }, '750': { value: 60 }, '180': { value: 60 } },
  freight_loading: { '1000': { value: 0 }, '750': { value: 0 }, '180': { value: 0 } },
  manufacturing_cost: { '1000': { value: 514.65 }, '750': { value: 514.5 }, '180': { value: 566.83 } },
  interest: { '1000': { value: 25 }, '750': { value: 25 }, '180': { value: 25 } },
  manpower: { '1000': { value: 15 }, '750': { value: 15 }, '180': { value: 15 } },
  miscellaneous: { '1000': { value: 10 }, '750': { value: 10 }, '180': { value: 10 } },
  marketing: { '1000': { value: 45 }, '750': { value: 45 }, '180': { value: 45 } },
  overhead_total: { '1000': { value: 95 }, '750': { value: 95 }, '180': { value: 95 } },
  gross_margin: { '1000': { value: -514.6 }, '750': { value: -514.5 }, '180': { value: -566.83 } },
  net_margin: { '1000': { value: -609.65 }, '750': { value: -609.5 }, '180': { value: -661.83 } },
}

/** AHW (right block in Excel — packing/rate lines differ slightly). */
const AHW_GRID: DemoGrid = {
  ...GHB_GRID,
  labels: {
    '1000': { qty: 10, rate: 0.672, value: 6.72 },
    '750': { qty: 13, rate: 0.672, value: 8.74 },
    '180': { qty: 50, rate: 0.236, value: 11.8 },
  },
  cc_box: {
    '1000': { qty: 1, rate: 12.55, value: 12.55 },
    '750': { qty: 1, rate: 14.65, value: 14.65 },
    '180': { qty: 1, rate: 17.8, value: 17.8 },
  },
  bottles: {
    '1000': { qty: 9, rate: 12.5, value: 112.1 },
    '750': { qty: 13, rate: 9.81, value: 127.53 },
    '180': { qty: 49, rate: 2.75, value: 134.75 },
  },
  packing_cost: { '1000': { value: 178.8 }, '750': { value: 178.5 }, '180': { value: 236.23 } },
  manufacturing_cost: { '1000': { value: 514.6 }, '750': { value: 514.5 }, '180': { value: 567.78 } },
  gross_margin: { '1000': { value: -514.6 }, '750': { value: -514.5 }, '180': { value: -567.78 } },
  net_margin: { '1000': { value: -609.6 }, '750': { value: -609.5 }, '180': { value: -662.78 } },
}

const DEMO_GRIDS: Record<'ghb' | 'ahw', DemoGrid> = { ghb: GHB_GRID, ahw: AHW_GRID }

export function costSheetRowLabel(lineKey: string, productName: string, defaultLabel: string): string {
  if (lineKey === 'ena_basic' && productName.trim().toUpperCase() === 'AHW') {
    return 'ENA@Rs.63/5/-Basic'
  }
  return defaultLabel
}

async function sheetLineCount(sheetId: string): Promise<number> {
  const detail = await financeCostSheetsService.get(sheetId)
  return detail.data.lines.length
}

export async function seedMrp130Grid(sheetId: string, variant: 'ghb' | 'ahw') {
  const existing = await sheetLineCount(sheetId)
  if (existing > 0) return false

  const detail: CostSheetDetail = (await financeCostSheetsService.get(sheetId)).data
  const sizes = detail.sizes.filter((s) => (['1000', '750', '180'] as const).includes(s.size_code as SizeCode))
  const grid = DEMO_GRIDS[variant]

  for (const row of COST_SHEET_ROWS) {
    if (row.kind === 'section') continue
    const rowCells = grid[row.line_key]
    if (!rowCells) continue
    const materialName =
      row.line_key === 'ena_basic' && variant === 'ahw' ? 'ENA@Rs.63/5/-Basic' : row.label

    for (const size of sizes) {
      const code = size.size_code as SizeCode
      const cell = rowCells[code]
      if (!cell) continue
      await financeCostSheetsService.addLine(sheetId, {
        size_id: size.id,
        section: row.section,
        material_name: materialName,
        line_key: row.line_key,
        sort_order: row.sort_order,
        qty: cell.qty ?? null,
        rate: cell.rate ?? null,
        value_entered: cell.value ?? null,
      })
    }
  }
  return true
}

function matchesDemoSheet(
  s: { product_name: string; brand: string; mrp: number | null },
  profile: typeof MRP130_GHB | typeof MRP130_AHW,
) {
  if (s.mrp !== profile.mrp) return false
  const p = s.product_name.trim().toUpperCase()
  const b = s.brand.trim().toUpperCase()
  if (profile === MRP130_GHB) {
    return p.includes('GRAPE HOUSE') || p.includes('GRAPE HOUSE BRANDY')
  }
  return p === 'AHW' || b === 'AHW'
}

export async function ensureMrp130ComparisonDemo(): Promise<{ leftId: string; rightId: string }> {
  const list = await financeCostSheetsService.list({ page: 1, pageSize: 100 })
  const sheets = list.data

  let leftId = sheets.find((s) => s.status === 'draft' && matchesDemoSheet(s, MRP130_GHB))?.id
  let rightId = sheets.find((s) => s.status === 'draft' && matchesDemoSheet(s, MRP130_AHW))?.id

  if (!leftId) {
    const created = await financeCostSheetsService.create({ ...MRP130_GHB })
    leftId = created.id
  }
  if (!rightId) {
    const created = await financeCostSheetsService.create({ ...MRP130_AHW })
    rightId = created.id
  }

  await seedMrp130Grid(leftId, 'ghb')
  await seedMrp130Grid(rightId, 'ahw')

  return { leftId, rightId }
}

export function findMrp130Pair(sheets: { id: string; product_name: string; brand: string; mrp: number | null }[]) {
  const left = sheets.find((s) => matchesDemoSheet(s, MRP130_GHB))
  const right = sheets.find((s) => matchesDemoSheet(s, MRP130_AHW))
  if (left && right) return { leftId: left.id, rightId: right.id }
  return null
}