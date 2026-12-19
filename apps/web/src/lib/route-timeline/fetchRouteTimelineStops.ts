import { api } from '@/lib/api'
import type { RouteTimelineResult, RouteTimelineStop } from './types'
import { geocodeAddressIndia } from '@/pages/vehicles/geocodeIndia'
import { fetchOsrmRouteWithMilestones } from '@/pages/vehicles/routeOsrm'
import { fetchJsonWithTimeout } from '@/pages/vehicles/placeFetch'

type ApiDto = {
  source_label: string
  destination_label: string
  total_distance_km: number
  total_duration_min: number | null
  provider: 'google' | 'osrm'
  polyline: { lat: number; lng: number }[]
  stops: {
    id: string
    name: string
    lat: number
    lng: number
    position: number
    distance_km: number
    est_time_label: string
    status: RouteTimelineStop['status']
    status_text: string
  }[]
}

function mapDto(d: ApiDto): RouteTimelineResult {
  return {
    sourceLabel: d.source_label,
    destinationLabel: d.destination_label,
    totalDistanceKm: d.total_distance_km,
    totalDurationMin: d.total_duration_min,
    provider: d.provider,
    polyline: d.polyline,
    stops: d.stops.map((s) => ({
      id: s.id,
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      position: s.position,
      distanceKm: s.distance_km,
      estTimeLabel: s.est_time_label,
      status: s.status,
      statusText: s.status_text,
    })),
  }
}

async function geocodeNominatim(q: string) {
  const params = new URLSearchParams({
    q: q.includes('India') ? q : `${q}, India`,
    format: 'json',
    limit: '1',
    countrycodes: 'in',
  })
  const data = await fetchJsonWithTimeout<{ lat: string; lon: string }[]>(
    `https://nominatim.openstreetmap.org/search?${params}`,
    {
      headers: {
        'Accept-Language': 'en',
        'User-Agent': 'AmberSpirits-RouteTimeline/1.0',
      },
    },
    18_000,
  )
  if (!data?.[0]) return null
  return { lat: Number(data[0].lat), lng: Number(data[0].lon) }
}

function enrichTimes(
  stops: Omit<RouteTimelineStop, 'estTimeLabel' | 'status' | 'statusText'>[],
  durationS: number,
): RouteTimelineStop[] {
  const start = Date.now()
  return stops.map((s, index) => {
    const etaMs = start + (durationS > 0 ? durationS * 1000 * s.position : 0)
    const est = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(etaMs))
    const km = Math.round(s.distanceKm)
    const status: RouteTimelineStop['status'] = index === 0 ? 'passed' : 'upcoming'
    return {
      ...s,
      estTimeLabel: est,
      status,
      statusText: index === 0 ? `Start • ${km} km from origin` : `Est. ${est} • On schedule • ${km} km`,
    }
  })
}

async function fetchClientSide(source: string, destination: string): Promise<RouteTimelineResult> {
  const sourceLabel = source.trim()
  const destLabel = destination.trim()
  const sourcePos = (await geocodeNominatim(sourceLabel)) ?? (await geocodeAddressIndia(sourceLabel))
  const destPos = (await geocodeNominatim(destLabel)) ?? (await geocodeAddressIndia(destLabel))
  if (!sourcePos) throw new Error(`Could not find “${sourceLabel}”. Try a major city with state.`)
  if (!destPos) throw new Error(`Could not find “${destLabel}”. Try a major city with state.`)

  const route = await fetchOsrmRouteWithMilestones(sourcePos, destPos, sourceLabel, destLabel)
  const durationS =
    route.totalDistanceM > 0
      ? Math.round((route.totalDistanceM / 1000 / 55) * 3600)
      : 0

  const picked = route.milestones.map((m) => ({
    id: m.id,
    name: m.label,
    lat: m.lat,
    lng: m.lng,
    position: m.position,
    distanceKm: m.position * (route.totalDistanceM / 1000),
  }))

  return {
    sourceLabel: sourceLabel.split(',')[0]?.trim() ?? sourceLabel,
    destinationLabel: destLabel.split(',')[0]?.trim() ?? destLabel,
    totalDistanceKm: Math.round((route.totalDistanceM / 1000) * 10) / 10,
    totalDurationMin: durationS ? Math.round(durationS / 60) : null,
    provider: 'osrm',
    polyline: route.line.map(([lat, lng]) => ({ lat, lng })),
    stops: enrichTimes(picked, durationS),
  }
}

export async function fetchRouteTimelineStops(
  source: string,
  destination: string,
  options?: { preferBackend?: boolean },
): Promise<RouteTimelineResult> {
  const preferBackend = options?.preferBackend !== false
  if (preferBackend) {
    try {
      const res = await api.get<{ data: ApiDto }>('/public/route-timeline', {
        params: { source: source.trim(), destination: destination.trim() },
      })
      return mapDto(res.data.data)
    } catch {
      /* client fallback */
    }
  }
  return fetchClientSide(source, destination)
}