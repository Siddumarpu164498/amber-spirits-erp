import { AlertCircle, Check, Clock, Loader2, MapPin, Route, Truck } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Feedback'
import { cn } from '@/lib/format'
import { errorMessage } from '@/lib/api'
import { fetchRouteTimelineStops } from '@/lib/route-timeline/fetchRouteTimelineStops'
import type { RouteTimelineResult, RouteTimelineStop } from '@/lib/route-timeline/types'

export type RouteTimelineProps = {
  className?: string
  defaultSource?: string
  defaultDestination?: string
  showInputs?: boolean
  preferBackend?: boolean
  title?: string
  onRouteResolved?: (result: RouteTimelineResult) => void
  /** Hide the large empty-state area before a route is loaded (use when map is below). */
  hideEmptyPlaceholder?: boolean
}

function stopNode(stop: RouteTimelineStop) {
  if (stop.status === 'passed' || stop.status === 'on_schedule') {
    return (
      <span className="flex size-9 items-center justify-center rounded-full border-[3px] border-zinc-200 bg-white shadow-sm dark:border-zinc-600 dark:bg-zinc-800">
        <span className="flex size-7 items-center justify-center rounded-full bg-emerald-600">
          <Check className="size-4 text-white" strokeWidth={3} />
        </span>
      </span>
    )
  }
  if (stop.status === 'delayed') {
    return (
      <span className="flex size-9 items-center justify-center rounded-full border-[3px] border-zinc-200 bg-white shadow-sm dark:border-zinc-600 dark:bg-zinc-800">
        <span className="flex size-7 items-center justify-center rounded-full bg-amber-500">
          <Check className="size-4 text-white" strokeWidth={3} />
        </span>
      </span>
    )
  }
  return (
    <span className="flex size-9 items-center justify-center rounded-full border-[3px] border-zinc-200 bg-white shadow-sm dark:border-zinc-600 dark:bg-zinc-800">
      <Clock className="size-4 text-zinc-400 dark:text-zinc-500" strokeWidth={2} />
    </span>
  )
}

const SLOT_PX = 216
const TRACK_PAD_X = 52
const TRACK_HEIGHT = 228

function stopCardLines(stop: RouteTimelineStop) {
  const km = Math.round(stop.distanceKm)
  const parts = stop.statusText.split('•').map((p) => p.trim()).filter(Boolean)
  if (stop.status === 'passed') {
    return { primary: 'Departed', secondary: `${km} km · start` }
  }
  const est =
    parts.find((p) => p.startsWith('Est.')) ?? (stop.estTimeLabel ? `Est. ${stop.estTimeLabel}` : parts[0] ?? '')
  const schedule = parts.find((p) => p.toLowerCase().includes('schedule')) ?? 'On schedule'
  return { primary: `${est} · ${schedule}`, secondary: `${km} km from start` }
}

function StopCard({ stop, above }: { stop: RouteTimelineStop; above: boolean }) {
  const { primary, secondary } = stopCardLines(stop)
  return (
    <div
      className={cn(
        'pointer-events-auto absolute z-20 w-[200px] max-w-[85vw] -translate-x-1/2 rounded-lg border border-zinc-200 bg-white px-3 py-2.5 text-center shadow-[0_4px_14px_rgba(0,0,0,0.12)] dark:border-white/10 dark:bg-zinc-900 dark:shadow-[0_4px_20px_rgba(0,0,0,0.45)]',
        above ? 'bottom-[calc(100%+16px)]' : 'top-[calc(100%+16px)]',
      )}
    >
      <p className="text-[15px] font-bold leading-tight text-zinc-900 dark:text-zinc-100">{stop.name}</p>
      <p className="mt-1.5 text-[12px] font-medium leading-snug text-zinc-700 dark:text-zinc-300">{primary}</p>
      <p className="mt-0.5 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">{secondary}</p>
      <span
        className={cn(
          'absolute left-1/2 size-2.5 -translate-x-1/2 rotate-45 border border-zinc-200 bg-white dark:border-white/10 dark:bg-zinc-900',
          above ? '-bottom-[5px] border-t-0 border-l-0' : '-top-[5px] border-b-0 border-r-0',
        )}
        aria-hidden
      />
    </div>
  )
}

function VehicleTruckMarker({
  leftPx,
  kmFromStart,
}: {
  leftPx: number
  kmFromStart: number
}) {
  return (
    <div
      className="absolute top-1/2 z-30"
      style={{ left: leftPx, transform: 'translate(-50%, -50%)' }}
      aria-label={`Vehicle on route, ${kmFromStart} km from start`}
    >
      <div className="relative flex flex-col items-center">
        <div className="mb-1 rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[10px] font-medium text-zinc-600 shadow-md dark:border-white/15 dark:bg-zinc-900 dark:text-zinc-300">
          {kmFromStart} km from start
        </div>
        <span
          className="flex size-11 items-center justify-center rounded-full border-[3px] border-white bg-[#c41e3a] shadow-[0_3px_12px_rgba(0,0,0,0.25)] ring-2 ring-[#f59e0b]/50"
        >
          <Truck className="size-5 text-white" strokeWidth={2.25} aria-hidden />
        </span>
      </div>
    </div>
  )
}

function TimelineTrack({ stops }: { stops: RouteTimelineStop[] }) {
  const sorted = useMemo(() => [...stops].sort((a, b) => a.position - b.position), [stops])
  const trackWidth = TRACK_PAD_X * 2 + Math.max(0, sorted.length - 1) * SLOT_PX

  const lastPassedIdx = useMemo(() => {
    let idx = 0
    sorted.forEach((s, i) => {
      if (s.status === 'passed') idx = i
    })
    return idx
  }, [sorted])

  const progressPct =
    sorted.length <= 1 ? 100 : ((lastPassedIdx + 0.55) / (sorted.length - 1)) * 100

  const railLength = Math.max(0, trackWidth - TRACK_PAD_X * 2)
  const truckLeftPx = TRACK_PAD_X + railLength * (progressPct / 100)
  const from = sorted[lastPassedIdx]?.distanceKm ?? 0
  const to = sorted[Math.min(lastPassedIdx + 1, sorted.length - 1)]?.distanceKm ?? from
  const truckKm = Math.round(from + Math.max(0, to - from) * 0.32)

  return (
    <div className="overflow-x-auto overflow-y-visible overscroll-x-contain px-2 pb-3 pt-1 [scrollbar-width:thin]">
      <div
        className="relative"
        style={{ width: trackWidth, height: TRACK_HEIGHT, minWidth: '100%' }}
      >
        <div
          className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-zinc-200 dark:bg-zinc-700"
          style={{ left: TRACK_PAD_X, right: TRACK_PAD_X }}
          aria-hidden
        />
        <div
          className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-[#f59e0b]"
          style={{
            left: TRACK_PAD_X,
            width: `calc((100% - ${TRACK_PAD_X * 2}px) * ${progressPct / 100})`,
          }}
          aria-hidden
        />
        <VehicleTruckMarker leftPx={truckLeftPx} kmFromStart={truckKm} />
        {sorted.map((stop, index) => {
          const leftPx = TRACK_PAD_X + index * SLOT_PX
          const above = index % 2 === 1
          return (
            <div
              key={`${stop.id}-${index}`}
              className="absolute top-1/2 z-10 -translate-y-1/2"
              style={{ left: leftPx, transform: 'translate(-50%, -50%)' }}
            >
              <div className="relative flex w-0 flex-col items-center">
                {above ? <StopCard stop={stop} above /> : null}
                {stopNode(stop)}
                {!above ? <StopCard stop={stop} above={false} /> : null}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function TimelineSkeleton() {
  return (
    <div className="px-4 py-3">
      <div className="flex gap-3 overflow-hidden">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-24 w-40 shrink-0 rounded-lg" />
        ))}
      </div>
      <Skeleton className="mt-4 h-1.5 w-full rounded-full" />
    </div>
  )
}

export function RouteTimeline({
  className,
  defaultSource = '',
  defaultDestination = '',
  showInputs = true,
  preferBackend = true,
  title = 'Route timeline',
  onRouteResolved,
  hideEmptyPlaceholder = false,
}: RouteTimelineProps) {
  const [source, setSource] = useState(defaultSource)
  const [destination, setDestination] = useState(defaultDestination)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<RouteTimelineResult | null>(null)

  const showRoute = useCallback(async () => {
    const s = source.trim()
    const d = destination.trim()
    if (!s || !d) {
      setError('Enter both source and destination.')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const data = await fetchRouteTimelineStops(s, d, { preferBackend })
      setResult(data)
      onRouteResolved?.(data)
    } catch (e) {
      setResult(null)
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [source, destination, preferBackend, onRouteResolved])

  return (
    <section
      className={cn(
        'rounded-2xl border border-zinc-200 bg-[#fafafa] shadow-sm dark:border-white/10 dark:bg-zinc-900 dark:shadow-none',
        className,
      )}
    >
      {showInputs ? (
        <div className="flex flex-col gap-3 border-b border-zinc-200 bg-white px-4 py-3 sm:flex-row sm:items-end dark:border-white/10 dark:bg-zinc-900/80">
          <label className="min-w-0 flex-1 text-sm">
            <span className="mb-1 flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
              <MapPin className="size-4 text-emerald-600" />
              Source
            </span>
            <input
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="e.g. Hyderabad"
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm text-zinc-900 outline-none ring-brand-600/15 focus:border-brand-700 focus:bg-white focus:ring-2 dark:border-white/10 dark:bg-white/5 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-wine-400 dark:focus:bg-zinc-900 dark:focus:ring-wine-500/20"
            />
          </label>
          <label className="min-w-0 flex-1 text-sm">
            <span className="mb-1 flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
              <MapPin className="size-4 text-red-600" />
              Destination
            </span>
            <input
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="e.g. Srikakulam"
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-sm text-zinc-900 outline-none ring-brand-600/15 focus:border-brand-700 focus:bg-white focus:ring-2 dark:border-white/10 dark:bg-white/5 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-wine-400 dark:focus:bg-zinc-900 dark:focus:ring-wine-500/20"
            />
          </label>
          <Button
            type="button"
            className="shrink-0 sm:mb-0.5"
            icon={loading ? <Loader2 className="size-4 animate-spin" /> : <Route className="size-4" />}
            loading={loading}
            onClick={() => void showRoute()}
          >
            Show route
          </Button>
        </div>
      ) : null}

      {error ? (
        <p className="flex items-center gap-2 px-4 py-3 text-sm text-red-700 dark:text-red-400">
          <AlertCircle className="size-4 shrink-0" />
          {error}
        </p>
      ) : null}

      {loading || result ? (
        <div className="shrink-0 overflow-visible px-1 pt-1">
          {title ? (
            <h3 className="px-4 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              {title}
            </h3>
          ) : null}
          {loading ? (
            <TimelineSkeleton />
          ) : result ? (
            <>
              <p className="px-4 pb-1 text-xs text-zinc-600 dark:text-zinc-400">
                {result.sourceLabel} → {result.destinationLabel}
                {result.totalDistanceKm ? ` · ${result.totalDistanceKm} km` : ''}
                {result.totalDurationMin != null ? ` · ~${result.totalDurationMin} min drive` : ''}
              </p>
              <TimelineTrack stops={result.stops} />
            </>
          ) : null}
        </div>
      ) : hideEmptyPlaceholder ? null : (
        <p className="px-4 py-6 text-center text-sm text-zinc-500 dark:text-zinc-400">
          Enter cities and tap <strong>Show route</strong> to load stops along the highway.
        </p>
      )}
    </section>
  )
}