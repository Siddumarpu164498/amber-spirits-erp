import { Flag, MapPin, Navigation, Radio, RefreshCw, Route } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { CircleMarker, MapContainer, Marker, Popup, Polyline, TileLayer, useMap } from 'react-leaflet'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { toneFor, humanize } from '@/components/data/Stats'
import { useToast } from '@/context/ToastContext'
import { useBranchParam } from '@/hooks/useListQuery'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { cn, formatNumber, timeAgo } from '@/lib/format'
import { vehicleService } from '@/services/vehicle.service'
import type { LiveVehicle, VehicleLocation } from '@/types/vehicles'
import { hasCoords, INDIA_CENTER, isStale, vehicleDivIcon } from './mapHelpers'
import 'leaflet/dist/leaflet.css'

function FitBounds({ points, lockKey }: { points: [number, number][]; lockKey: string }) {
  const map = useMap()
  useEffect(() => {
    if (!points.length) {
      map.setView(INDIA_CENTER, 5)
      return
    }
    if (points.length === 1) {
      map.setView(points[0], 14)
      return
    }
    map.fitBounds(points, { padding: [48, 48], maxZoom: 15 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, lockKey])
  return null
}

function FlyTo({ target }: { target: [number, number] | null }) {
  const map = useMap()
  useEffect(() => {
    if (!target) return
    map.flyTo(target, 15, { duration: 0.85 })
  }, [map, target?.[0], target?.[1]])
  return null
}

export function LiveMapTab() {
  const toast = useToast()
  const branch = useBranchParam()
  const { data, loading, error, reload } = useAsync(() => vehicleService.live(branch), [branch.branch_id])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focusTarget, setFocusTarget] = useState<[number, number] | null>(null)
  const [routePoints, setRoutePoints] = useState<[number, number][]>([])

  useEffect(() => {
    const id = window.setInterval(() => {
      void reload()
    }, 30_000)
    return () => window.clearInterval(id)
  }, [reload])

  const vehicles = data?.data ?? []
  const withPosition = useMemo(
    () => vehicles.filter((v) => hasCoords(v.latitude, v.longitude)),
    [vehicles],
  )
  const points = useMemo(
    () => withPosition.map((v) => [v.latitude!, v.longitude!] as [number, number]),
    [withPosition],
  )
  const selected = useMemo(
    () => vehicles.find((v) => v.id === selectedId) ?? null,
    [vehicles, selectedId],
  )

  useEffect(() => {
    let cancelled = false
    setRoutePoints([])
    setFocusTarget(null)
    if (!selected?.id) return

    void (async () => {
      try {
        const result = await vehicleService.locations(
          selected.id,
          selected.trip_id ? { trip_id: selected.trip_id } : { range: 'last_7_days' },
        )
        if (cancelled) return
        const trail = (result.data ?? [])
          .filter((p: VehicleLocation) => hasCoords(p.latitude, p.longitude))
          .sort((a, b) => new Date(a.recorded_at).getTime() - new Date(b.recorded_at).getTime())
          .map((p) => [p.latitude, p.longitude] as [number, number])
        setRoutePoints(trail)
      } catch {
        if (!cancelled) setRoutePoints([])
      }
    })()

    return () => {
      cancelled = true
    }
  }, [selected?.id, selected?.trip_id])

  const sourcePoint = routePoints[0] ?? null
  const destinationPoint =
    routePoints.length > 1
      ? routePoints[routePoints.length - 1]
      : hasCoords(selected?.latitude, selected?.longitude)
        ? ([selected!.latitude!, selected!.longitude!] as [number, number])
        : null

  const focusSource = () => {
    if (sourcePoint) {
      setFocusTarget([...sourcePoint] as [number, number])
      return
    }
    toast.info(
      'Source location',
      selected?.start_location
        ? `${selected.start_location} — no GPS point recorded yet for this trip.`
        : 'Select a vehicle on an active trip to view its source.',
    )
  }

  const focusDestination = () => {
    if (destinationPoint) {
      setFocusTarget([...destinationPoint] as [number, number])
      return
    }
    toast.info(
      'Destination',
      selected?.destination
        ? `${selected.destination} — waiting for live GPS near the destination.`
        : 'Select a vehicle on an active trip to view its destination.',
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
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <Card className="overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3 dark:border-white/5">
          <div>
            <p className="text-sm font-semibold text-zinc-900 dark:text-white">Live fleet map</p>
            <p className="text-xs text-zinc-500">
              Real GPS only · refreshes every 30s
              {data?.gps_ingest_enabled ? ' · device ingest enabled' : ' · device ingest off'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              icon={<Flag className="size-3.5" />}
              onClick={focusSource}
              disabled={!selected}
            >
              Source
            </Button>
            <Button
              variant="outline"
              size="sm"
              icon={<Navigation className="size-3.5" />}
              onClick={focusDestination}
              disabled={!selected}
            >
              Destination
            </Button>
            <Button variant="outline" size="sm" icon={<RefreshCw className="size-3.5" />} onClick={() => void reload()} loading={loading}>
              Refresh
            </Button>
          </div>
        </div>

        {selected && (selected.start_location || selected.destination) && (
          <div className="flex flex-wrap items-center gap-3 border-b border-zinc-100 bg-zinc-50/80 px-4 py-2 text-xs dark:border-white/5 dark:bg-white/[0.03]">
            <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
              <Flag className="size-3.5" />
              <strong>Source:</strong> {selected.start_location ?? '—'}
            </span>
            <Route className="size-3.5 text-zinc-400" />
            <span className="inline-flex items-center gap-1.5 text-sky-700 dark:text-sky-300">
              <Navigation className="size-3.5" />
              <strong>Destination:</strong> {selected.destination ?? '—'}
            </span>
            {selected.trip_number && (
              <Badge tone="info" className="ml-auto">
                Trip {selected.trip_number}
              </Badge>
            )}
          </div>
        )}

        {loading && !data ? (
          <Skeleton className="h-[420px] w-full rounded-none" />
        ) : withPosition.length === 0 ? (
          <div className="flex h-[420px] items-center justify-center p-6">
            <EmptyState
              icon={<MapPin />}
              title="No live positions yet"
              description="The map shows only real points from the API. Positions arrive when a driver shares location during an active trip, or when a GPS device pushes to the ingest endpoint."
            />
          </div>
        ) : (
          <div className="h-[420px] w-full">
            <MapContainer center={points[0] ?? INDIA_CENTER} zoom={12} className="h-full w-full" scrollWheelZoom>
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <FitBounds points={points} lockKey={withPosition.map((v) => v.id).sort().join(',')} />
              <FlyTo target={focusTarget} />
              {routePoints.length > 1 && (
                <Polyline positions={routePoints} pathOptions={{ color: '#0ea5e9', weight: 4, opacity: 0.75 }} />
              )}
              {sourcePoint && (
                <CircleMarker
                  center={sourcePoint}
                  radius={9}
                  pathOptions={{ color: '#047857', fillColor: '#10b981', fillOpacity: 0.9, weight: 2 }}
                >
                  <Popup>
                    <strong>Source</strong>
                    <p className="text-xs">{selected?.start_location ?? 'Trip start'}</p>
                  </Popup>
                </CircleMarker>
              )}
              {destinationPoint && (
                <CircleMarker
                  center={destinationPoint}
                  radius={9}
                  pathOptions={{ color: '#0369a1', fillColor: '#0ea5e9', fillOpacity: 0.9, weight: 2 }}
                >
                  <Popup>
                    <strong>Destination</strong>
                    <p className="text-xs">{selected?.destination ?? 'Latest / end point'}</p>
                  </Popup>
                </CircleMarker>
              )}
              {withPosition.map((v) => (
                <Marker
                  key={v.id}
                  position={[v.latitude!, v.longitude!]}
                  icon={vehicleDivIcon(v, selectedId === v.id)}
                  eventHandlers={{ click: () => setSelectedId(v.id) }}
                >
                  <Popup>
                    <VehiclePopup vehicle={v} />
                  </Popup>
                </Marker>
              ))}
            </MapContainer>
          </div>
        )}
      </Card>

      <Card className="flex max-h-[520px] flex-col overflow-hidden p-0">
        <div className="border-b border-zinc-100 px-4 py-3 dark:border-white/5">
          <p className="text-sm font-semibold text-zinc-900 dark:text-white">Vehicles</p>
          <p className="text-xs text-zinc-500">
            {withPosition.length} with position · {vehicles.length} active
          </p>
        </div>
        <ul className="flex-1 overflow-y-auto">
          {loading && !data
            ? [0, 1, 2].map((i) => (
                <li key={i} className="border-b border-zinc-100 p-4 dark:border-white/5">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="mt-2 h-3 w-1/2" />
                </li>
              ))
            : vehicles.map((v) => {
                const positioned = hasCoords(v.latitude, v.longitude)
                const stale = positioned && isStale(v.recorded_at)
                return (
                  <li key={v.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(v.id)}
                      className={cn(
                        'flex w-full flex-col gap-1 border-b border-zinc-100 px-4 py-3 text-left transition hover:bg-zinc-50 dark:border-white/5 dark:hover:bg-white/[0.03]',
                        selectedId === v.id && 'bg-wine-50/60 dark:bg-wine-500/10',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-zinc-900 dark:text-white">{v.registration_number}</span>
                        <Badge tone={toneFor(v.status)} dot>
                          {humanize(v.status)}
                        </Badge>
                      </div>
                      <p className="truncate text-xs text-zinc-500">
                        {v.driver_name ?? 'No driver'} · {v.branch_name}
                      </p>
                      {(v.start_location || v.destination) && (
                        <p className="truncate text-xs text-sky-700 dark:text-sky-300">
                          {v.start_location ?? '…'} → {v.destination ?? '…'}
                        </p>
                      )}
                      {positioned ? (
                        <p className={cn('flex items-center gap-1 text-xs', stale ? 'text-amber-600' : 'text-emerald-600')}>
                          <Navigation className="size-3" />
                          {v.speed_kmh != null ? `${formatNumber(v.speed_kmh)} km/h · ` : ''}
                          {timeAgo(v.recorded_at)}
                          {stale ? ' · stale' : ''}
                        </p>
                      ) : (
                        <p className="flex items-center gap-1 text-xs text-zinc-400">
                          <Radio className="size-3" /> No position reported
                        </p>
                      )}
                    </button>
                  </li>
                )
              })}
        </ul>
      </Card>
    </div>
  )
}

function VehiclePopup({ vehicle }: { vehicle: LiveVehicle }) {
  const stale = isStale(vehicle.recorded_at)
  return (
    <div className="min-w-[180px] space-y-1 text-sm">
      <p className="font-semibold">{vehicle.registration_number}</p>
      <p className="text-zinc-600">{vehicle.driver_name ?? 'No driver assigned'}</p>
      {vehicle.trip_number && (
        <p className="text-xs text-sky-700">
          Trip {vehicle.trip_number}
          {vehicle.start_location ? ` · from ${vehicle.start_location}` : ''}
          {vehicle.destination ? ` → ${vehicle.destination}` : ''}
        </p>
      )}
      <p className="text-xs text-zinc-500">
        Speed: {vehicle.speed_kmh != null ? `${formatNumber(vehicle.speed_kmh)} km/h` : '—'}
      </p>
      <p className={cn('text-xs', stale ? 'text-amber-600' : 'text-zinc-500')}>
        Updated {timeAgo(vehicle.recorded_at)}
        {stale ? ' (stale > 15 min)' : ''}
      </p>
    </div>
  )
}
