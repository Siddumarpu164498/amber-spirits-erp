import type { CellValue, FieldType } from '@/types/stock-working'

const formatters = new Map<number, Intl.NumberFormat>()
const numberFormat = (scale: number) => {
  let formatter = formatters.get(scale)
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-IN', { maximumFractionDigits: scale })
    formatters.set(scale, formatter)
  }
  return formatter
}

/** YYYY-MM-DD → DD-MM-YYYY */
export const displayDate = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  return match ? `${match[3]}-${match[2]}-${match[1]}` : value
}

/** Text shown in a cell that is not being edited. */
export function displayCell(type: FieldType, value: CellValue | undefined, scale = 2): string {
  if (value === null || value === undefined || value === '') return ''
  if (type === 'date') return displayDate(String(value))
  if ((type === 'number' || type === 'integer') && typeof value === 'number') return numberFormat(type === 'integer' ? 0 : scale).format(value)
  return String(value)
}

/** Text placed in the cell editor: plain digits, no grouping, so it can be typed over. */
export function editableText(type: FieldType, value: CellValue | undefined): string {
  if (value === null || value === undefined) return ''
  if (type === 'date') return displayDate(String(value))
  return String(value)
}

const DATE_INPUT = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/
const ISO_INPUT = /^(\d{4})-(\d{1,2})-(\d{1,2})$/

/** A typed date as YYYY-MM-DD, or null when it is not a real calendar date. */
export function parseTypedDate(text: string): string | null {
  const trimmed = text.trim()
  let year: number
  let month: number
  let day: number
  const iso = ISO_INPUT.exec(trimmed)
  const local = DATE_INPUT.exec(trimmed)
  if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])]
  else if (local) {
    day = Number(local[1])
    month = Number(local[2])
    year = Number(local[3])
    if (local[3]!.length === 2) year += 2000
  } else return null
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** A typed number (commas, ₹ and a trailing % allowed), or NaN. Blank → null. */
export function parseTypedNumber(text: string): number | null {
  const cleaned = text.replace(/[,₹\s]/g, '').replace(/%$/, '')
  if (cleaned === '') return null
  if (cleaned === '-') return 0
  return /^-?\d*\.?\d+$/.test(cleaned) ? Number(cleaned) : Number.NaN
}

/** Problem with a typed cell, checked before saving; the server validates again. */
export function cellProblem(column: { type: FieldType; label: string; required?: boolean }, text: string): string | null {
  const trimmed = text.trim()
  if (trimmed === '') return column.required ? `${column.label} is required` : null
  if (column.type === 'date' && !parseTypedDate(trimmed)) return `${column.label}: enter a date like 31-10-2026`
  if (column.type === 'number' || column.type === 'integer') {
    const value = parseTypedNumber(trimmed)
    if (value !== null && Number.isNaN(value)) return `${column.label} must be a number`
    if (column.type === 'integer' && value !== null && !Number.isInteger(value)) return `${column.label} must be a whole number`
  }
  return null
}

/** Typed text converted to what the API stores. */
export function toPayload(type: FieldType, text: string): CellValue {
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (type === 'date') return parseTypedDate(trimmed) ?? trimmed
  if (type === 'number' || type === 'integer') {
    const value = parseTypedNumber(trimmed)
    return value === null || Number.isNaN(value) ? trimmed : value
  }
  return trimmed
}
