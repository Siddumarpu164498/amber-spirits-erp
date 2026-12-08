import type { ReactNode } from 'react'
import { Skeleton, type BadgeTone } from '@/components/ui/Feedback'
import { cn } from '@/lib/format'

const TILE_TONES = {
  wine: 'bg-wine-50 text-wine-700 dark:bg-wine-500/10 dark:text-wine-300',
  gold: 'bg-gold-100 text-gold-600 dark:bg-gold-500/10 dark:text-gold-300',
  emerald: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  sky: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  red: 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  violet: 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300',
}

export type TileTone = keyof typeof TILE_TONES

/** Compact KPI tile used in module headers (matches the Branch Management summary tiles). */
export function MiniStat({
  label,
  value,
  icon,
  hint,
  tone = 'wine',
  loading,
  onClick,
  active,
}: {
  label: string
  value: ReactNode
  icon: ReactNode
  hint?: ReactNode
  tone?: TileTone
  loading?: boolean
  onClick?: () => void
  active?: boolean
}) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={cn(
        'surface flex w-full items-center gap-2.5 p-3 text-left transition sm:gap-3 sm:p-4',
        onClick && 'hover:-translate-y-0.5 hover:shadow-lg hover:shadow-zinc-900/5',
        active && 'ring-2 ring-wine-500',
      )}
    >
      <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl sm:size-10 [&_svg]:size-4 sm:[&_svg]:size-5', TILE_TONES[tone])}>{icon}</span>
      <div className="min-w-0">
        <p className="text-xs leading-tight text-zinc-500 sm:truncate dark:text-zinc-400">{label}</p>
        {loading ? <Skeleton className="mt-1 h-5 w-16" /> : <p className="truncate text-base font-bold text-zinc-900 sm:text-lg dark:text-white">{value}</p>}
        {hint && !loading && <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">{hint}</p>}
      </div>
    </Tag>
  )
}

/** Badge tone for the status values used across modules. */
export function toneFor(status: string | null | undefined): BadgeTone {
  switch (status) {
    case 'active': case 'completed': case 'paid': case 'cleared': case 'approved': case 'verified': case 'received':
    case 'present': case 'published': case 'recorded': case 'imported': case 'in_stock': case 'success': case 'closed_ok':
    case 'resolved':
      return 'success'
    case 'pending': case 'partial': case 'partially_paid': case 'partially_received': case 'deposited': case 'draft':
    case 'scheduled': case 'in_progress': case 'ordered': case 'validated': case 'late': case 'half_day': case 'on_leave':
    case 'maintenance': case 'low': case 'acknowledged': case 'open':
      return 'warning'
    case 'void': case 'cancelled': case 'bounced': case 'rejected': case 'failed': case 'absent': case 'inactive':
    case 'unpaid': case 'overdue': case 'out_of_stock': case 'terminated': case 'unpublished':
      return 'danger'
    case 'returned': case 'partially_returned': case 'new': case 'on_trip': case 'in_transit': case 'sent':
    case 'dispatched':
      return 'info'
    default:
      return 'neutral'
  }
}

export const humanize = (value: string | null | undefined) =>
  value ? value.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '—'
