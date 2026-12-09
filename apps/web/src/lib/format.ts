import clsx, { type ClassValue } from 'clsx'

export const cn = (...inputs: ClassValue[]) => clsx(inputs)

const LOCALE = import.meta.env.VITE_LOCALE ?? 'en-IN'
const CURRENCY = import.meta.env.VITE_CURRENCY ?? 'INR'

const currencyFormatter = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: CURRENCY, maximumFractionDigits: 0 })
const compactCurrency = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: CURRENCY,
  notation: 'compact',
  maximumFractionDigits: 1,
})
const numberFormatter = new Intl.NumberFormat(LOCALE)

export const formatCurrency = (value: number | null | undefined) => currencyFormatter.format(value ?? 0)
export const formatCompactCurrency = (value: number | null | undefined) => compactCurrency.format(value ?? 0)
export const formatNumber = (value: number | null | undefined) => numberFormatter.format(value ?? 0)

export function formatDate(value: string | null | undefined, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }) {
  if (!value) return '—'
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(LOCALE, options).format(date)
}

export const formatDateTime = (value: string | null | undefined) =>
  formatDate(value, { dateStyle: 'medium', timeStyle: 'short' })

const relative = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' })

export function timeAgo(value: string | null | undefined) {
  if (!value) return 'never'
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000)
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ]
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit)
  }
  return 'just now'
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')

/**
 * Percentage change, or null when it cannot be expressed (no previous value).
 * Amounts can arrive as numeric strings from PostgreSQL ("0.00"), so they are converted first.
 */
export function percentChange(current: number | string, previous: number | string) {
  const now = Number(current)
  const before = Number(previous)
  if (!Number.isFinite(now) || !Number.isFinite(before) || before === 0) return null
  const change = ((now - before) / before) * 100
  return Number.isFinite(change) ? change : null
}

export function describeDevice(userAgent: string | null) {
  if (!userAgent) return 'Unknown device'
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Chrome\//.test(userAgent)
      ? 'Chrome'
      : /Firefox\//.test(userAgent)
        ? 'Firefox'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : 'Browser'
  const os = /Windows/.test(userAgent)
    ? 'Windows'
    : /Android/.test(userAgent)
      ? 'Android'
      : /iPhone|iPad/.test(userAgent)
        ? 'iOS'
        : /Mac OS/.test(userAgent)
          ? 'macOS'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : 'Unknown OS'
  return `${browser} on ${os}`
}

export const isMobileAgent = (userAgent: string | null) => !!userAgent && /Mobile|Android|iPhone/.test(userAgent)

/** Today's calendar date (YYYY-MM-DD) in the device's own timezone — never the UTC date, which is yesterday before 05:30 IST. */
export const todayIso = () => new Date().toLocaleDateString('en-CA')
