import type { DayHours, OperatingHours, Weekday } from '@/types'
import type { PageKey, PageStatus } from '@/types/website'
import type { BadgeTone } from '@/components/ui/Feedback'

export const DAYS: { key: Weekday; label: string }[] = [
  { key: 'mon', label: 'Monday' },
  { key: 'tue', label: 'Tuesday' },
  { key: 'wed', label: 'Wednesday' },
  { key: 'thu', label: 'Thursday' },
  { key: 'fri', label: 'Friday' },
  { key: 'sat', label: 'Saturday' },
  { key: 'sun', label: 'Sunday' },
]

export const PAGE_ORDER: PageKey[] = [
  'branding',
  'home',
  'about',
  'contact',
  'store_info',
  'terms',
  'privacy',
  'legal',
]

export const PAGE_PREVIEW_PATH: Record<PageKey, string> = {
  branding: '/site?preview=1',
  home: '/site?preview=1',
  about: '/site/about?preview=1',
  contact: '/site/contact?preview=1',
  store_info: '/site/store-info?preview=1',
  terms: '/site/terms?preview=1',
  privacy: '/site/privacy?preview=1',
  legal: '/site/legal?preview=1',
}

export const PRODUCT_TYPE_OPTIONS = [
  'wine',
  'beer',
  'spirits',
  'liqueur',
  'ready_to_drink',
  'non_alcoholic',
  'accessory',
  'other',
] as const

export function defaultHours(): OperatingHours {
  return Object.fromEntries(DAYS.map(({ key }) => [key, { closed: false, open: '10:00', close: '22:00' }])) as OperatingHours
}

export function normalizeHours(source?: Partial<OperatingHours> | null): OperatingHours {
  const base = defaultHours()
  if (!source) return base
  for (const { key } of DAYS) {
    const day = source[key]
    if (day) base[key] = { closed: !!day.closed, open: day.open || '10:00', close: day.close || '22:00' }
  }
  return base
}

export function formatDayHours(day: DayHours | undefined) {
  if (!day) return 'Not set'
  return day.closed ? 'Closed' : `${day.open} – ${day.close}`
}

export function pageStatusLabel(status: PageStatus, hasUnpublished: boolean) {
  if (hasUnpublished && status === 'published') return 'Unsaved changes'
  if (status === 'published') return 'Published'
  if (status === 'unpublished') return 'Unpublished'
  return 'Draft'
}

export function pageStatusTone(status: PageStatus, hasUnpublished: boolean): BadgeTone {
  if (hasUnpublished && status === 'published') return 'warning'
  if (status === 'published') return 'success'
  if (status === 'unpublished') return 'danger'
  return 'warning'
}

export function toNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

export function openExternal(path: string) {
  window.open(path, '_blank', 'noopener,noreferrer')
}
