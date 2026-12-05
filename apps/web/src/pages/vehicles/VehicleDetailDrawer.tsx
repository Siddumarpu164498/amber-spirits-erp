import { MapPin, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { MapContainer, Polyline, TileLayer, Marker, useMap } from 'react-leaflet'
import L from 'leaflet'
import { DocumentsPanel } from '@/components/data/DocumentsPanel'
import { DateRangeFilter, rangeParams, type DateRangeValue } from '@/components/data/Filters'
import { humanize, toneFor } from '@/components/data/Stats'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { formatCurrency, formatDate, formatDateTime, formatNumber } from '@/lib/format'
import { vehicleService } from '@/services/vehicle.service'
import type { Vehicle } from '@/types/vehicles'
import { hasCoords, INDIA_CENTER } from './mapHelpers'
import 'leaflet/dist/leaflet.css'

function FitRoute({ points }: { points: [number, number][] }) {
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
    map.fitBounds(points, { padding: [32, 32], maxZoom: 15 })
  }, [map, points])
  return null
}

const routeIcon = L.divIcon({
  className: '',
  iconSize: [10, 10],
  iconAnchor: [5, 5],
  html: '<div style="width:10px;height:10px;border-radius:9999px;background:#7f1d1d;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.3)"></div>',
})

export function VehicleDetailDrawer({
  vehicle,
  canEditDocs,
  onClose,
}: {
  vehicle: Vehicle
  canEditDocs: boolean
  onClose: () => void
}) {
  const detail = useAsync(() => vehicleService.get(vehicle.id), [vehicle.id])
  const [range, setRange] = useState<DateRangeValue>({ range: 'today' })
  const history = useAsync(
    () => vehicleService.locations(vehicle.id, rangeParams(range)),
    [vehicle.id, range.range, range.from, range.to],
  )

  const points = useMemo(
    () =>
      (history.data?.data ?? [])
        .filter((p) => hasCoords(p.latitude, p.longitude))
        .map((p) => [p.latitude, p.longitude] as [number, number]),
    [history.data],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  const v = detail.data

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Vehicle details">
      <button type="button" className="absolute inset-0 bg-zinc-950/40 backdrop-blur-sm" aria-label="Close drawer" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-xl animate-slide-up flex-col overflow-hidden bg-white shadow-2xl sm:animate-scale-in dark:bg-zinc-900 dark:ring-1 dark:ring-white/10">
        <header className="flex items-start justify-between gap-3 border-b border-zinc-100 px-5 py-4 dark:border-white/5">
          <div>
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">{vehicle.registration_number}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <Badge tone={toneFor(vehicle.status)} dot>{humanize(vehicle.status)}</Badge>
              <span className="text-xs text-zinc-500">{vehicle.branch_name}</span>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="size-4" />
          </Button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          {detail.error && !v ? (
            <ErrorState message={errorMessage(detail.error)} onRetry={detail.reload} />
          ) : detail.loading && !v ? (
            <div className="space-y-3">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : v ? (
            <>
              <section className="grid grid-cols-2 gap-3 text-sm">
                <Info label="Type" value={humanize(v.vehicle_type)} />
                <Info label="Model" value={v.model ?? '—'} />
                <Info label="Fuel" value={v.fuel_type ? humanize(v.fuel_type) : '—'} />
                <Info label="Odometer" value={v.odometer_km != null ? `${formatNumber(v.odometer_km)} km` : '—'} />
                <Info label="Driver" value={v.driver_name ?? 'Unassigned'} />
                <Info label="Driver phone" value={v.driver_phone ?? '—'} />
                <Info label="Insurance expiry" value={v.insurance_expiry ? formatDate(v.insurance_expiry) : '—'} />
                <Info label="Next service" value={v.next_service_due ? formatDate(v.next_service_due) : v.next_scheduled_service ? formatDate(v.next_scheduled_service) : '—'} />
                <Info label="Last service" value={v.last_service_date ? formatDate(v.last_service_date) : '—'} />
                <Info label="GPS device" value={v.gps_device_id ?? '—'} />
                <Info label="Fuel this month" value={formatCurrency(Number(v.fuel_this_month))} />
                <Info label="Active trip" value={v.active_trip_number ?? 'None'} />
              </section>
              {v.notes && <p className="rounded-xl bg-zinc-50 p-3 text-sm text-zinc-600 dark:bg-white/[0.03] dark:text-zinc-300">{v.notes}</p>}

              <section className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {[
                  { label: 'Total km', value: formatNumber(Number(v.stats.total_km)) },
                  { label: 'Trips', value: formatNumber(v.stats.completed_trips) },
                  { label: 'Fuel cost', value: formatCurrency(Number(v.stats.total_fuel_cost)) },
                  { label: 'Litres', value: formatNumber(Number(v.stats.total_litres)) },
                  { label: 'Maintenance', value: formatCurrency(Number(v.stats.total_maintenance_cost)) },
                ].map((s) => (
                  <div key={s.label} className="rounded-xl border border-zinc-100 px-3 py-2 dark:border-white/5">
                    <p className="text-[11px] text-zinc-500 uppercase">{s.label}</p>
                    <p className="font-semibold text-zinc-900 dark:text-white">{s.value}</p>
                  </div>
                ))}
              </section>

              <section>
                <h3 className="mb-2 text-sm font-semibold text-zinc-900 dark:text-white">Documents (RC / insurance)</h3>
                <DocumentsPanel entityType="vehicle" entityId={v.id} canEdit={canEditDocs} docType="rc" title="RC & insurance" />
              </section>

              <section>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Route history</h3>
                  <DateRangeFilter value={range} onChange={setRange} className="justify-end" />
                </div>
                {history.error ? (
                  <ErrorState message={errorMessage(history.error)} onRetry={history.reload} />
                ) : history.loading && !history.data ? (
                  <Skeleton className="h-56 w-full" />
                ) : points.length === 0 ? (
                  <EmptyState
                    icon={<MapPin />}
                    title="No GPS points in this range"
                    description="History shows only real positions stored by the API (driver app sharing or GPS device ingest). Empty ranges mean no points were reported."
                  />
                ) : (
                  <div className="h-56 overflow-hidden rounded-2xl border border-zinc-100 dark:border-white/5">
                    <MapContainer center={points[0]} zoom={13} className="h-full w-full" scrollWheelZoom={false}>
                      <TileLayer
                        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                      />
                      <FitRoute points={points} />
                      <Polyline positions={points} pathOptions={{ color: '#7f1d1d', weight: 4, opacity: 0.85 }} />
                      <Marker position={points[0]} icon={routeIcon} />
                      <Marker position={points[points.length - 1]} icon={routeIcon} />
                    </MapContainer>
                  </div>
                )}
                {points.length > 0 && (
                  <p className="mt-1 text-xs text-zinc-500">{formatNumber(points.length)} real points</p>
                )}
              </section>

              <RecentList
                title="Recent trips"
                empty="No trips yet"
                rows={v.trips.map((t) => ({
                  id: t.id,
                  primary: t.trip_number,
                  secondary: `${t.start_location} → ${t.destination}`,
                  meta: `${humanize(t.status)}${t.distance_km != null ? ` · ${formatNumber(t.distance_km)} km` : ''}`,
                  badge: t.status,
                }))}
              />
              <RecentList
                title="Recent fuel"
                empty="No fuel logs"
                rows={v.fuel.map((f) => ({
                  id: f.id,
                  primary: formatDate(f.fill_date),
                  secondary: `${formatNumber(Number(f.litres))} L · ${formatCurrency(Number(f.amount))}`,
                  meta: f.station ?? 'Station not recorded',
                }))}
              />
              <RecentList
                title="Recent maintenance"
                empty="No maintenance records"
                rows={v.maintenance.map((m) => ({
                  id: m.id,
                  primary: m.service_type,
                  secondary: formatDate(m.service_date),
                  meta: `${humanize(m.status)} · ${formatCurrency(Number(m.cost))}`,
                  badge: m.status,
                }))}
              />
              {v.location_at && (
                <p className="text-xs text-zinc-500">
                  Last known position {formatDateTime(v.location_at)}
                  {v.location_source ? ` via ${humanize(String(v.location_source))}` : ''}
                </p>
              )}
            </>
          ) : null}
        </div>
      </aside>
    </div>
  )
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] tracking-wide text-zinc-500 uppercase">{label}</p>
      <p className="mt-0.5 text-zinc-900 dark:text-zinc-100">{value}</p>
    </div>
  )
}

function RecentList({
  title,
  empty,
  rows,
}: {
  title: string
  empty: string
  rows: { id: string; primary: string; secondary: string; meta: string; badge?: string }[]
}) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-zinc-900 dark:text-white">{title}</h3>
      {!rows.length ? (
        <p className="text-sm text-zinc-500">{empty}</p>
      ) : (
        <ul className="divide-y divide-zinc-100 rounded-2xl border border-zinc-100 dark:divide-white/5 dark:border-white/5">
          {rows.map((row) => (
            <li key={row.id} className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm">
              <div className="min-w-0">
                <p className="truncate font-medium text-zinc-900 dark:text-white">{row.primary}</p>
                <p className="truncate text-xs text-zinc-500">{row.secondary}</p>
                <p className="text-xs text-zinc-400">{row.meta}</p>
              </div>
              {row.badge && <Badge tone={toneFor(row.badge)}>{humanize(row.badge)}</Badge>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
