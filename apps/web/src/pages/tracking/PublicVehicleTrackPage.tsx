import {
  Clock,
  Copy,
  MapPin,
  Maximize2,
  Minimize2,
  Phone,
  Share2,
  ShieldAlert,
  Truck,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { ErrorState, Skeleton } from '@/components/ui/Feedback'
import { useToast } from '@/context/ToastContext'
import { errorMessage } from '@/lib/api'
import { formatDateTime, formatNumber } from '@/lib/format'
import { publicTrackingService } from '@/services/public-tracking.service'
import type { PublicTrackingPayload } from '@/types/public-tracking'
import { RouteProgressTimeline } from '@/components/tracking/RouteProgressTimeline'
import { fetchOsrmRouteWithMilestones } from '@/pages/vehicles/routeOsrm'
import { CustomerTrackMap } from './CustomerTrackMap'
import { CUSTOMER_STATUS_LABEL, CUSTOMER_STATUS_TONE, GPS_CONNECTION_TONE } from './customerTrackLabels'
import { buildTripStopsTimeline, milestonesToTimeline } from './buildRouteTimeline'
import type { RouteTimelineItem } from '@/components/tracking/RouteProgressTimeline'
import { useTrackCode } from './useTrackCode'
import { TrackingDisclaimer } from './TrackingDisclaimer'
import { TrackingCompletedScreen } from './TrackingCompletedScreen'

const POLL_MS = 12_000

function StarRow({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (n: number) => void
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-2">
      <span className="text-sm text-zinc-700">{label}</span>
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            aria-label={`${label} ${n} stars`}
            className={`size-8 rounded-lg text-sm font-semibold ${n <= value ? 'bg-amber-400 text-white' : 'bg-zinc-100 text-zinc-400'}`}
            onClick={() => onChange(n)}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  )
}

function FeedbackBlock({
  data,
  ratings,
  setRatings,
  feedbackSending,
  submitFeedback,
}: {
  data: PublicTrackingPayload
  ratings: {
    overall_rating: number
    vehicle_condition_rating: number
    driver_behaviour_rating: number
    delivery_experience_rating: number
    on_time_rating: number
    comments: string
  }
  setRatings: React.Dispatch<React.SetStateAction<typeof ratings>>
  feedbackSending: boolean
  submitFeedback: () => void
}) {
  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
      <h2 className="text-sm font-semibold text-zinc-800">Your feedback</h2>
      {data.feedback.already_submitted ? (
        <p className="mt-3 text-sm text-zinc-600">Thank you — you have already submitted feedback for this trip.</p>
      ) : data.feedback.allowed ? (
        <>
          <StarRow label="Overall service" value={ratings.overall_rating} onChange={(n) => setRatings((r) => ({ ...r, overall_rating: n }))} />
          <StarRow label="Vehicle condition" value={ratings.vehicle_condition_rating} onChange={(n) => setRatings((r) => ({ ...r, vehicle_condition_rating: n }))} />
          <StarRow label="Driver behaviour" value={ratings.driver_behaviour_rating} onChange={(n) => setRatings((r) => ({ ...r, driver_behaviour_rating: n }))} />
          <StarRow label="Delivery experience" value={ratings.delivery_experience_rating} onChange={(n) => setRatings((r) => ({ ...r, delivery_experience_rating: n }))} />
          <StarRow label="On-time delivery" value={ratings.on_time_rating} onChange={(n) => setRatings((r) => ({ ...r, on_time_rating: n }))} />
          <textarea
            className="mt-3 w-full rounded-xl border border-zinc-200 p-3 text-sm"
            rows={3}
            placeholder="Additional comments (optional)"
            value={ratings.comments}
            onChange={(e) => setRatings((r) => ({ ...r, comments: e.target.value }))}
          />
          <Button className="mt-3" loading={feedbackSending} onClick={() => void submitFeedback()}>
            Submit feedback
          </Button>
        </>
      ) : (
        <p className="mt-3 text-sm text-zinc-600">Feedback opens when the trip is active or after delivery.</p>
      )}
    </section>
  )
}

export function PublicVehicleTrackPage() {
  const code = useTrackCode()
  const { pathname } = useLocation()
  const trackingoLayout = pathname.includes('/customer/track_vehicle')
  const feedbackRef = useRef<HTMLDivElement>(null)
  const toast = useToast()
  const [data, setData] = useState<PublicTrackingPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [mapFull, setMapFull] = useState(false)
  const [lastPoll, setLastPoll] = useState<string | undefined>()

  const [ratings, setRatings] = useState({
    overall_rating: 5,
    vehicle_condition_rating: 5,
    driver_behaviour_rating: 5,
    delivery_experience_rating: 5,
    on_time_rating: 5,
    comments: '',
  })
  const [feedbackSending, setFeedbackSending] = useState(false)
  const [routeTimeline, setRouteTimeline] = useState<RouteTimelineItem[]>([])

  const load = useCallback(async () => {
    if (!code) {
      setLoading(false)
      setData(null)
      setError(null)
      return
    }
    try {
      const payload = await publicTrackingService.get(code)
      setData(payload)
      setLastPoll(payload.server_time)
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }, [code])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!data) {
      setRouteTimeline([])
      return
    }
    if (data.stops.length > 0) {
      setRouteTimeline(buildTripStopsTimeline(data))
      return
    }
    const slat = data.map.start_lat
    const slng = data.map.start_lng
    const dlat = data.map.destination_lat
    const dlng = data.map.destination_lng
    if (slat != null && slng != null && dlat != null && dlng != null) {
      let cancelled = false
      void fetchOsrmRouteWithMilestones(
        { lat: slat, lng: slng },
        { lat: dlat, lng: dlng },
        data.trip.start_location ?? 'Start',
        data.trip.destination ?? 'Destination',
      ).then((r) => {
        if (!cancelled) setRouteTimeline(milestonesToTimeline(r.milestones, 0.9))
      })
      return () => {
        cancelled = true
      }
    }
    setRouteTimeline(buildTripStopsTimeline(data))
  }, [data])

  const trackingLive =
    data != null && data.trip.customer_status !== 'completed' && data.trip.status !== 'completed'

  useEffect(() => {
    if (!code || !data || !trackingLive) return
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void publicTrackingService.poll(code, lastPoll).then((delta) => {
        setData((prev) => {
          if (!prev) return prev
          const travelled = [...prev.map.travelled, ...delta.travelled_delta]
          return {
            ...prev,
            trip: { ...prev.trip, customer_status: delta.customer_status, status: delta.trip_status },
            location: delta.location ?? prev.location,
            eta: delta.eta ?? prev.eta,
            map: { ...prev.map, travelled },
            alerts: [...delta.alerts, ...prev.alerts].slice(0, 30),
            server_time: delta.server_time,
          }
        })
        setLastPoll(delta.server_time)
      })
    }, POLL_MS)
    return () => window.clearInterval(id)
  }, [code, data, lastPoll, trackingLive])

  const shareUrl = useMemo(() => {
    if (typeof window === 'undefined') return ''
    if (trackingoLayout) return `${window.location.origin}/customer/track_vehicle?${code}`
    return `${window.location.origin}/track/${code}`
  }, [code, trackingoLayout])

  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Vehicle tracking', url: shareUrl })
        return
      } catch {
        /* fallback */
      }
    }
    await navigator.clipboard.writeText(shareUrl)
    toast.success('Link copied', 'Tracking link copied to clipboard.')
  }

  const whatsappShare = () => {
    const text = encodeURIComponent(`Track my delivery: ${shareUrl}`)
    window.open(`https://wa.me/?text=${text}`, '_blank', 'noopener,noreferrer')
  }

  const copyLink = async () => {
    await navigator.clipboard.writeText(shareUrl)
    toast.success('Copied', 'Tracking link copied.')
  }

  const submitFeedback = async () => {
    if (!code || !data?.feedback.allowed) return
    setFeedbackSending(true)
    try {
      await publicTrackingService.submitFeedback(code, ratings)
      setData((prev) => (prev ? { ...prev, feedback: { ...prev.feedback, already_submitted: true } } : prev))
      toast.success('Thank you', 'Your feedback has been recorded.')
    } catch (e) {
      toast.error('Could not submit', errorMessage(e))
    } finally {
      setFeedbackSending(false)
    }
  }

  if (!code && !loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 p-6">
        <ErrorState
          title="Missing tracking code"
          message="Open the full link shared with you (for example /customer/track_vehicle?ABCD12)."
        />
      </div>
    )
  }

  if (loading) {
    return (
      <div className={`bg-zinc-50 p-6 ${trackingoLayout ? 'flex h-[100dvh] flex-col gap-3' : 'min-h-screen'}`}>
        <Skeleton className={`h-14 rounded-xl ${trackingoLayout ? 'w-full' : 'mx-auto max-w-5xl rounded-2xl'}`} />
        <Skeleton className={`flex-1 rounded-xl ${trackingoLayout ? 'w-full' : 'mx-auto mt-6 h-96 max-w-5xl rounded-2xl'}`} />
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-50 p-6">
        <ErrorState title="Tracking unavailable" message={error ?? 'Invalid tracking code.'} onRetry={() => void load()} />
      </div>
    )
  }

  const status = data.trip.customer_status

  const scrollToFeedback = () => {
    feedbackRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  if (trackingoLayout) {
    return (
      <div className="flex h-[100dvh] flex-col overflow-hidden bg-zinc-100 text-zinc-900">
        <header className="shrink-0 border-b border-zinc-200 bg-white px-3 py-2.5 sm:px-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              {data.company.logo_url ? (
                <img src={data.company.logo_url} alt="" className="size-9 shrink-0 rounded-lg object-contain" />
              ) : (
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-zinc-100">
                  <Truck className="size-5 text-zinc-600" />
                </div>
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-zinc-900">
                  {data.trip.start_location ?? 'Trip'} → {data.trip.destination ?? 'Destination'}
                </p>
                <p className="truncate text-xs text-zinc-600">
                  {data.vehicle.registration_number}
                  {data.driver.name ? ` · ${data.driver.name}` : ''}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button variant="ghost" size="sm" className="h-8 px-2" onClick={() => void share()}>
                <Share2 className="size-4" />
              </Button>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${CUSTOMER_STATUS_TONE[status]}`}>
              {CUSTOMER_STATUS_LABEL[status]}
            </span>
            {data.location?.connection ? (
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${GPS_CONNECTION_TONE[data.location.connection]}`}>
                {data.location.label}
              </span>
            ) : null}
            {data.eta.available && data.eta.eta_minutes != null ? (
              <span className="text-xs text-zinc-600">ETA ~{data.eta.eta_minutes} min</span>
            ) : null}
          </div>
        </header>

        <TrackingDisclaimer />

        {!trackingLive ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <TrackingCompletedScreen data={data} onFeedback={scrollToFeedback} />
            <div ref={feedbackRef} className="mx-auto max-w-lg px-4 pb-8">
              <FeedbackBlock
                data={data}
                ratings={ratings}
                setRatings={setRatings}
                feedbackSending={feedbackSending}
                submitFeedback={() => void submitFeedback()}
              />
            </div>
          </div>
        ) : (
          <>
            {routeTimeline.length > 0 ? (
              <div className="shrink-0 border-b border-zinc-200 bg-white shadow-sm">
                <RouteProgressTimeline variant="panel" density="compact" items={routeTimeline} title="Route progress" />
              </div>
            ) : null}
            <div className="relative min-h-0 flex-1">
              <CustomerTrackMap data={data} immersive fullScreen={mapFull} />
              {'speed_kmh' in (data.location ?? {}) && data.location?.speed_kmh != null ? (
                <div
                  className="pointer-events-none absolute bottom-6 left-3 z-[1000] flex size-[4.5rem] items-center justify-center rounded-full border-[3px] border-[#c41e3a]/40 bg-white/95 shadow-lg sm:left-4"
                  aria-label={`Speed ${data.location.speed_kmh} km/h`}
                >
                  <div className="text-center leading-tight">
                    <p className="text-base font-bold text-zinc-900">{formatNumber(data.location.speed_kmh)}</p>
                    <p className="text-[9px] font-medium uppercase tracking-wide text-zinc-500">km/h</p>
                  </div>
                </div>
              ) : null}
              <button
                type="button"
                className="absolute bottom-6 right-3 z-[1000] rounded-lg bg-white/95 px-2.5 py-1.5 text-xs font-semibold text-zinc-700 shadow ring-1 ring-zinc-200"
                onClick={() => setMapFull((v) => !v)}
              >
                {mapFull ? 'Exit full screen' : 'Full screen'}
              </button>
            </div>
            <div ref={feedbackRef} className="max-h-36 shrink-0 overflow-y-auto border-t border-zinc-200 bg-zinc-50 px-3 py-2 sm:px-4">
              <FeedbackBlock
                data={data}
                ratings={ratings}
                setRatings={setRatings}
                feedbackSending={feedbackSending}
                submitFeedback={() => void submitFeedback()}
              />
            </div>
          </>
        )}

        <footer className="shrink-0 border-t border-zinc-200 bg-white py-2 text-center text-[11px] text-zinc-500">
          Powered by {data.company.name}
        </footer>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-4">
          <div className="flex items-center gap-3">
            {data.company.logo_url ? (
              <img src={data.company.logo_url} alt="" className="size-11 rounded-xl object-contain" />
            ) : (
              <div className="flex size-11 items-center justify-center rounded-xl bg-zinc-100">
                <Truck className="size-6 text-zinc-600" />
              </div>
            )}
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Vehicle tracking</p>
              <h1 className="text-lg font-semibold text-zinc-900">{data.company.name}</h1>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {(data.company.support_phone || data.company.support_email) && (
              <a
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                href={
                  data.company.support_phone
                    ? `tel:${data.company.support_phone}`
                    : `mailto:${data.company.support_email}`
                }
              >
                <Phone className="size-4" />
                Contact support
              </a>
            )}
            <Button variant="outline" size="sm" onClick={() => void share()}>
              <Share2 className="size-4" />
              Share tracking
            </Button>
            <Button variant="ghost" size="sm" onClick={whatsappShare}>
              WhatsApp
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void copyLink()}>
              <Copy className="size-4" />
              Copy link
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6">
        <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex size-12 items-center justify-center rounded-2xl bg-zinc-100">
                <Truck className="size-6 text-[#7f1d1d]" />
              </div>
              <div>
                <p className="text-sm text-zinc-500">Vehicle</p>
                <p className="text-xl font-semibold">{data.vehicle.registration_number}</p>
                <p className="text-sm text-zinc-600">
                  {[data.vehicle.vehicle_type, data.vehicle.model].filter(Boolean).join(' · ') || 'Fleet vehicle'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-3 py-1 text-sm font-semibold ${CUSTOMER_STATUS_TONE[status]}`}>
                {CUSTOMER_STATUS_LABEL[status]}
              </span>
              {data.location?.connection ? (
                <span
                  className={`rounded-full px-3 py-1 text-xs font-semibold ${GPS_CONNECTION_TONE[data.location.connection]}`}
                >
                  {data.location.label}
                </span>
              ) : null}
            </div>
          </div>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-zinc-500">Driver</dt>
              <dd className="font-medium">{data.driver.name ?? '—'}</dd>
              {data.driver.phone ? <dd className="text-sm text-zinc-600">{data.driver.phone}</dd> : null}
            </div>
            <div>
              <dt className="text-xs text-zinc-500">Trip started</dt>
              <dd className="font-medium">{data.trip.start_time ? formatDateTime(data.trip.start_time) : '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">GPS status</dt>
              <dd className="font-medium">{data.location?.label ?? 'Awaiting GPS'}</dd>
              <dd className="text-xs text-zinc-500 flex items-center gap-1">
                <Clock className="size-3.5" />
                {'recorded_at' in (data.location ?? {}) && data.location?.recorded_at
                  ? formatDateTime(data.location.recorded_at)
                  : 'No fix yet'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">Speed</dt>
              <dd className="font-medium">
                {'speed_kmh' in (data.location ?? {}) && data.location?.speed_kmh != null
                  ? `${formatNumber(data.location.speed_kmh)} km/h`
                  : '—'}
              </dd>
            </div>
          </dl>
          {!data.gps.device_configured && !data.gps.ingest_enabled ? (
            <p className="mt-4 flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <ShieldAlert className="size-4 shrink-0" />
              GPS device ingest is not configured on the server. Positions appear only when a driver shares location or
              when GPS_INGEST_API_KEY and device IDs are set up.
            </p>
          ) : null}
        </section>

        <section className="flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
          {routeTimeline.length > 0 ? (
            <RouteProgressTimeline
              variant="panel"
              density="compact"
              items={routeTimeline}
              title="Main route from source to destination"
            />
          ) : null}
          <div className="relative flex min-h-[min(68vh,620px)] flex-1 flex-col">
            <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-2">
              <p className="text-sm font-semibold text-zinc-800">Live map</p>
              <Button variant="ghost" size="sm" onClick={() => setMapFull((v) => !v)}>
                {mapFull ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
                {mapFull ? 'Exit full screen' : 'Full screen'}
              </Button>
            </div>
            <CustomerTrackMap data={data} fullScreen={mapFull} />
            {'speed_kmh' in (data.location ?? {}) && data.location?.speed_kmh != null ? (
              <div
                className="pointer-events-none absolute bottom-4 left-4 z-[1000] flex size-20 items-center justify-center rounded-full border-4 border-zinc-300 bg-white shadow-lg"
                aria-label={`Speed ${data.location.speed_kmh} km/h`}
              >
                <div className="text-center">
                  <p className="text-lg font-bold text-zinc-900">{formatNumber(data.location.speed_kmh)}</p>
                  <p className="text-[10px] text-zinc-500">km/h</p>
                </div>
              </div>
            ) : null}
          </div>
        </section>

        <section className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm md:col-span-2">
            <h2 className="text-sm font-semibold text-zinc-800">Journey</h2>
            <ul className="mt-3 space-y-3">
              <li className="flex gap-2 text-sm">
                <MapPin className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                <div>
                  <p className="font-medium">Current</p>
                  <p className="text-zinc-600">
                    {'latitude' in (data.location ?? {}) && data.location
                      ? `${data.location.latitude.toFixed(5)}, ${data.location.longitude.toFixed(5)}`
                      : 'Waiting for GPS'}
                  </p>
                  <p className="text-xs text-zinc-500">{data.location?.label}</p>
                </div>
              </li>
              <li className="flex gap-2 text-sm">
                <MapPin className="mt-0.5 size-4 shrink-0 text-red-600" />
                <div>
                  <p className="font-medium">Destination</p>
                  <p className="text-zinc-600">{data.trip.destination ?? '—'}</p>
                </div>
              </li>
            </ul>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs text-zinc-500">Distance travelled</dt>
                <dd className="font-semibold">{formatNumber(data.trip.travelled_km ?? 0)} km</dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Total trip distance</dt>
                <dd className="font-semibold">
                  {data.trip.total_distance_km != null ? `${formatNumber(data.trip.total_distance_km)} km` : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Distance remaining</dt>
                <dd className="font-semibold">
                  {data.eta.distance_remaining_km != null ? `${formatNumber(data.eta.distance_remaining_km)} km` : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">ETA</dt>
                <dd className="font-semibold">
                  {data.eta.available && data.eta.eta_minutes != null
                    ? `~${data.eta.eta_minutes} min`
                    : 'Unavailable'}
                </dd>
                {data.eta.note ? <p className="text-xs text-zinc-500">{data.eta.note}</p> : null}
              </div>
            </dl>
          </div>
        </section>

        <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-zinc-800">Trip progress</h2>
          <ol className="relative mt-4 border-l border-zinc-200 pl-6">
            {(data.timeline.length ? data.timeline : [{ event_key: 'pending', title: 'Awaiting updates', occurred_at: data.server_time, location_label: null }]).map(
              (ev, i) => (
                <li key={`${ev.event_key}-${i}`} className="mb-6 last:mb-0">
                  <span className="absolute -left-1.5 mt-1.5 size-3 rounded-full bg-[#7f1d1d] ring-4 ring-white" />
                  <p className="font-medium text-zinc-900">{ev.title}</p>
                  <p className="text-xs text-zinc-500">{formatDateTime(ev.occurred_at)}</p>
                  {ev.location_label ? <p className="text-sm text-zinc-600">{ev.location_label}</p> : null}
                </li>
              ),
            )}
          </ol>
        </section>


        {data.alerts.length > 0 && (
          <section className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-semibold">Alerts</h2>
            <ul className="mt-3 space-y-2">
              {data.alerts.map((a, i) => (
                <li key={i} className="rounded-xl border border-zinc-100 bg-zinc-50 px-3 py-2 text-sm">
                  <p className="font-medium">{a.message}</p>
                  <p className="text-xs text-zinc-500">{formatDateTime(a.occurred_at)}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        <FeedbackBlock
          data={data}
          ratings={ratings}
          setRatings={setRatings}
          feedbackSending={feedbackSending}
          submitFeedback={() => void submitFeedback()}
        />
      </main>
    </div>
  )
}