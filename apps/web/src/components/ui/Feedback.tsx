import { AlertTriangle, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/format'
import { Button } from './Button'

type Tone = 'neutral' | 'wine' | 'success' | 'warning' | 'danger' | 'info' | 'gold'
export type BadgeTone = Tone

const TONES: Record<Tone, string> = {
  neutral: 'bg-zinc-100 text-zinc-700 ring-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:ring-zinc-700',
  wine: 'bg-wine-50 text-wine-700 ring-wine-200 dark:bg-wine-500/10 dark:text-wine-300 dark:ring-wine-500/20',
  success: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/20',
  warning: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/20',
  danger: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-500/20',
  info: 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:ring-sky-500/20',
  gold: 'bg-gold-100 text-gold-600 ring-gold-200 dark:bg-gold-500/10 dark:text-gold-300 dark:ring-gold-500/20',
}

export function Badge({ tone = 'neutral', children, dot, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset', TONES[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  )
}

export const statusTone = (status: string): Tone =>
  ({ active: 'success', inactive: 'warning', closed: 'danger' } as Record<string, Tone>)[status] ?? 'neutral'

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'animate-shimmer rounded-lg bg-[linear-gradient(90deg,var(--color-zinc-100)_0%,var(--color-zinc-200)_50%,var(--color-zinc-100)_100%)] bg-[length:800px_100%]',
        'dark:bg-[linear-gradient(90deg,var(--color-zinc-800)_0%,var(--color-zinc-700)_50%,var(--color-zinc-800)_100%)]',
        className,
      )}
    />
  )
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon: ReactNode
  title: string
  description?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      <div className="relative mb-5">
        <div className="absolute inset-0 scale-150 rounded-full bg-wine-500/10 blur-2xl" />
        <div className="relative flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-wine-50 to-gold-100 text-wine-700 ring-1 ring-wine-100 dark:from-wine-500/15 dark:to-gold-500/10 dark:text-wine-300 dark:ring-white/10 [&_svg]:size-6">
          {icon}
        </div>
      </div>
      <h3 className="text-base font-semibold text-zinc-900 dark:text-white">{title}</h3>
      {description && <p className="mt-1.5 max-w-sm text-sm text-zinc-500 dark:text-zinc-400">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <EmptyState
      icon={<AlertTriangle />}
      title="Couldn't load this data"
      description={message}
      action={
        onRetry && (
          <Button variant="outline" icon={<RefreshCw className="size-4" />} onClick={onRetry}>
            Try again
          </Button>
        )
      }
    />
  )
}
