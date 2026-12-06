import { Clock, ExternalLink, Gauge, MapPinned, Navigation, Pencil, Route, Timer } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Marker, Popup } from 'react-leaflet'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Badge, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError, errorMessage } from '@/lib/api'
import { formatDateTime, formatNumber, timeAgo } from '@/lib/format'
import { vehicleService } from '@/services/vehicle.service'
import type { RoadRoute, VehicleTrip } from '@/types/vehicles'
import { directionsUrl, formatKm, formatMinutes, MAP_COLORS, pathKm, point, routeProgress, vehicleDivIcon } from '../mapHelpers'
import { FlyTo, MapLegend, MapView, TripLayers } from './MapView'
import { emptyPlace, TripPlacesEditor, type PlaceValue } from './TripPlacesEditor'

function Stat({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-zinc-200 px-3 py-2.5 dark:border-white/10">
      <p className="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
        <span className="text-wine-600 [&_svg]:size-3.5">{icon}</span>
        {label}
      </p>
      <p className="mt-0.5 text-base font-semibold text-zinc-900 dark:text-white">{value}</p>
      {sub && <p className="text-xs text-zinc-500">{sub}</p>}
    </div>
  )
}

/**
 * Trip on a map: source (A), destination (B), the planned road route, the GPS track actually driven,
 * the vehicle's latest position, progress / ETA, and one-tap Google Maps directions for the driver.
 */
export function TripMapModal({
  tripId,
  onClose,
  canEditPlaces,
  onChanged,
}: {
  tripId: string | null
  onClose: () => void
  canEditPlaces?: boolean
  onChanged?: () => void
}) {
  const { data, loading, error, reload } = useAsync(() => vehicleService.tripMap(tripId!), [tripId], !!tripId)
  const [editing, setEditing] = useState(false)
  const [focus, setFocus] = useState<{ lat: number; lng: number } | null>(null)

  // Follow a running trip.
  useEffect(() => {
    if (!tripId || data?.trip.status !== 'in_progress') return
    const id = window.setInterval(() => void reload(), 30_000)
    return () => window.clearInterval(id)
  }, [tripId, data?.trip.status, reload])

  useEffect(() => {
    setFocus(null)
    setEditing(false)
  }, [tripId])

  const trip = data?.trip
  const a = point(trip?.start_lat, trip?.start_lng)
  const b = point(trip?.dest_lat, trip?.dest_lng)
  const planned = data?.route?.geometry ?? null
  const driven = (data?.track ?? []).map((p) => [p.latitude, p.longitude] as [number, number])
  const last = data?.track.length ? data.track[data.track.length - 1] : null
  const here = last ? { lat: last.latitude, lng: last.longitude } : null
  const live = trip?.status === 'in_progress'
  const progress = live ? routeProgress(planned, here, b) : null
  const drivenKm = driven.length > 1 ? pathKm(driven) : null
  const avgSpeed = (() => {
    const speeds = (data?.track ?? []).map((p) => p.speed_kmh).filter((s): s is number => s != null && s > 3)
    return speeds.length ? speeds.reduce((x, y) => x + y, 0) / speeds.length : null
  })()
  const etaMin =
    progress && progress.remainingKm != null
      ? trip?.planned_duration_min && progress.totalKm
        ? (trip.planned_duration_min * progress.remainingKm) / progress.totalKm
        : (progress.remainingKm / (avgSpeed ?? 35)) * 60
      : null

  const fit: [number, number][] = [
    ...(planned ?? []),
    ...driven,
    ...[a, b].filter((x): x is { lat: number; lng: number } => !!x).map((x) => [x.lat, x.lng] as [number, number]),
  ]
  const navigateTo = b ?? trip?.destination ?? null
  const navigateFrom = live && here ? here : (a ?? trip?.start_location ?? null)

  return (
    <>
    <Modal
      open={!!tripId && !editing}
      onClose={onClose}
      size="xl"
      title={trip ? `Trip ${trip.trip_number}` : 'Trip map'}
      description={trip ? `${trip.registration_number ?? ''}${trip.driver_name ? ` · ${trip.driver_name}` : ''}` : undefined}
      footer={
        trip ? (
          <>
            {canEditPlaces && (trip.status === 'planned' || trip.status === 'in_progress') && (
              <Button variant="ghost" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>
                Edit route
              </Button>
            )}
            {navigateTo && (
              <a href={directionsUrl(navigateTo, navigateFrom)} target="_blank" rel="noreferrer">
                <Button icon={<Navigation className="size-4" />}>Navigate in Google Maps</Button>
              </a>
            )}
          </>
        ) : undefined
      }
    >
      {error && !data ? (
        <ErrorState message={errorMessage(error)} onRetry={reload} />
      ) : !trip ? (
        <Skeleton className="h-96 w-full" />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1 text-sm">
              <button type="button" onClick={() => a && setFocus(a)} className="flex items-center gap-2 text-left disabled:cursor-default" disabled={!a}>
                <span className="grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white" style={{ background: MAP_COLORS.source }}>A</span>
                <span className="truncate text-zinc-800 dark:text-zinc-100">{trip.start_location}</span>
              </button>
              <button type="button" onClick={() => b && setFocus(b)} className="flex items-center gap-2 text-left disabled:cursor-default" disabled={!b}>
                <span className="grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white" style={{ background: MAP_COLORS.destination }}>B</span>
                <span className="truncate text-zinc-800 dark:text-zinc-100">{trip.destination}</span>
              </button>
            </div>
            <Badge tone={toneFor(trip.status)} dot>{humanize(trip.status)}</Badge>
          </div>

          {(!a || !b) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
              <span>
                {!a && !b ? 'Source and destination are' : !a ? 'The source is' : 'The destination is'} not placed on the map yet, so the road route and ETA cannot be shown.
              </span>
              {canEditPlaces && (trip.status === 'planned' || trip.status === 'in_progress') && (
                <Button size="sm" variant="outline" icon={<MapPinned className="size-3.5" />} onClick={() => setEditing(true)}>Set on map</Button>
              )}
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-zinc-200 dark:border-white/10">
            <MapView fit={fit} fitKey={`${trip.id}-${planned?.length ?? 0}-${a?.lat}-${b?.lat}`} className="h-72 sm:h-96">
              <TripLayers source={a} destination={b} sourceLabel={trip.start_location} destinationLabel={trip.destination} planned={planned} driven={driven} />
              {here && (
                <Marker position={[here.lat, here.lng]} icon={vehicleDivIcon({ status: live ? 'on_trip' : 'available', recorded_at: last!.recorded_at }, true)}>
                  <Popup>
                    <strong>{trip.registration_number}</strong>
                    <p className="text-xs">
                      {last!.speed_kmh != null ? `${formatNumber(last!.speed_kmh)} km/h · ` : ''}
                      {timeAgo(last!.recorded_at)}
                    </p>
                  </Popup>
                </Marker>
              )}
              <FlyTo target={focus} />
            </MapView>
          </div>
          <MapLegend
            items={[
              { color: MAP_COLORS.source, label: 'A · Source' },
              { color: MAP_COLORS.destination, label: 'B · Destination' },
              { color: MAP_COLORS.planned, label: 'Planned road route', dashed: true },
              { color: MAP_COLORS.driven, label: 'Driven (GPS)' },
            ]}
          />

          {live && progress && (
            <div>
              <div className="mb-1 flex justify-between text-xs text-zinc-500">
                <span>{progress.pct != null ? `${Math.round(progress.pct)}% of the route done` : 'On the way'}</span>
                <span>{formatKm(progress.remainingKm)} to go</span>
              </div>
              {progress.pct != null && (
                <div className="h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-white/10">
                  <div className="h-full rounded-full bg-gradient-to-r from-wine-400 to-wine-500 transition-all" style={{ width: `${progress.pct}%` }} />
                </div>
              )}
              {progress.offRouteM != null && progress.offRouteM > 500 && (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">The vehicle is about {formatKm(progress.offRouteM / 1000)} away from the planned route.</p>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat icon={<Route />} label="Planned" value={formatKm(trip.planned_distance_km)} sub={trip.planned_duration_min ? `~${formatMinutes(trip.planned_duration_min)} drive` : 'No road route'} />
            <Stat
              icon={<Gauge />}
              label={trip.status === 'completed' ? 'Travelled' : 'Driven so far'}
              value={formatKm(trip.distance_km ?? drivenKm)}
              sub={trip.distance_km != null ? 'From odometer' : drivenKm != null ? 'From GPS' : 'No GPS yet'}
            />
            {live ? (
              <Stat icon={<Clock />} label="ETA" value={etaMin != null ? formatMinutes(etaMin) : '—'} sub={etaMin != null ? `around ${new Date(Date.now() + etaMin * 60_000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Waiting for GPS'} />
            ) : (
              <Stat icon={<Clock />} label="Started" value={trip.start_time ? formatDateTime(trip.start_time) : 'Not started'} />
            )}
            <Stat icon={<Timer />} label="Duration" value={trip.duration_minutes != null && trip.start_time ? formatMinutes(Number(trip.duration_minutes)) : '—'} sub={last ? `GPS ${timeAgo(last.recorded_at)}` : undefined} />
          </div>

          {navigateTo && (
            <p className="flex items-center gap-1.5 text-xs text-zinc-500">
              <ExternalLink className="size-3.5" /> "Navigate" opens turn-by-turn directions in Google Maps (the app on phones).
            </p>
          )}
        </div>
      )}
      {loading && data && <span className="sr-only">Refreshing</span>}
    </Modal>
    {trip && (
      <EditTripPlacesModal
        trip={editing ? trip : null}
        onClose={() => setEditing(false)}
        onSaved={() => {
          setEditing(false)
          void reload()
          onChanged?.()
        }}
      />
    )}
    </>
  )
}

/** Set or correct a planned / running trip's source and destination on the map. */
export function EditTripPlacesModal({ trip, onClose, onSaved }: { trip: VehicleTrip | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [source, setSource] = useState<PlaceValue>(emptyPlace())
  const [destination, setDestination] = useState<PlaceValue>(emptyPlace())
  const [, setRoute] = useState<RoadRoute | null>(null)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!trip) return
    setSource({ text: trip.start_location, lat: trip.start_lat, lng: trip.start_lng })
    setDestination({ text: trip.destination, lat: trip.dest_lat, lng: trip.dest_lng })
    setFields({})
  }, [trip])

  const save = async () => {
    if (!trip) return
    setSaving(true)
    setFields({})
    try {
      const result = await vehicleService.updateTripPlaces(trip.id, {
        start_location: source.text.trim(),
        destination: destination.text.trim(),
        start_lat: source.lat,
        start_lng: source.lng,
        dest_lat: destination.lat,
        dest_lng: destination.lng,
      })
      toast.success('Route saved', result.planned_distance_km != null ? `${formatKm(result.planned_distance_km)} · ~${formatMinutes(result.planned_duration_min)}` : undefined)
      onSaved()
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setFields(err.fields)
      toast.error('Could not save the route', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={!!trip}
      onClose={onClose}
      size="xl"
      locked={saving}
      title={trip ? `Route for trip ${trip.trip_number}` : 'Route'}
      description="Search for each place, use your current location, or tap the map. Drag a pin to fine-tune."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={() => void save()} loading={saving}>Save route</Button>
        </>
      }
    >
      {trip && (
        <TripPlacesEditor
          source={source}
          destination={destination}
          branchId={trip.branch_id}
          errors={fields}
          onRoute={setRoute}
          onChange={(next) => {
            setSource(next.source)
            setDestination(next.destination)
          }}
        />
      )}
    </Modal>
  )
}
