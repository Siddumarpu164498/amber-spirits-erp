import { Check } from 'lucide-react'
import { cn } from '@/lib/format'

export type RouteTimelineItem = {
  id: string
  label: string
  /** 0–1 position along the orange route bar */
  position: number
  detailLine: string
  statusLine: string
  /** green = on time / early, orange = delayed, gray = upcoming */
  tone: 'green' | 'orange' | 'gray'
  completed: boolean
  /** skipped = passed without stopping (Bitla-style) */
  state?: 'completed' | 'skipped' | 'upcoming'
}

type Props = {
  items: RouteTimelineItem[]
  className?: string
  title?: string
  /** panel = timeline strip above map (Bitla-style); overlay = floating on map */
  variant?: 'panel' | 'overlay'
  /** compact = shorter strip so the map stays large */
  density?: 'default' | 'compact'
  /** Colored trip progress strip (optional; Trackingo uses plain orange rail) */
  showTripStrip?: boolean
}

function NodeIcon({ item }: { item: RouteTimelineItem }) {
  const skipped = item.state === 'skipped'
  const upcoming = item.state === 'upcoming' || (!item.completed && !skipped)
  const fill = skipped
    ? 'bg-zinc-400'
    : upcoming
      ? 'bg-white ring-2 ring-zinc-300 shadow-sm dark:bg-zinc-800 dark:ring-zinc-600'
      : item.tone === 'orange'
        ? 'bg-orange-500'
        : 'bg-emerald-500'

  return (
    <span
      className={cn(
        'relative z-10 flex size-9 shrink-0 items-center justify-center rounded-full border-2 border-white shadow-[0_2px_6px_rgba(0,0,0,0.2)]',
        fill,
      )}
    >
      {item.completed || skipped ? (
        <Check className={cn('size-[18px] text-white', skipped && 'opacity-90')} strokeWidth={3} />
      ) : (
        <span className="size-2.5 rounded-full bg-zinc-400" />
      )}
    </span>
  )
}

function Callout({ item, placeAbove }: { item: RouteTimelineItem; placeAbove: boolean }) {
  const skipped = item.state === 'skipped'
  const hasSchedule = Boolean(item.statusLine)
  return (
    <div
      className={cn(
        'absolute z-20 w-[min(178px,42vw)] -translate-x-1/2 rounded-lg bg-white px-2.5 py-2 text-center shadow-[0_3px_14px_rgba(0,0,0,0.14)] ring-1 ring-zinc-200/80 dark:bg-zinc-900 dark:shadow-[0_3px_18px_rgba(0,0,0,0.45)] dark:ring-white/10',
        placeAbove ? 'bottom-[calc(100%+14px)]' : 'top-[calc(100%+14px)]',
      )}
    >
      <p className="text-[13px] font-bold leading-snug text-zinc-900 dark:text-zinc-100">{item.label}</p>
      {item.detailLine && !skipped ? (
        <p className="mt-1 text-[12px] font-medium leading-snug text-zinc-800 dark:text-zinc-300">{item.detailLine}</p>
      ) : null}
      {hasSchedule ? (
        <p
          className={cn(
            'mt-0.5 text-[12px] leading-snug',
            skipped
              ? 'font-semibold text-zinc-500'
              : item.tone === 'orange'
                ? 'font-semibold text-orange-600'
                : item.tone === 'green' && item.statusLine.includes('early')
                  ? 'text-emerald-700'
                  : 'text-zinc-600',
          )}
        >
          {item.statusLine}
        </p>
      ) : null}
      <span
        className={cn(
          'absolute left-1/2 size-2.5 -translate-x-1/2 rotate-45 bg-white ring-1 ring-zinc-200/80 dark:bg-zinc-900 dark:ring-white/10',
          placeAbove ? '-bottom-[5px]' : '-top-[5px]',
        )}
        aria-hidden
      />
    </div>
  )
}

export function RouteProgressTimeline({
  items,
  className,
  title = 'Main route stops',
  variant = 'panel',
  density = 'default',
  showTripStrip = false,
}: Props) {
  if (!items.length) return null

  const sorted = [...items].sort((a, b) => a.position - b.position)
  const minWidth = Math.max(960, sorted.length * 178)
  const lastCompleted = sorted
    .filter((i) => i.completed && i.state !== 'skipped')
    .reduce((max, i) => Math.max(max, i.position), 0)
  const progressPct = Math.min(100, Math.max(6, lastCompleted * 100))

  const trackHeight = density === 'compact' ? 168 : 196
  const railClass = 'h-2.5 rounded-full'

  const rootClass =
    variant === 'panel'
      ? 'shrink-0 border-b border-zinc-200 bg-[#fafafa] dark:border-white/10 dark:bg-zinc-900'
      : 'rounded-xl bg-white/95 shadow-lg ring-1 ring-zinc-200/80 backdrop-blur-sm dark:bg-zinc-900/95 dark:ring-white/10'

  return (
    <div className={cn(rootClass, className)}>
      {showTripStrip ? (
        <div className="flex h-1.5 w-full overflow-hidden" aria-hidden>
          <div className="h-full bg-sky-500" style={{ width: `${Math.min(22, progressPct * 0.25)}%` }} />
          <div className="h-full bg-orange-500" style={{ width: `${Math.max(8, progressPct * 0.55)}%` }} />
          <div className="h-full flex-1 bg-red-400/80" />
        </div>
      ) : null}
      {title ? (
        <p
          className={cn(
            'px-4 font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400',
            density === 'compact' ? 'py-1.5 text-[10px]' : 'py-2 text-[11px]',
          )}
        >
          {title}
        </p>
      ) : null}
      <div
        className={cn(
          'overflow-x-auto overscroll-x-contain px-2 pb-3',
          'scrollbar-thin scrollbar-thumb-zinc-300',
        )}
      >
        <div className="relative mx-3" style={{ minWidth, height: trackHeight }}>
          <div
            className={cn('absolute left-0 right-0 top-1/2 -translate-y-1/2 bg-zinc-200/90 dark:bg-zinc-700', railClass)}
            aria-hidden
          />
          <div
            className={cn('absolute left-0 top-1/2 -translate-y-1/2 bg-[#f97316] transition-[width] duration-500', railClass)}
            style={{ width: `${progressPct}%` }}
            aria-hidden
          />
          {sorted.map((item, index) => {
            const leftPct = `${Math.max(2, Math.min(98, item.position * 100))}%`
            const above = index % 2 === 1
            return (
              <div
                key={item.id}
                className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                style={{ left: leftPct }}
              >
                <div className="relative flex flex-col items-center">
                  {above ? <Callout item={item} placeAbove /> : null}
                  <NodeIcon item={item} />
                  {!above ? <Callout item={item} placeAbove={false} /> : null}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}