import { TrendingDown, TrendingUp } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/format'
import { Skeleton } from './Feedback'

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('surface', className)}>{children}</div>
}

export function CardHeader({
  title,
  description,
  action,
  className,
}: {
  title: string
  description?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3 px-5 pt-5 sm:px-6', className)}>
      <div>
        <h3 className="text-base font-semibold text-zinc-900 dark:text-white">{title}</h3>
        {description && <p className="mt-0.5 text-sm text-zinc-500 dark:text-zinc-400">{description}</p>}
      </div>
      {action}
    </div>
  )
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string
  description?: string
  actions?: ReactNode
  eyebrow?: ReactNode
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow && <div className="mb-2">{eyebrow}</div>}
        <h1 className="font-display text-[1.65rem] leading-tight font-bold tracking-tight text-zinc-900 sm:text-3xl dark:text-white">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm text-zinc-500 dark:text-zinc-400">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

interface StatCardProps {
  label: string
  value: string
  icon: ReactNode
  hint?: string
  change?: number | null
  accent?: 'wine' | 'gold' | 'emerald' | 'sky' | 'violet' | 'amber'
  loading?: boolean
}

const ACCENTS = {
  wine: 'from-wine-500 to-wine-700 shadow-wine-600/30',
  gold: 'from-gold-400 to-gold-600 shadow-gold-500/30',
  emerald: 'from-emerald-400 to-emerald-600 shadow-emerald-500/30',
  sky: 'from-sky-400 to-sky-600 shadow-sky-500/30',
  violet: 'from-violet-400 to-violet-600 shadow-violet-500/30',
  amber: 'from-amber-400 to-orange-500 shadow-amber-500/30',
}

export function StatCard({ label, value, icon, hint, change, accent = 'wine', loading }: StatCardProps) {
  return (
    <div className="surface group relative h-full overflow-hidden p-3.5 transition sm:p-5 duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-zinc-900/5">
      <div className="absolute -top-10 -right-10 size-32 rounded-full bg-gradient-to-br from-wine-500/0 to-wine-500/0 transition duration-500 group-hover:from-wine-500/5 group-hover:to-gold-400/10" />
      <div className="relative flex items-start justify-between gap-2 sm:gap-3">
        <div className="min-w-0 flex-1">
          <p className="pr-9 text-xs font-medium text-zinc-500 sm:pr-0 sm:text-sm dark:text-zinc-400">{label}</p>
          {loading ? (
            <Skeleton className="mt-2 h-8 w-32" />
          ) : (
            <p className="mt-1 truncate text-lg font-bold tracking-tight text-zinc-900 sm:mt-1.5 sm:text-2xl dark:text-white">{value}</p>
          )}
        </div>
        <div className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow-lg max-sm:absolute max-sm:top-0 max-sm:right-0 sm:size-11 sm:rounded-xl [&_svg]:size-4 sm:[&_svg]:size-5', ACCENTS[accent])}>
          {icon}
        </div>
      </div>
      <div className="relative mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] sm:mt-3 sm:text-xs">
        {loading ? (
          <Skeleton className="h-4 w-24" />
        ) : (
          <>
            {change !== undefined && change !== null && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-semibold',
                  change >= 0
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400'
                    : 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-400',
                )}
              >
                {change >= 0 ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
                {Math.abs(change).toFixed(1)}%
              </span>
            )}
            {hint && <span className="text-zinc-500 dark:text-zinc-400">{hint}</span>}
          </>
        )}
      </div>
    </div>
  )
}
