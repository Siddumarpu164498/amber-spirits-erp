import L from 'leaflet'
import type { LiveVehicle } from '@/types/vehicles'

export const INDIA_CENTER: [number, number] = [20.5937, 78.9629]
export const STALE_MS = 15 * 60 * 1000

export function hasCoords(lat: number | null | undefined, lng: number | null | undefined): lat is number {
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)
}

export function isStale(recordedAt: string | null | undefined, now = Date.now()) {
  if (!recordedAt) return true
  return now - new Date(recordedAt).getTime() > STALE_MS
}

export function vehicleDivIcon(vehicle: Pick<LiveVehicle, 'status' | 'recorded_at'>, selected = false) {
  const stale = isStale(vehicle.recorded_at)
  const color =
    vehicle.status === 'on_trip' ? '#0ea5e9' : vehicle.status === 'maintenance' ? '#d97706' : vehicle.status === 'inactive' ? '#71717a' : '#7f1d1d'
  const ring = selected ? '0 0 0 3px rgba(127,29,29,0.35)' : '0 2px 8px rgba(0,0,0,0.25)'
  const pulse = vehicle.status === 'on_trip' && !stale ? 'animation:pulse 1.6s ease-in-out infinite;' : ''
  return L.divIcon({
    className: 'vehicle-marker',
    iconSize: [36, 36],
    iconAnchor: [18, 18],
    popupAnchor: [0, -18],
    html: `<div style="width:36px;height:36px;border-radius:9999px;background:${color};border:3px solid #fff;box-shadow:${ring};display:flex;align-items:center;justify-content:center;opacity:${stale ? 0.55 : 1};${pulse}">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 16H9m10 0h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-1.15-1.82l-3.1-1.45A2 2 0 0 0 15.9 5H8.1a2 2 0 0 0-1.85 1.23l-1.1 2.5A2 2 0 0 0 3 10.5V14a2 2 0 0 0 2 2h1"/><circle cx="7.5" cy="16.5" r="1.5"/><circle cx="16.5" cy="16.5" r="1.5"/></svg>
    </div>`,
  })
}

/** Haversine distance in metres. */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const toRad = (d: number) => (d * Math.PI) / 180
  const R = 6_371_000
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
