import { DAY_KEYS, type DayKey } from './base'
import type { BranchHours, DayHours } from './types'

/** Split plain CMS text into paragraphs on blank lines. Never interpret HTML. */
export function paragraphs(text: string | null | undefined): string[] {
  if (!text?.trim()) return []
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
}

export function formatVolume(ml: number | null | undefined, unit?: string | null): string | null {
  if (ml == null && !unit) return null
  if (ml != null && ml >= 1000) {
    const litres = ml / 1000
    return `${Number.isInteger(litres) ? litres : litres.toFixed(2)} L`
  }
  if (ml != null) return `${ml} ml`
  return unit ?? null
}

export function formatAbv(value: number | null | undefined): string | null {
  if (value == null) return null
  return `${value}% ABV`
}

export function addressLines(parts: {
  address_line?: string | null
  city?: string | null
  state?: string | null
  postal_code?: string | null
}): string[] {
  const line1 = parts.address_line?.trim()
  const line2 = [parts.city, parts.state, parts.postal_code].filter(Boolean).join(', ')
  return [line1, line2].filter(Boolean) as string[]
}

export function directionsUrl(branch: {
  map_url?: string | null
  latitude?: number | null
  longitude?: number | null
  address_line?: string | null
  city?: string | null
}): string | null {
  if (branch.map_url) return branch.map_url
  if (branch.latitude != null && branch.longitude != null) {
    return `https://www.google.com/maps/dir/?api=1&destination=${branch.latitude},${branch.longitude}`
  }
  const q = [branch.address_line, branch.city].filter(Boolean).join(', ')
  return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : null
}

function weekdayKey(timezone: string, date = new Date()): DayKey {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' }).format(date)
  const map: Record<string, DayKey> = {
    Mon: 'mon',
    Tue: 'tue',
    Wed: 'wed',
    Thu: 'thu',
    Fri: 'fri',
    Sat: 'sat',
    Sun: 'sun',
  }
  return map[weekday] ?? 'mon'
}

/** Local HH:mm minutes-from-midnight in the business timezone. */
function minutesNow(timezone: string, date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0)
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0)
  return hour * 60 + minute
}

function parseHm(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

export function todayYmd(timezone: string, date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    date,
  )
}

export type OpenStatus = { open: boolean; label: string; today: DayHours | null }

export function branchOpenStatus(
  hours: BranchHours,
  timezone: string,
  specialClosures: { date: string; reason: string }[] = [],
  now = new Date(),
): OpenStatus {
  const today = todayYmd(timezone, now)
  const closure = specialClosures.find((c) => c.date === today)
  if (closure) {
    return { open: false, label: closure.reason ? `Closed — ${closure.reason}` : 'Closed today', today: null }
  }
  if (!hours) return { open: false, label: 'Hours unavailable', today: null }

  const key = weekdayKey(timezone, now)
  const todayHours = hours[key] ?? null
  if (!todayHours || todayHours.closed) {
    return { open: false, label: 'Closed today', today: todayHours }
  }

  const openAt = parseHm(todayHours.open)
  const closeAt = parseHm(todayHours.close)
  if (openAt == null || closeAt == null) {
    return { open: false, label: 'Hours unavailable', today: todayHours }
  }

  const current = minutesNow(timezone, now)
  const open = current >= openAt && current < closeAt
  return {
    open,
    label: open ? `Open · closes ${todayHours.close}` : `Closed · opens ${todayHours.open}`,
    today: todayHours,
  }
}

export function orderedHours(hours: BranchHours): { key: DayKey; hours: DayHours | undefined }[] {
  return DAY_KEYS.map((key) => ({ key, hours: hours?.[key] }))
}

export function displayName(branding: { site_name?: string | null } | null | undefined): string {
  const name = branding?.site_name?.trim()
  return name || 'Amber Spirits'
}

/** Safe internal or external href from CMS link_url. */
export function resolveCmsLink(link: string | null | undefined, siteBase: string): string | null {
  if (!link) return null
  if (link.startsWith('http://') || link.startsWith('https://')) return link
  if (link.startsWith('/')) {
    if (link.startsWith(siteBase)) return link
    return `${siteBase}${link}`
  }
  return null
}
