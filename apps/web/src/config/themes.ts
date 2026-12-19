/**
 * Accent themes. Each one re-points the brand colour scale (see `:root[data-accent]` in index.css).
 * `swatch` is only used to paint the picker dots; the real colours live in the stylesheet.
 */
export type AccentId = 'amber' | 'wine' | 'purple' | 'emerald' | 'blue' | 'ruby'

export interface AccentTheme {
  id: AccentId
  label: string
  swatch: string
}

export const ACCENTS: AccentTheme[] = [
  { id: 'amber', label: 'Amber Gold', swatch: '#d4af37' },
  { id: 'wine', label: 'Wine', swatch: '#b52f56' },
  { id: 'purple', label: 'Royal Purple', swatch: '#8b5cf6' },
  { id: 'emerald', label: 'Emerald Green', swatch: '#10b981' },
  { id: 'blue', label: 'Ocean Blue', swatch: '#3b82f6' },
  { id: 'ruby', label: 'Ruby Red', swatch: '#f43f5e' },
]

export const DEFAULT_ACCENT: AccentId = 'amber'
export const ACCENT_STORAGE_KEY = 'wsm-accent'

export const isAccent = (value: unknown): value is AccentId => ACCENTS.some((a) => a.id === value)
