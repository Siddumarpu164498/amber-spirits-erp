/** Bottle-size bands from Amber stock statement (colour hint in UI). */
export const MATERIAL_SIZE_BANDS = [180, 375, 750, 1000] as const

export function sizeBandClass(_ml: number, section?: string | null, band?: 'red' | 'blue' | null): string {
  const useBlue = band === 'blue' || section?.includes('GLASS')
  if (useBlue) {
    return 'bg-sky-300 text-sky-950 dark:bg-sky-900 dark:text-sky-100'
  }
  return 'bg-red-300 text-red-950 dark:bg-red-950 dark:text-red-100'
}

export type MaterialLineField =
  | 'material_name'
  | 'uom'
  | 'opening_stock'
  | 'received_qty'
  | 'total_qty'
  | 'production_qty'
  | 'consumed_qty'
  | 'wastage_qty'
  | 'wastage_pct'
  | 'closing_stock'
  | 'rate'
  | 'basic_amount'
  | 'gst_amount'
  | 'freight_amount'
  | 'total_amount'

export const NUMERIC_FIELDS: MaterialLineField[] = [
  'opening_stock',
  'received_qty',
  'total_qty',
  'production_qty',
  'consumed_qty',
  'wastage_qty',
  'wastage_pct',
  'closing_stock',
  'rate',
  'basic_amount',
  'gst_amount',
  'freight_amount',
  'total_amount',
]

export const EXCEL_BORDER = 'border border-zinc-400 dark:border-zinc-600'
/** Pale green header band (Excel). */
export const EXCEL_HEAD =
  'bg-[#d9ead3] text-zinc-900 dark:bg-emerald-950/50 dark:text-emerald-50'
export const EXCEL_GROUP_END = 'border-b-[3px] border-zinc-800 dark:border-zinc-500'
export const MS_SHELL =
  'overflow-x-auto rounded-lg border border-zinc-300 bg-white p-2 dark:border-zinc-600 dark:bg-zinc-900'
export const MS_TABLE =
  'min-w-[1500px] w-full border-collapse border-2 border-zinc-800 text-[11px] leading-tight text-zinc-900 dark:border-zinc-600 dark:text-zinc-100'
export const MS_INPUT_NUM =
  'w-full min-w-[3rem] border-0 bg-transparent px-0.5 py-0 text-right text-[11px] tabular-nums text-zinc-900 outline-none focus:bg-white focus:ring-1 focus:ring-wine-600 dark:text-zinc-100 dark:focus:bg-zinc-950 dark:focus:ring-wine-400/50'
export const MS_INPUT_NAME =
  'w-full min-w-[10rem] border-0 bg-transparent px-1 py-0 text-left text-[11px] text-zinc-900 outline-none focus:bg-white focus:ring-1 focus:ring-wine-600 dark:text-zinc-100 dark:focus:bg-zinc-950 dark:focus:ring-wine-400/50'
export const MS_STOCK_VALUE =
  'bg-[#fffef5] text-zinc-600 dark:bg-amber-950/25 dark:text-amber-100/90'
export const MS_FOOTER = 'text-[10px] text-zinc-500 dark:text-zinc-400'

/** dd.MM.yy for column headers (matches Excel OB / closing labels). */
export function statementShortDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return '—'
  return `${m[3]}.${m[2]}.${m[1].slice(2)}`
}

/** Excel uses opening balance “as on” one month before the statement period start when both are set. */
export function openingBalanceHeaderDate(periodStart: string | null | undefined): string {
  if (!periodStart) return 'OB'
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(periodStart)
  if (!m) return `OB ${statementShortDate(periodStart)}`
  const y = Number(m[1])
  const mo = Number(m[2])
  const day = m[3]
  let py = y
  let pm = mo - 1
  if (pm < 1) {
    pm = 12
    py -= 1
  }
  const iso = `${py}-${String(pm).padStart(2, '0')}-${day}`
  return `OB ${statementShortDate(iso)}`
}

export function wastagePctDisplay(consumed: string, wastageQty: string, wastagePct: string, readOnly: boolean): string {
  if (!readOnly) return wastagePct
  if (wastagePct.trim()) return wastagePct
  const c = Number(consumed.replace(/,/g, ''))
  const w = Number(wastageQty.replace(/,/g, ''))
  if ((!consumed.trim() && !wastageQty.trim()) || (c === 0 && w === 0)) return '#DIV/0!'
  return wastagePct
}