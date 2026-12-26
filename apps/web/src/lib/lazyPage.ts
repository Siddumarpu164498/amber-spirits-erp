import { lazy, type ComponentType } from 'react'

const RELOADED_AT = 'wsm-page-reload-at'
const RELOAD_COOLDOWN_MS = 30_000

/**
 * `lazy()` for pages. Each deploy renames the page bundles, so a tab opened before it asks for files that
 * no longer exist. Reloading picks up the new version at the same address; the cooldown prevents a reload
 * loop when the file is missing for another reason, and the error boundary takes over.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- same constraint as React.lazy
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() =>
    load().catch((error: unknown) => {
      const last = Number(sessionStorage.getItem(RELOADED_AT) ?? 0)
      if (!navigator.onLine || Date.now() - last < RELOAD_COOLDOWN_MS) throw error
      sessionStorage.setItem(RELOADED_AT, String(Date.now()))
      window.location.reload()
      // Keep the loading placeholder up until the reload happens.
      return new Promise<never>(() => {})
    }),
  )
}
