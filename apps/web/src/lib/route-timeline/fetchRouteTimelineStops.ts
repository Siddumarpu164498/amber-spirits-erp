import { api } from '@/lib/api'
import type { RouteTimelineResult, RouteTimelineStop } from './types'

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

export async function fetchRouteTimelineStops(
  source: string,
  destination: string,
): Promise<RouteTimelineResult> {
  const res = await api.get<{ data: ApiDto }>('/public/route-timeline', {
    params: { source: source.trim(), destination: destination.trim() },
  })
  return mapDto(res.data.data)
}