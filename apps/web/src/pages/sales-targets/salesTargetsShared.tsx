import type { ReactNode } from 'react'
import { Select } from '@/components/ui/Field'
import type { BadgeTone } from '@/components/ui/Feedback'
import { cn, formatNumber } from '@/lib/format'
import type { SalesTargetRegion, VisitStatus } from '@/types/sales-targets'

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

export interface Period {
  year: number
  month: number
}

/** Local calendar date as YYYY-MM-DD (not UTC, so late-evening IST stays on the right day). */
export function localIso(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export const currentPeriod = (): Period => {
  const now = new Date()
  return { year: now.getFullYear(), month: now.getMonth() + 1 }
}

export const periodToInput = (p: Period) => `${p.year}-${String(p.month).padStart(2, '0')}`

export function inputToPeriod(value: string): Period | null {
  const match = /^(\d{4})-(\d{2})$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  return month >= 1 && month <= 12 ? { year, month } : null
}

export const previousPeriod = (p: Period): Period => (p.month === 1 ? { year: p.year - 1, month: 12 } : { year: p.year, month: p.month - 1 })

export const periodLabel = (p: Period) => `${MONTH_NAMES[p.month - 1]} ${p.year}`

export function monthBounds(p: Period) {
  const last = new Date(p.year, p.month, 0).getDate()
  const mm = String(p.month).padStart(2, '0')
  return { from: `${p.year}-${mm}-01`, to: `${p.year}-${mm}-${String(last).padStart(2, '0')}` }
}

export const formatCases = (value: number | null | undefined) => `${formatNumber(value ?? 0)}`

/** Red below 80 %, amber 80–99 %, green from 100 %. */
export function achievementTone(pct: number): 'danger' | 'warning' | 'success' {
  if (pct >= 100) return 'success'
  if (pct >= 80) return 'warning'
  return 'danger'
}

const BAR_COLORS = { danger: 'bg-red-500', warning: 'bg-amber-500', success: 'bg-emerald-500' }
const TEXT_COLORS = {
  danger: 'text-red-600 dark:text-red-400',
  warning: 'text-amber-600 dark:text-amber-400',
  success: 'text-emerald-600 dark:text-emerald-400',
}
export const CHART_COLORS = { danger: '#ef4444', warning: '#f59e0b', success: '#10b981' }

export function AchievementBar({ pct, className }: { pct: number; className?: string }) {
  const tone = achievementTone(pct)
  return (
    <div className={cn('flex min-w-[7rem] items-center gap-2', className)}>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={cn('h-full rounded-full transition-all', BAR_COLORS[tone])} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
      </div>
      <span className={cn('w-12 text-right text-xs font-semibold tabular-nums', TEXT_COLORS[tone])}>{pct.toFixed(1)}%</span>
    </div>
  )
}

export const VISIT_TONES: Record<VisitStatus, BadgeTone> = {
  planned: 'info',
  visited: 'success',
  missed: 'danger',
  cancelled: 'neutral',
}

/** Depot picker grouped by government region. */
export function DepotSelect({
  regions,
  value,
  onChange,
  label,
  placeholder = 'Select depot',
  required,
  error,
  wrapperClassName,
  allowAll,
}: {
  regions: SalesTargetRegion[]
  value: string
  onChange: (value: string) => void
  label?: string
  placeholder?: string
  required?: boolean
  error?: string
  wrapperClassName?: string
  allowAll?: boolean
}) {
  return (
    <Select
      label={label}
      aria-label={label ? undefined : 'Depot'}
      required={required}
      error={error}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      wrapperClassName={wrapperClassName}
    >
      <option value="">{allowAll ? 'All depots' : placeholder}</option>
      {regions.map((region) => (
        <optgroup key={region.id} label={region.name}>
          {region.depots.map((depot) => (
            <option key={depot.id} value={depot.id}>{depot.name}</option>
          ))}
        </optgroup>
      ))}
    </Select>
  )
}

export function FormError({ children }: { children: ReactNode }) {
  if (!children) return null
  return <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2 dark:bg-red-500/10 dark:text-red-300">{children}</p>
}
