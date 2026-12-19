export const PACKING_STATEMENT_YEAR = 2026

const MONTH_CODES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const

export type PackingMonthOption = {
  month: number
  label: string
  shortLabel: string
  code: (typeof MONTH_CODES)[number]
  periodCode: string
  title: string
  subtitle: string
  sourceUrls: string[]
  storageKey: string
  /** Older saves before the 12-month picker */
  legacyStorageKeys: string[]
}

function monthLabel(month: number, style: 'long' | 'short') {
  return new Date(PACKING_STATEMENT_YEAR, month - 1, 1).toLocaleString(undefined, {
    month: style === 'long' ? 'long' : 'short',
  })
}

function buildSourceUrls(month: number, code: string): string[] {
  const urls: string[] = []
  if (month === 12) urls.push('/data/DEC-P-26.xlsx')
  else if (month === 11) urls.push('/data/novm-p-26.xlsx', '/data/NOVM-P-26.xlsx', '/data/NOV-P-26.xlsx')
  else urls.push(`/data/${code}-P-26.xlsx`, `/data/${code.toLowerCase()}-p-26.xlsx`)
  urls.push('/data/DEC-P-26.xlsx')
  return urls
}

function buildMonth(month: number): PackingMonthOption {
  const code = MONTH_CODES[month - 1]
  const periodCode = month === 11 ? 'NOVM-P-26' : `${code}-P-26`
  const label = monthLabel(month, 'long')
  const legacyStorageKeys: string[] = []
  if (month === 12) legacyStorageKeys.push('finance-com1-dec-p-26')
  if (month === 11) legacyStorageKeys.push('finance-com2-novm-p-26')

  return {
    month,
    label,
    shortLabel: monthLabel(month, 'short'),
    code,
    periodCode,
    title: `${periodCode} (${label} ${PACKING_STATEMENT_YEAR})`,
    subtitle: `${label} ${PACKING_STATEMENT_YEAR} · packing workbook`,
    sourceUrls: buildSourceUrls(month, code),
    storageKey: `finance-packing-${PACKING_STATEMENT_YEAR}-${String(month).padStart(2, '0')}`,
    legacyStorageKeys,
  }
}

export const PACKING_MONTHS: PackingMonthOption[] = Array.from({ length: 12 }, (_, index) => buildMonth(index + 1))

export function getPackingMonth(month: number): PackingMonthOption {
  return PACKING_MONTHS.find((item) => item.month === month) ?? PACKING_MONTHS[11]
}

export const DEFAULT_PACKING_MONTH = new Date().getMonth() + 1