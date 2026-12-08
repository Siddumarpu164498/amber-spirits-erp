import { Clock, MapPinned, Navigation, Radio, Route, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { humanize, toneFor } from '@/components/data/Stats'
import { useSession } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatDateTime, timeAgo } from '@/lib/format'
import { vehicleService } from '@/services/vehicle.service'
import type { VehicleTrip } from '@/types/vehicles'
import { Marker } from 'react-leaflet'
import { directionsUrl, distanceMeters, formatKm, formatMinutes, MAP_COLORS, point, routeProgress, vehicleDivIcon, type LatLng } from './mapHelpers'
import { MapLegend, MapView, TripLayers } from './map/MapView'

type ShareStatus = 'idle' | 'requesting' | 'sharing' | 'denied' | 'unavailable' | 'error'

const THROTTLE_MS = 30_000
const THROTTLE_METERS = 100

export function DriverModeTab() {
  const session = useSession()
  const toast = useToast()
  const branch = useBranchParam()
  const trips = useAsync(
    () =>
      vehicleService.listTrips({
        ...branch,
        status: 'in_progress',
        page: 1,
        pageSize: 50,
        range: 'last_30_days',
      }),
    [branch.branch_id],
  )
  const vehicles = useAsync(() => vehicleService.list({ ...branch, page: 1, pageSize: 100 }), [branch.branch_id])

  const myTrips = (trips.data?.data ?? []).filter(
    (t) => t.driver_user_id === session.user.id || vehicles.data?.data.find((v) => v.id === t.vehicle_id)?.driver_user_id === session.user.id,
  )
  const assignedVehicles = (vehicles.data?.data ?? []).filter(
    (v) => v.driver_user_id === session.user.id || myTrips.some((t) => t.vehicle_id === v.id),
  )
  const showTabContent = session.user.role.code === 'driver' || myTrips.length > 0 || assignedVehicles.some((v) => !!v.active_trip_id)

  const activeTrip = myTrips[0] ?? null
  const activeVehicle =
    (activeTrip && assignedVehicles.find((v) => v.id === activeTrip.vehicle_id)) ||
    assignedVehicles.find((v) => v.active_trip_id) ||
    null

  const [shareStatus, setShareStatus] = useState<ShareStatus>('idle')
  const [lastSentAt, setLastSentAt] = useState<string | null>(null)
  const [lastError, setLastError] = useState<string | null>(null)
  const [myPos, setMyPos] = useState<LatLng | null>(null)
  const watchId = useRef<number | null>(null)
  const lastPush = useRef<{ at: number; lat: number; lng: number } | null>(null)
  const vehicleIdRef = useRef<string | null>(null)

  useEffect(() => {
    vehicleIdRef.current = activeVehicle?.id ?? null
  }, [activeVehicle?.id])

  const stopSharing = () => {
    if (watchId.current != null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId.current)
      watchId.current = null
    }
    lastPush.current = null
    setShareStatus((s) => (s === 'sharing' || s === 'requesting' ? 'idle' : s))
  }

  useEffect(() => {
    if (!activeTrip || activeTrip.status !== 'in_progress') stopSharing()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTrip?.id, activeTrip?.status])

  useEffect(() => {
    const onUnload = () => stopSharing()
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      stopSharing()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pushPoint = async (pos: GeolocationPosition) => {
    const vehicleId = vehicleIdRef.current
    if (!vehicleId) return
    const lat = pos.coords.latitude
    const lng = pos.coords.longitude
    setMyPos({ lat, lng })
    const now = Date.now()
    const prev = lastPush.current
    if (prev) {
      const moved = distanceMeters({ lat: prev.lat, lng: prev.lng }, { lat, lng })
      if (now - prev.at < THROTTLE_MS && moved < THROTTLE_METERS) return
    }
    try {
      const speed = pos.coords.speed != null && pos.coords.speed >= 0 ? pos.coords.speed * 3.6 : null
      const heading = pos.coords.heading != null && pos.coords.heading >= 0 ? pos.coords.heading : null
      const result = await vehicleService.pushLocation(vehicleId, {
        latitude: lat,
        longitude: lng,
        accuracy_m: pos.coords.accuracy ?? null,
        speed_kmh: speed,
        heading,
        recorded_at: new Date(pos.timestamp).toISOString(),
      })
      lastPush.current = { at: now, lat, lng }
      setLastSentAt(result.recorded_at)
      setLastError(null)
      setShareStatus('sharing')
    } catch (err) {
      setLastError(errorMessage(err))
      setShareStatus('error')
    }
  }

  const startSharing = () => {
    if (!activeVehicle || !activeTrip) {
      toast.warning('No active trip', 'Start a trip assigned to you before sharing location.')
      return
    }
    if (!navigator.geolocation) {
      setShareStatus('unavailable')
      toast.error('Geolocation unavailable', 'This browser or device cannot share GPS.')
      return
    }
    setShareStatus('requesting')
    setLastError(null)
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        void pushPoint(pos)
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setShareStatus('denied')
          toast.error('Permission denied', 'Allow location access in the browser to share your position during the trip.')
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setShareStatus('unavailable')
          toast.error('Position unavailable', 'Could not read GPS. Check device location settings.')
        } else {
          setShareStatus('error')
          setLastError(err.message)
        }
        stopSharing()
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    )
  }

  if (trips.error && !trips.data) {
    return (
      <Card>
        <ErrorState message={errorMessage(trips.error)} onRetry={trips.reload} />
      </Card>
    )
  }

  if (trips.loading && !trips.data) {
    return (
      <Card className="space-y-3 p-6">
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-24 w-full" />
      </Card>
    )
  }

  if (!showTabContent && session.user.role.code !== 'driver') {
    return (
      <Card>
        <EmptyState
          icon={<Navigation />}
          title="Driver mode is for assigned drivers"
          description="This tab appears when you are a driver or have an active trip assigned to you. Fleet managers can track vehicles on the Live map tab."
        />
      </Card>
    )
  }

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Card className="p-5">
        <div className="mb-4 flex items-start gap-3">
          <span className="shrink-0 flex size-11 items-center justify-center rounded-2xl bg-wine-50 text-wine-700 dark:bg-wine-500/10 dark:text-wine-300">
            <MapPinned className="size-5" />
          </span>
          <div>
            <h3 className="text-base font-semibold text-zinc-900 dark:text-white">Driver location sharing</h3>
            <p className="mt-1 text-sm text-zinc-500">
              Only real GPS from this device is sent. Sharing uses your browser&apos;s location permission and posts
              coordinates to the server while your trip is in progress. Points older than 24 hours or in the future are rejected.
              Nothing is simulated.
            </p>
          </div>
        </div>

        {!activeTrip || !activeVehicle ? (
          <EmptyState
            icon={<Radio />}
            title="No active trip assigned to you"
            description="Ask a fleet manager to plan and start a trip on your vehicle, then return here to share location."
          />
        ) : (
          <div className="space-y-4">
            <TripCard trip={activeTrip} registration={activeVehicle.registration_number} myPos={myPos} />

            <div className="rounded-2xl border border-zinc-100 bg-zinc-50/60 p-4 text-sm dark:border-white/5 dark:bg-white/[0.02]">
              <p className="font-medium text-zinc-900 dark:text-white">What is shared</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-zinc-600 dark:text-zinc-300">
                <li>Latitude and longitude from the device GPS</li>
                <li>Optional accuracy, speed and heading when the device provides them</li>
                <li>Timestamp of each reading (sent at most every 30 seconds or 100 metres)</li>
              </ul>
              <p className="mt-2 text-xs text-zinc-500">Location is not shared until you press Start. Sharing stops when you press Stop, the trip ends, or you leave this page.</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {shareStatus === 'sharing' || shareStatus === 'requesting' ? (
                <Button variant="danger" icon={<Square className="size-4" />} onClick={stopSharing}>
                  Stop sharing
                </Button>
              ) : (
                <Button icon={<Navigation className="size-4" />} onClick={startSharing}>
                  Start sharing location
                </Button>
              )}
              <Badge tone={shareStatus === 'sharing' ? 'success' : shareStatus === 'denied' || shareStatus === 'error' ? 'danger' : 'neutral'} dot>
                {statusLabel(shareStatus)}
              </Badge>
            </div>

            {lastSentAt && (
              <p className="text-xs text-zinc-500">
                Last point accepted {timeAgo(lastSentAt)} ({formatDateTime(lastSentAt)})
              </p>
            )}
            {lastError && <p className="text-sm text-red-600 dark:text-red-400">{lastError}</p>}
            {shareStatus === 'denied' && (
              <p className="text-sm text-amber-700 dark:text-amber-300">Enable location permission for this site in your browser settings, then try again.</p>
            )}
          </div>
        )}
      </Card>
    </div>
  )
}

function TripCard({ trip, registration, myPos }: { trip: VehicleTrip; registration: string; myPos: LatLng | null }) {
  const map = useAsync(() => vehicleService.tripMap(trip.id), [trip.id])
  const a = point(trip.start_lat, trip.start_lng)
  const b = point(trip.dest_lat, trip.dest_lng)
  const planned = map.data?.route?.geometry ?? null
  const track = map.data?.track ?? []
  const lastTrack = track.length ? { lat: track[track.length - 1].latitude, lng: track[track.length - 1].longitude } : null
  const here = myPos ?? lastTrack
  const progress = routeProgress(planned, here, b)
  const eta = progress && trip.planned_duration_min && progress.totalKm ? (trip.planned_duration_min * progress.remainingKm) / progress.totalKm : null
  const fit: [number, number][] = [...(planned ?? []), ...[a, b, here].filter((x): x is LatLng => !!x).map((x) => [x.lat, x.lng] as [number, number])]

  return (
    <div className="overflow-hidden rounded-2xl border border-zinc-100 dark:border-white/5">
      <div className="p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="font-semibold text-zinc-900 dark:text-white">{trip.trip_number}</p>
          <Badge tone={toneFor(trip.status)} dot>{humanize(trip.status)}</Badge>
        </div>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">{registration}</p>
        <div className="mt-3 space-y-1.5 text-sm">
          <p className="flex items-center gap-2">
            <span className="grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white" style={{ background: MAP_COLORS.source }}>A</span>
            {trip.start_location}
          </p>
          <p className="flex items-center gap-2">
            <span className="grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white" style={{ background: MAP_COLORS.destination }}>B</span>
            {trip.destination}
          </p>
        </div>
        {trip.start_time && <p className="mt-2 text-xs text-zinc-500">Started {formatDateTime(trip.start_time)}</p>}
      </div>

      {(a || b || here) && (
        <MapView fit={fit} fitKey={`${trip.id}-${planned?.length ?? 0}-${here ? 'h' : ''}`} className="h-60" scrollWheelZoom={false}>
          <TripLayers source={a} destination={b} sourceLabel={trip.start_location} destinationLabel={trip.destination} planned={planned} driven={track.map((p) => [p.latitude, p.longitude] as [number, number])} />
          {here && <Marker position={[here.lat, here.lng]} icon={vehicleDivIcon({ status: 'on_trip', recorded_at: new Date().toISOString() }, true)} />}
        </MapView>
      )}

      <div className="space-y-3 p-4">
        {(progress || trip.planned_distance_km != null) && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-zinc-700 dark:text-zinc-200">
            {progress ? (
              <span className="inline-flex items-center gap-1.5"><Route className="size-4 text-wine-600" /> {formatKm(progress.remainingKm)} to go</span>
            ) : (
              <span className="inline-flex items-center gap-1.5"><Route className="size-4 text-wine-600" /> {formatKm(trip.planned_distance_km)} planned</span>
            )}
            {(eta ?? trip.planned_duration_min) != null && (
              <span className="inline-flex items-center gap-1.5"><Clock className="size-4 text-wine-600" /> ~{formatMinutes(eta ?? trip.planned_duration_min)}</span>
            )}
          </div>
        )}
        <a href={directionsUrl(b ?? trip.destination, here ?? a ?? trip.start_location)} target="_blank" rel="noreferrer" className="block">
          <Button className="w-full" icon={<Navigation className="size-4" />}>Navigate to destination</Button>
        </a>
        {(a || b) && (
          <MapLegend items={[{ color: MAP_COLORS.planned, label: 'Planned route', dashed: true }, { color: MAP_COLORS.driven, label: 'Driven so far' }]} />
        )}
      </div>
    </div>
  )
}

function statusLabel(status: ShareStatus) {
  switch (status) {
    case 'idle':
      return 'Not sharing'
    case 'requesting':
      return 'Waiting for permission…'
    case 'sharing':
      return 'Sharing live'
    case 'denied':
      return 'Permission denied'
    case 'unavailable':
      return 'GPS unavailable'
    case 'error':
      return 'Error'
  }
}
