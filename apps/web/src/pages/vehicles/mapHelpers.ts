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
    vehicle.status === 'on_trip' ? '#0ea5e9' : vehicle.status === 'maintenance' ? '#d97706' : vehicle.status === 'inactive' ? '#71717a' : '#B8941F'
  const ring = selected ? '0 0 0 3px rgba(212,175,55,0.45)' : '0 2px 8px rgba(0,0,0,0.25)'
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

export const MAP_COLORS = {
  source: '#059669',
  destination: '#dc2626',
  planned: '#D4AF37',
  driven: '#2563eb',
}

export const TILE_URL = import.meta.env.VITE_MAP_TILE_URL ?? 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
export const TILE_ATTRIBUTION =
  import.meta.env.VITE_MAP_ATTRIBUTION ?? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'

/** Lettered map pin: "A" for the source, "B" for the destination. */
export function pinIcon(letter: string, color: string) {
  return L.divIcon({
    className: 'trip-pin',
    iconSize: [30, 40],
    iconAnchor: [15, 38],
    popupAnchor: [0, -34],
    html: `<svg width="30" height="40" viewBox="0 0 30 40" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))">
      <path d="M15 1C7.3 1 1 7.2 1 14.9 1 25.3 15 39 15 39s14-13.7 14-24.1C29 7.2 22.7 1 15 1z" fill="${color}" stroke="#fff" stroke-width="2"/>
      <text x="15" y="19.5" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="13" font-weight="700" fill="#fff">${letter}</text>
    </svg>`,
  })
}

export type LatLng = { lat: number; lng: number }

export function point(lat: number | null | undefined, lng: number | null | undefined): LatLng | null {
  return hasCoords(lat, lng) ? { lat: lat as number, lng: lng as number } : null
}

export function formatKm(km: number | null | undefined) {
  if (km == null || !Number.isFinite(km)) return '—'
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`
}

export function formatMinutes(min: number | null | undefined) {
  if (min == null || !Number.isFinite(min)) return '—'
  const m = Math.max(0, Math.round(min))
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return `${h} h ${m % 60 ? `${m % 60} min` : ''}`.trim()
}

/** Google Maps turn-by-turn directions (opens the app on phones). Falls back to place names when no coordinates. */
export function directionsUrl(to: LatLng | string, from?: LatLng | string | null) {
  const fmt = (p: LatLng | string) => (typeof p === 'string' ? p : `${p.lat},${p.lng}`)
  const params = new URLSearchParams({ api: '1', destination: fmt(to), travelmode: 'driving' })
  if (from) params.set('origin', fmt(from))
  return `https://www.google.com/maps/dir/?${params}`
}

/** Length of a path in km. */
export function pathKm(path: [number, number][]) {
  let m = 0
  for (let i = 1; i < path.length; i++) {
    m += distanceMeters({ lat: path[i - 1][0], lng: path[i - 1][1] }, { lat: path[i][0], lng: path[i][1] })
  }
  return m / 1000
}

/**
 * Progress of a vehicle along a planned road route: the nearest route point to the vehicle splits the
 * route into "done" and "remaining". Falls back to straight-line distance when there is no route.
 */
export function routeProgress(route: [number, number][] | null | undefined, at: LatLng | null, destination: LatLng | null) {
  if (!at) return null
  if (route && route.length > 1) {
    let best = 0
    let bestD = Infinity
    route.forEach(([lat, lng], i) => {
      const d = distanceMeters(at, { lat, lng })
      if (d < bestD) { bestD = d; best = i }
    })
    const total = pathKm(route)
    const remaining = pathKm(route.slice(best)) + bestD / 1000
    return { remainingKm: remaining, totalKm: total, pct: total > 0 ? Math.min(100, Math.max(0, ((total - remaining) / total) * 100)) : 0, offRouteM: bestD }
  }
  if (!destination) return null
  return { remainingKm: distanceMeters(at, destination) / 1000, totalKm: null, pct: null, offRouteM: null }
}
