import { Clock, Flag, Map as MapIcon, Navigation, Radio, RefreshCw, Route, Search, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Marker, Popup } from 'react-leaflet'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { Badge, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { cn, formatNumber, timeAgo } from '@/lib/format'
import { vehicleService } from '@/services/vehicle.service'
import type { LiveVehicle, TripMapData } from '@/types/vehicles'
import { directionsUrl, formatKm, formatMinutes, hasCoords, isStale, MAP_COLORS, point, routeProgress, vehicleDivIcon, type LatLng } from './mapHelpers'
import { FlyTo, MapLegend, MapView, TripLayers } from './map/MapView'
import { TripMapModal } from './map/TripMapModal'
import { RouteTimeline } from '@/components/route-timeline'

const REFRESH_MS = 30_000

export function LiveMapTab() {
  const toast = useToast()
  const canUpdate = useAuth().can('vehicles.update')
  const branch = useBranchParam()
  const { data, loading, error, reload } = useAsync(() => vehicleService.live(branch), [branch.branch_id])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focus, setFocus] = useState<LatLng | null>(null)
  const [tripMap, setTripMap] = useState<TripMapData | null>(null)
  const [openTrip, setOpenTrip] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [onlyOnTrip, setOnlyOnTrip] = useState(false)

  useEffect(() => {
    const id = window.setInterval(() => void reload(), REFRESH_MS)
    return () => window.clearInterval(id)
  }, [reload])

  const vehicles = data?.data ?? []
  const selected = useMemo(() => vehicles.find((v) => v.id === selectedId) ?? null, [vehicles, selectedId])

  // Planned route + GPS track of the selected vehicle's running trip (refreshed with the live data).
  useEffect(() => {
    let cancelled = false
    if (!selected?.trip_id) {
      setTripMap(null)
      return
    }
    vehicleService
      .tripMap(selected.trip_id)
      .then((result) => !cancelled && setTripMap(result))
      .catch(() => !cancelled && setTripMap(null))
    return () => {
      cancelled = true
    }
  }, [selected?.trip_id, data])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return vehicles.filter(
      (v) =>
        (!onlyOnTrip || v.status === 'on_trip') &&
        (!q || [v.registration_number, v.driver_name, v.destination, v.start_location, v.trip_number].some((x) => x?.toLowerCase().includes(q))),
    )
  }, [vehicles, search, onlyOnTrip])

  const positioned = vehicles.filter((v) => hasCoords(v.latitude, v.longitude))
  const onTrip = vehicles.filter((v) => v.status === 'on_trip').length
  const liveNow = positioned.filter((v) => !isStale(v.recorded_at)).length

  const a = point(selected?.start_lat, selected?.start_lng)
  const b = point(selected?.dest_lat, selected?.dest_lng)
  const here = point(selected?.latitude, selected?.longitude)
  const planned = selected?.trip_id && tripMap?.trip.id === selected.trip_id ? (tripMap.route?.geometry ?? null) : null
  const driven = selected?.trip_id && tripMap?.trip.id === selected.trip_id ? tripMap.track.map((p) => [p.latitude, p.longitude] as [number, number]) : null
  const progress = selected?.trip_id ? routeProgress(planned, here, b) : null
  const etaMin =
    progress && selected?.planned_duration_min && progress.totalKm
      ? (selected.planned_duration_min * progress.remainingKm) / progress.totalKm
      : progress
        ? (progress.remainingKm / 35) * 60
        : null

  // What the map frames: the selected trip, otherwise every vehicle with a position.
  const fit: [number, number][] = selected
    ? [
        ...(planned ?? []),
        ...[a, b, here].filter((x): x is LatLng => !!x).map((x) => [x.lat, x.lng] as [number, number]),
      ]
    : positioned.map((v) => [v.latitude!, v.longitude!] as [number, number])
  const fitKey = selected ? `sel-${selected.id}-${planned?.length ?? 0}-${a?.lat}-${b?.lat}` : `all-${positioned.map((v) => v.id).sort().join(',')}`

  const flyOrExplain = (target: LatLng | null, what: 'Source' | 'Destination' | 'Vehicle') => {
    if (target) {
      setFocus({ ...target })
      return
    }
    const name = what === 'Source' ? selected?.start_location : what === 'Destination' ? selected?.destination : selected?.registration_number
    toast.info(
      `${what} not on the map`,
      !selected?.trip_id && what !== 'Vehicle'
        ? 'This vehicle has no running trip.'
        : what === 'Vehicle'
          ? 'No GPS position received from this vehicle yet.'
          : `${name ?? 'This place'} was entered as text only. Open the trip and use "Edit route" to place it on the map.`,
    )
  }

  if (error && !data) {
    return (
      <Card>
        <ErrorState message={errorMessage(error)} onRetry={reload} />
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <RouteTimeline
        className="overflow-visible border-zinc-200/90 dark:border-white/10 dark:bg-zinc-900"
        defaultSource="Hyderabad"
        defaultDestination="Srikakulam"
        hideEmptyPlaceholder
        title="Route stops"
      />
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <Card className="overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3 dark:border-white/5">
          <div>
            <p className="text-sm font-semibold text-zinc-900 dark:text-white">Live fleet map</p>
            <p className="text-xs text-zinc-500">
              {onTrip} on trip · {liveNow} sending GPS now · refreshes every 30 s
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selected && (
              <>
                <Button variant="outline" size="sm" icon={<Flag className="size-3.5" />} onClick={() => flyOrExplain(a, 'Source')}>Source</Button>
                <Button variant="outline" size="sm" icon={<Navigation className="size-3.5" />} onClick={() => flyOrExplain(b, 'Destination')}>Destination</Button>
              </>
            )}
            <Button variant="outline" size="sm" icon={<RefreshCw className="size-3.5" />} onClick={() => void reload()} loading={loading}>
              Refresh
            </Button>
          </div>
        </div>

        {loading && !data ? (
          <Skeleton className="h-[460px] w-full rounded-none" />
        ) : (
          <div className="relative">
            <MapView fit={fit} fitKey={fitKey} className="h-[380px] sm:h-[460px]">
              {selected && <TripLayers source={a} destination={b} sourceLabel={selected.start_location} destinationLabel={selected.destination} planned={planned} driven={driven} />}
              {positioned.map((v) => (
                <Marker
                  key={v.id}
                  position={[v.latitude!, v.longitude!]}
                  icon={vehicleDivIcon(v, selectedId === v.id)}
                  zIndexOffset={selectedId === v.id ? 1000 : 0}
                  eventHandlers={{ click: () => setSelectedId(v.id) }}
                >
                  <Popup>
                    <VehiclePopup vehicle={v} />
                  </Popup>
                </Marker>
              ))}
              <FlyTo target={focus} />
            </MapView>
            {positioned.length === 0 && !selected && (
              <div className="pointer-events-none absolute inset-x-3 bottom-9 z-[500] sm:top-3 sm:bottom-auto mx-auto max-w-md rounded-xl bg-white/95 px-4 py-3 text-center text-sm shadow-lg ring-1 ring-zinc-200 dark:bg-zinc-900/95 dark:ring-white/10">
                <p className="font-medium text-zinc-900 dark:text-white">No live GPS positions yet</p>
                <p className="mt-0.5 text-xs text-zinc-500">
                  Vehicles appear here when a driver turns on location sharing in Driver mode during a trip, or when a GPS device reports in.
                  Select a vehicle on a trip to see its route.
                </p>
              </div>
            )}
          </div>
        )}

        {selected?.trip_id && (
          <div className="space-y-3 border-t border-zinc-100 p-4 dark:border-white/5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 space-y-1 text-sm">
                <p className="flex items-center gap-2">
                  <span className="grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white" style={{ background: MAP_COLORS.source }}>A</span>
                  <span className="truncate">{selected.start_location}</span>
                </p>
                <p className="flex items-center gap-2">
                  <span className="grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white" style={{ background: MAP_COLORS.destination }}>B</span>
                  <span className="truncate">{selected.destination}</span>
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" icon={<MapIcon className="size-3.5" />} onClick={() => setOpenTrip(selected.trip_id)}>
                  Trip {selected.trip_number}
                </Button>
                {(b || selected.destination) && (
                  <a href={directionsUrl(b ?? selected.destination!, here ?? a ?? selected.start_location)} target="_blank" rel="noreferrer">
                    <Button size="sm" icon={<Navigation className="size-3.5" />}>Navigate</Button>
                  </a>
                )}
              </div>
            </div>
            {progress ? (
              <div>
                <div className="mb-1 flex flex-wrap justify-between gap-2 text-xs text-zinc-500">
                  <span>{progress.pct != null ? `${Math.round(progress.pct)}% done` : 'On the way'} · {formatKm(progress.remainingKm)} to go</span>
                  <span className="inline-flex items-center gap-1"><Clock className="size-3" /> ETA {formatMinutes(etaMin)}</span>
                </div>
                {progress.pct != null && (
                  <div className="h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-white/10">
                    <div className="h-full rounded-full bg-gradient-to-r from-wine-400 to-wine-500" style={{ width: `${progress.pct}%` }} />
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-zinc-500">
                {!b ? 'Destination is not on the map, so progress and ETA are not available.' : 'Waiting for the first GPS position from this vehicle.'}
                {selected.planned_distance_km != null && ` Planned: ${formatKm(selected.planned_distance_km)} · ~${formatMinutes(selected.planned_duration_min)}.`}
              </p>
            )}
            <MapLegend
              items={[
                { color: MAP_COLORS.source, label: 'A · Source' },
                { color: MAP_COLORS.destination, label: 'B · Destination' },
                { color: MAP_COLORS.planned, label: 'Planned route', dashed: true },
                { color: MAP_COLORS.driven, label: 'Driven (GPS)' },
              ]}
            />
          </div>
        )}
      </Card>

      <Card className="flex max-h-[640px] flex-col overflow-hidden p-0">
        <div className="space-y-2 border-b border-zinc-100 px-4 py-3 dark:border-white/5">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold text-zinc-900 dark:text-white">Vehicles</p>
            {selected && (
              <button type="button" onClick={() => setSelectedId(null)} className="inline-flex items-center gap-1 text-xs font-medium text-wine-700 dark:text-wine-300">
                <X className="size-3.5" /> Show all
              </button>
            )}
          </div>
          <Input
            icon={<Search />}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Vehicle, driver or place"
            aria-label="Search vehicles"
            kind="text"
          />
          <div className="flex gap-1.5 text-xs">
            {[
              { on: false, label: `All (${vehicles.length})` },
              { on: true, label: `On trip (${onTrip})` },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => setOnlyOnTrip(opt.on)}
                className={cn(
                  'rounded-full px-3 py-1 font-medium transition',
                  onlyOnTrip === opt.on ? 'bg-wine-500 text-zinc-950' : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-white/5 dark:text-zinc-300',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <ul className="flex-1 overflow-y-auto">
          {loading && !data
            ? [0, 1, 2].map((i) => (
                <li key={i} className="border-b border-zinc-100 p-4 dark:border-white/5">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="mt-2 h-3 w-1/2" />
                </li>
              ))
            : shown.length === 0
              ? <li className="p-6 text-center text-sm text-zinc-500">No vehicles match.</li>
              : shown.map((v) => <VehicleRow key={v.id} v={v} selected={selectedId === v.id} onSelect={() => {
                  setSelectedId(v.id)
                  if (!hasCoords(v.latitude, v.longitude) && !v.trip_id) flyOrExplainFor(v, toast)
                }} />)}
        </ul>
      </Card>

      <TripMapModal tripId={openTrip} onClose={() => setOpenTrip(null)} canEditPlaces={canUpdate} onChanged={() => void reload()} />
      </div>
    </div>
  )
}

function flyOrExplainFor(v: LiveVehicle, toast: ReturnType<typeof useToast>) {
  toast.info(v.registration_number, 'No GPS position and no running trip for this vehicle.')
}

function VehicleRow({ v, selected, onSelect }: { v: LiveVehicle; selected: boolean; onSelect: () => void }) {
  const positioned = hasCoords(v.latitude, v.longitude)
  const stale = positioned && isStale(v.recorded_at)
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className={cn(
          'flex w-full flex-col gap-1 border-b border-zinc-100 px-4 py-3 text-left transition hover:bg-zinc-50 dark:border-white/5 dark:hover:bg-white/[0.03]',
          selected && 'bg-wine-50/70 dark:bg-wine-500/10',
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-zinc-900 dark:text-white">{v.registration_number}</span>
          <Badge tone={toneFor(v.status)} dot>{humanize(v.status)}</Badge>
        </div>
        <p className="truncate text-xs text-zinc-500">{v.driver_name ?? 'No driver'} · {v.branch_name}</p>
        {v.trip_id && (
          <p className="flex items-center gap-1 truncate text-xs text-zinc-700 dark:text-zinc-300">
            <Route className="size-3 shrink-0 text-wine-600" />
            <span className="truncate">{v.start_location} → {v.destination}</span>
          </p>
        )}
        {positioned ? (
          <p className={cn('flex items-center gap-1 text-xs', stale ? 'text-amber-600' : 'text-emerald-600')}>
            <Navigation className="size-3" />
            {v.speed_kmh != null ? `${formatNumber(v.speed_kmh)} km/h · ` : ''}
            {timeAgo(v.recorded_at)}
            {stale ? ' · not updating' : ''}
          </p>
        ) : (
          <p className="flex items-center gap-1 text-xs text-zinc-400">
            <Radio className="size-3" /> No GPS yet
          </p>
        )}
      </button>
    </li>
  )
}

function VehiclePopup({ vehicle }: { vehicle: LiveVehicle }) {
  const stale = isStale(vehicle.recorded_at)
  return (
    <div className="min-w-[190px] space-y-1 text-sm">
      <p className="font-semibold">{vehicle.registration_number}</p>
      <p className="text-zinc-600">{vehicle.driver_name ?? 'No driver assigned'}</p>
      {vehicle.trip_number && (
        <p className="text-xs text-zinc-700">
          Trip {vehicle.trip_number}: {vehicle.start_location} → {vehicle.destination}
        </p>
      )}
      <p className="text-xs text-zinc-500">Speed: {vehicle.speed_kmh != null ? `${formatNumber(vehicle.speed_kmh)} km/h` : '—'}</p>
      <p className={cn('text-xs', stale ? 'text-amber-600' : 'text-zinc-500')}>
        Updated {timeAgo(vehicle.recorded_at)}
        {stale ? ' (more than 15 min ago)' : ''}
      </p>
    </div>
  )
}
