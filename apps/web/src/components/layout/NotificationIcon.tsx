import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react'
import { cn } from '@/lib/format'
import type { AppNotification } from '@/types'

const MAP = {
  info: { icon: Info, className: 'bg-sky-50 text-sky-600 dark:bg-sky-500/10 dark:text-sky-400' },
  success: { icon: CheckCircle2, className: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400' },
  warning: { icon: AlertTriangle, className: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400' },
  error: { icon: XCircle, className: 'bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400' },
}

export function NotificationIcon({ type }: { type: AppNotification['type'] }) {
  const { icon: Icon, className } = MAP[type] ?? MAP.info
  return (
    <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-full', className)}>
      <Icon className="size-4" />
    </span>
  )
}
