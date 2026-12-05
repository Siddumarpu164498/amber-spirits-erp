/**
 * Remembers the last portal and username used on this device (never the password), so returning
 * users skip choosing a portal and retyping their username. Storage can be unavailable
 * (private mode, blocked site data); every access is guarded.
 */
const KEY = 'amber:last-login'

export interface LastLogin {
  portalSlug: string
  identifier: string
}

export function readLastLogin(): LastLogin | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<LastLogin>
    return value.portalSlug && value.identifier ? { portalSlug: value.portalSlug, identifier: value.identifier } : null
  } catch {
    return null
  }
}

export function saveLastLogin(value: LastLogin) {
  try {
    localStorage.setItem(KEY, JSON.stringify(value))
  } catch {
    /* storage unavailable — nothing to remember */
  }
}

export function forgetLastLogin() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}
