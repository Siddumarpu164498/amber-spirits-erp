import { useEffect, type ReactNode } from 'react'
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import { cn } from '@/lib/format'
import { INDIA_CENTER, MAP_COLORS, pinIcon, TILE_ATTRIBUTION, TILE_URL, type LatLng } from '../mapHelpers'
import 'leaflet/dist/leaflet.css'

const SOURCE_ICON = pinIcon('A', MAP_COLORS.source)
const DEST_ICON = pinIcon('B', MAP_COLORS.destination)

/** Keeps the map sized correctly inside modals/tabs that animate in, and fits it to the given points. */
function Fit({ points, fitKey }: { points: [number, number][]; fitKey: string }) {
  const map = useMap()
  useEffect(() => {
    const id = window.setTimeout(() => {
      map.invalidateSize()
      if (!points.length) map.setView(INDIA_CENTER, 5)
      else if (points.length === 1) map.setView(points[0], 14)
      else map.fitBounds(points, { padding: [40, 40], maxZoom: 15 })
    }, 60)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, fitKey])
  return null
}

function ClickHandler({ onClick }: { onClick: (p: LatLng) => void }) {
  useMapEvents({ click: (e) => onClick({ lat: e.latlng.lat, lng: e.latlng.lng }) })
  return null
}

export function FlyTo({ target, zoom = 15 }: { target: LatLng | null; zoom?: number }) {
  const map = useMap()
  useEffect(() => {
    if (target) map.flyTo([target.lat, target.lng], zoom, { duration: 0.8 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, target?.lat, target?.lng])
  return null
}

/**
 * Base map used across vehicle tracking. Always renders (India view when there is nothing to show),
 * fits itself to `fit` points, and can report clicks for picking a location.
 */
export function MapView({
  fit = [],
  fitKey,
  onMapClick,
  className,
  children,
  scrollWheelZoom = true,
}: {
  fit?: [number, number][]
  fitKey?: string
  onMapClick?: (p: LatLng) => void
  className?: string
  children?: ReactNode
  scrollWheelZoom?: boolean
}) {
  return (
    <div className={cn('relative isolate h-80 w-full overflow-hidden', className)}>
      <MapContainer center={fit[0] ?? INDIA_CENTER} zoom={fit.length ? 12 : 5} className={cn('h-full w-full', onMapClick && 'cursor-crosshair')} scrollWheelZoom={scrollWheelZoom}>
        <TileLayer attribution={TILE_ATTRIBUTION} url={TILE_URL} />
        <Fit points={fit} fitKey={fitKey ?? fit.map((p) => p.join(',')).join('|')} />
        {onMapClick && <ClickHandler onClick={onMapClick} />}
        {children}
      </MapContainer>
    </div>
  )
}

/** Source (A) and destination (B) pins, the planned road route (dashed gold) and the GPS track driven (solid blue). */
export function TripLayers({
  source,
  destination,
  sourceLabel,
  destinationLabel,
  planned,
  driven,
  draggable,
  onMoveSource,
  onMoveDestination,
}: {
  source: LatLng | null
  destination: LatLng | null
  sourceLabel?: string | null
  destinationLabel?: string | null
  planned?: [number, number][] | null
  driven?: [number, number][] | null
  draggable?: boolean
  onMoveSource?: (p: LatLng) => void
  onMoveDestination?: (p: LatLng) => void
}) {
  return (
    <>
      {planned && planned.length > 1 && (
        <>
          <Polyline positions={planned} pathOptions={{ color: '#ffffff', weight: 8, opacity: 0.7 }} />
          <Polyline positions={planned} pathOptions={{ color: MAP_COLORS.planned, weight: 5, opacity: 0.95, dashArray: '10 8' }} />
        </>
      )}
      {driven && driven.length > 1 && <Polyline positions={driven} pathOptions={{ color: MAP_COLORS.driven, weight: 5, opacity: 0.85 }} />}
      {source && (
        <Marker
          position={[source.lat, source.lng]}
          icon={SOURCE_ICON}
          draggable={draggable}
          eventHandlers={onMoveSource ? { dragend: (e) => { const ll = e.target.getLatLng(); onMoveSource({ lat: ll.lat, lng: ll.lng }) } } : undefined}
        >
          <Popup>
            <strong>Source</strong>
            <p className="text-xs">{sourceLabel ?? 'Trip start'}</p>
          </Popup>
        </Marker>
      )}
      {destination && (
        <Marker
          position={[destination.lat, destination.lng]}
          icon={DEST_ICON}
          draggable={draggable}
          eventHandlers={onMoveDestination ? { dragend: (e) => { const ll = e.target.getLatLng(); onMoveDestination({ lat: ll.lat, lng: ll.lng }) } } : undefined}
        >
          <Popup>
            <strong>Destination</strong>
            <p className="text-xs">{destinationLabel ?? 'Trip end'}</p>
          </Popup>
        </Marker>
      )}
    </>
  )
}

/** Small legend chip row shown under trip maps. */
export function MapLegend({ items }: { items: { color: string; label: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-500">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-1 w-5 rounded-full"
            style={item.dashed ? { backgroundImage: `repeating-linear-gradient(90deg, ${item.color} 0 6px, transparent 6px 10px)` } : { background: item.color }}
          />
          {item.label}
        </span>
      ))}
    </div>
  )
}
