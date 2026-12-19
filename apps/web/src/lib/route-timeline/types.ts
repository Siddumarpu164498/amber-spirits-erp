export type RouteTimelineStopStatus = 'on_schedule' | 'delayed' | 'upcoming' | 'passed'

export type RouteTimelineStop = {
  id: string
  name: string
  lat: number
  lng: number
  position: number
  distanceKm: number
  estTimeLabel: string
  status: RouteTimelineStopStatus
  statusText: string
}

export type RouteTimelineResult = {
  sourceLabel: string
  destinationLabel: string
  totalDistanceKm: number
  totalDurationMin: number | null
  provider: 'google' | 'osrm'
  polyline: { lat: number; lng: number }[]
  stops: RouteTimelineStop[]
}