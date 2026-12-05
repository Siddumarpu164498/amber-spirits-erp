/** Mount path for the public customer website. Empty when built with VITE_APP_MODE=site (served at /). */
export const SITE_BASE = import.meta.env.VITE_APP_MODE === 'site' ? '' : '/site'

/** Build an absolute site path, preserving preview mode when active. */
export function sitePath(path = '/', preview = false): string {
  const clean = path.startsWith('/') ? path : `/${path}`
  const absolute = `${SITE_BASE}${clean === '/' ? '' : clean}` || '/'
  return preview ? `${absolute}${absolute.includes('?') ? '&' : '?'}preview=1` : absolute
}

export const LEGAL_PATHS = new Set(['terms', 'privacy', 'legal'])

export const PRODUCT_TYPE_LABELS: Record<string, string> = {
  wine: 'Wine',
  beer: 'Beer',
  spirits: 'Spirits',
  liqueur: 'Liqueur',
  ready_to_drink: 'Ready to drink',
  non_alcoholic: 'Non-alcoholic',
  accessory: 'Accessory',
  other: 'Other',
}

export const PRODUCT_TYPES = Object.keys(PRODUCT_TYPE_LABELS)

export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type DayKey = (typeof DAY_KEYS)[number]

export const DAY_LABELS: Record<DayKey, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
}
