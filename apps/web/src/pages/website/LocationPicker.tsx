import L from 'leaflet'
import { useMemo } from 'react'
import { MapContainer, Marker, TileLayer, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'

const pinIcon = L.divIcon({
  className: '',
  html: `<div style="width:18px;height:18px;border-radius:50% 50% 50% 0;background:#7f1d1d;transform:rotate(-45deg);border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35)"></div>`,
  iconSize: [18, 18],
  iconAnchor: [9, 18],
})

function ClickHandler({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(event) {
      onPick(event.latlng.lat, event.latlng.lng)
    },
  })
  return null
}

export function LocationPicker({
  latitude,
  longitude,
  onChange,
  disabled,
}: {
  latitude: number | null
  longitude: number | null
  onChange: (lat: number, lng: number) => void
  disabled?: boolean
}) {
  const center = useMemo<[number, number]>(
    () => [latitude ?? 13.0827, longitude ?? 80.2707],
    [latitude, longitude],
  )
  const hasMarker = latitude !== null && longitude !== null

  return (
    <div className="overflow-hidden rounded-2xl border border-zinc-200 dark:border-zinc-800">
      <MapContainer
        center={center}
        zoom={hasMarker ? 15 : 11}
        scrollWheelZoom={!disabled}
        className="h-48 w-full"
        key={`${center[0].toFixed(4)}-${center[1].toFixed(4)}`}
      >
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        {!disabled && <ClickHandler onPick={onChange} />}
        {hasMarker && <Marker position={[latitude!, longitude!]} icon={pinIcon} />}
      </MapContainer>
      <p className="bg-zinc-50 px-3 py-2 text-xs text-zinc-500 dark:bg-white/[0.02] dark:text-zinc-400">
        {disabled ? 'Location is read-only.' : 'Click the map to set the branch pin.'}
      </p>
    </div>
  )
}
