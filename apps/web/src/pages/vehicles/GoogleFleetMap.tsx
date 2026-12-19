import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  APIProvider,
  ColorScheme,
  ControlPosition,
  Map,
  Marker,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps'
import { GoogleMapsApiBanner } from './GoogleMapsApiBanner'
import { IndiaFleetMap } from './IndiaFleetMap'
import type { LiveVehicle } from '@/types/vehicles'
import { RouteProgressTimeline, type RouteTimelineItem } from '@/components/tracking/RouteProgressTimeline'
import { geocodeAddressIndia, type LatLng } from './geocodeIndia'
import { GoogleMapsIndiaChrome } from './GoogleMapsIndiaChrome'
import {
  DEST_PIN_URL,
  hasCoords,
  INDIA_DEFAULT_ZOOM,
  INDIA_LAT_LNG,
  SOURCE_PIN_URL,
} from './mapHelpers'
import { useGooglePlacesAutocomplete } from './useGooglePlacesAutocomplete'

const INDIA_BOUNDS = { north: 35.5133, south: 6.4627, west: 68.1097, east: 97.3956 }
function FitTripView({
  vehiclePoints,
  source,
  destination,
  lockKey,
}: {
  vehiclePoints: google.maps.LatLngLiteral[]
  source: google.maps.LatLngLiteral | null
  destination: google.maps.LatLngLiteral | null
  lockKey: string
}) {
  const map = useMap()
  useEffect(() => {
    if (!map) return
    const bounds = new google.maps.LatLngBounds()
    let has = false
    for (const p of vehiclePoints) {
      bounds.extend(p)
      has = true
    }
    if (source) {
      bounds.extend(source)
      has = true
    }
    if (destination) {
      bounds.extend(destination)
      has = true
    }
    if (!has) {
      map.setCenter(INDIA_LAT_LNG)
      map.setZoom(INDIA_DEFAULT_ZOOM)
      return
    }
    map.fitBounds(bounds, 64)
  }, [map, lockKey, vehiclePoints, source, destination])
  return null
}

function TripDirections({
  origin,
  destination,
  routeKey,
}: {
  origin: google.maps.LatLngLiteral
  destination: google.maps.LatLngLiteral
  routeKey: string
}) {
  const map = useMap()
  const routes = useMapsLibrary('routes')

  useEffect(() => {
    if (!map || !routes) return
    const service = new routes.DirectionsService()
    const renderer = new routes.DirectionsRenderer({
      map,
      suppressMarkers: true,
      polylineOptions: { strokeColor: '#4285F4', strokeWeight: 6, strokeOpacity: 0.92 },
    })
    service.route(
      { origin, destination, travelMode: google.maps.TravelMode.DRIVING, region: 'IN' },
      (result, status) => {
        if (status === google.maps.DirectionsStatus.OK && result) renderer.setDirections(result)
      },
    )
    return () => renderer.setMap(null)
  }, [map, routes, origin, destination, routeKey])

  return null
}

function GoogleGeocode({
  startText,
  destText,
  applyNonce,
  onGeocoded,
}: {
  startText: string | null | undefined
  destText: string | null | undefined
  applyNonce: number
  onGeocoded: (v: { source: LatLng | null; dest: LatLng | null }) => void
}) {
  const geocoding = useMapsLibrary('geocoding')

  const geocodePair = useCallback(
    (start: string | null | undefined, dest: string | null | undefined) => {
      if (!geocoding) return
      const geocoder = new geocoding.Geocoder()

      const geocodeOne = (text: string | null | undefined) =>
        new Promise<LatLng | null>((resolve) => {
          const t = text?.trim()
          if (!t) {
            resolve(null)
            return
          }
          geocoder.geocode({ address: `${t}, India`, region: 'IN' }, (results, status) => {
            if (status !== 'OK' || !results?.[0]) {
              resolve(null)
              return
            }
            const loc = results[0].geometry.location
            resolve({ lat: loc.lat(), lng: loc.lng() })
          })
        })

      void Promise.all([geocodeOne(start), geocodeOne(dest)]).then(([source, dest]) => onGeocoded({ source, dest }))
    },
    [geocoding, onGeocoded],
  )

  useEffect(() => {
    geocodePair(startText, destText)
  }, [geocodePair, startText, destText])

  useEffect(() => {
    if (!applyNonce) return
    geocodePair(startText, destText)
  }, [applyNonce, geocodePair, startText, destText])

  return null
}

function ResetIndiaView({ trigger, searchPan }: { trigger: number; searchPan: LatLng | null }) {
  const map = useMap()
  useEffect(() => {
    if (!map || trigger === 0) return
    map.setCenter(INDIA_LAT_LNG)
    map.setZoom(INDIA_DEFAULT_ZOOM)
  }, [map, trigger])
  useEffect(() => {
    if (!map || !searchPan) return
    map.panTo(searchPan)
    map.setZoom(12)
  }, [map, searchPan])
  return null
}

function GoogleFleetMapLayers({
  vehicles,
  selectedId,
  onSelectVehicle,
  routePoints,
  startLocation,
  destination,
  focusTarget,
  boundsLockKey,
  indiaResetTrigger,
  searchPan,
  routeApplyNonce,
  pinnedSource,
  pinnedDest,
}: {
  vehicles: LiveVehicle[]
  selectedId: string | null
  onSelectVehicle: (id: string) => void
  routePoints: [number, number][]
  startLocation?: string | null
  destination?: string | null
  focusTarget: [number, number] | null
  boundsLockKey: string
  indiaResetTrigger: number
  searchPan: LatLng | null
  routeApplyNonce: number
  pinnedSource?: LatLng | null
  pinnedDest?: LatLng | null
}) {
  const map = useMap()
  const [geocoded, setGeocoded] = useState<{ source: LatLng | null; dest: LatLng | null }>({
    source: null,
    dest: null,
  })
  const onGeocoded = useCallback((v: { source: LatLng | null; dest: LatLng | null }) => setGeocoded(v), [])

  const gpsSource = routePoints[0] ? { lat: routePoints[0][0], lng: routePoints[0][1] } : null
  const gpsDest =
    routePoints.length > 1
      ? { lat: routePoints[routePoints.length - 1]![0], lng: routePoints[routePoints.length - 1]![1] }
      : null

  const sourcePos = pinnedSource ?? geocoded.source ?? gpsSource
  const destPos = pinnedDest ?? geocoded.dest ?? gpsDest

  const vehiclePoints = useMemo(
    () =>
      vehicles
        .filter((v) => hasCoords(v.latitude, v.longitude))
        .map((v) => ({ lat: v.latitude!, lng: v.longitude! })),
    [vehicles],
  )

  const routeKey = `${startLocation ?? ''}|${destination ?? ''}|${boundsLockKey}|${routeApplyNonce}`

  useEffect(() => {
    if (!map || !focusTarget) return
    map.panTo({ lat: focusTarget[0], lng: focusTarget[1] })
    map.setZoom(14)
  }, [map, focusTarget])

  useEffect(() => {
    if (pinnedSource && pinnedDest) {
      setGeocoded({ source: pinnedSource, dest: pinnedDest })
    }
  }, [pinnedSource, pinnedDest, routeApplyNonce])

  return (
    <>
      <ResetIndiaView trigger={indiaResetTrigger} searchPan={searchPan} />
      {!pinnedSource || !pinnedDest ? (
        <GoogleGeocode
          startText={startLocation}
          destText={destination}
          applyNonce={routeApplyNonce}
          onGeocoded={onGeocoded}
        />
      ) : null}
      <FitTripView
        vehiclePoints={vehiclePoints}
        source={sourcePos}
        destination={destPos}
        lockKey={routeKey}
      />
      {sourcePos && destPos ? (
        <TripDirections origin={sourcePos} destination={destPos} routeKey={routeKey} />
      ) : null}
      {sourcePos ? (
        <Marker
          position={sourcePos}
          title={`Source: ${startLocation ?? 'Starting point'}`}
          icon={{
            url: SOURCE_PIN_URL,
            scaledSize: new google.maps.Size(40, 52),
            anchor: new google.maps.Point(20, 52),
          }}
        />
      ) : null}
      {destPos ? (
        <Marker
          position={destPos}
          title={`Destination: ${destination ?? 'End point'}`}
          icon={{
            url: DEST_PIN_URL,
            scaledSize: new google.maps.Size(40, 52),
            anchor: new google.maps.Point(20, 52),
          }}
        />
      ) : null}
      {vehicles
        .filter((v) => hasCoords(v.latitude, v.longitude))
        .map((v) => (
          <Marker
            key={v.id}
            position={{ lat: v.latitude!, lng: v.longitude! }}
            title={`${v.registration_number} · ${v.driver_name ?? 'No driver'}`}
            onClick={() => onSelectVehicle(v.id)}
            label={
              selectedId === v.id
                ? { text: '●', color: '#7f1d1d', fontWeight: 'bold' }
                : { text: '●', color: '#3f3f46', fontWeight: 'bold' }
            }
          />
        ))}
    </>
  )
}

function PlacesBindings({
  sourceRef,
  destRef,
  onSourcePlace,
  onDestPlace,
  directionsMode,
}: {
  sourceRef: React.RefObject<HTMLInputElement | null>
  destRef: React.RefObject<HTMLInputElement | null>
  onSourcePlace: (address: string, lat: number, lng: number) => void
  onDestPlace: (address: string, lat: number, lng: number) => void
  directionsMode: boolean
}) {
  useGooglePlacesAutocomplete(sourceRef, onSourcePlace, directionsMode)
  useGooglePlacesAutocomplete(destRef, onDestPlace, directionsMode)
  return null
}

export type FleetMapProps = {
  vehicles: LiveVehicle[]
  selectedId: string | null
  onSelectVehicle: (id: string) => void
  routePoints: [number, number][]
  startLocation?: string | null
  destination?: string | null
  focusTarget: [number, number] | null
  boundsLockKey: string
  searchQuery: string
  onSearchQueryChange: (value: string) => void
  sourceInput: string
  destinationInput: string
  onSourceInputChange: (value: string) => void
  onDestinationInputChange: (value: string) => void
  directionsMode: boolean
  onDirectionsModeChange: (open: boolean) => void
  routeApplyNonce: number
  onShowRoute: () => void
  /** Hide duplicate “add API key” banner when parent already shows setup UI */
  suppressSetupBanner?: boolean
  /** Honest dev map copy (no “Search Google Maps” placeholders) */
  previewMapMode?: boolean
  suppressMapRouteTimeline?: boolean
}

function GoogleFleetMapInner(props: FleetMapProps) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? ''
  const hasKey = Boolean(apiKey)
  const [indiaResetTrigger, setIndiaResetTrigger] = useState(0)
  const [searchPan, setSearchPan] = useState<LatLng | null>(null)
  const [routeLoading, setRouteLoading] = useState(false)
  const [routeError, setRouteError] = useState<string | null>(null)
  const [pinnedSource, setPinnedSource] = useState<LatLng | null>(null)
  const [pinnedDest, setPinnedDest] = useState<LatLng | null>(null)
  const [routeTimelineItems, setRouteTimelineItems] = useState<RouteTimelineItem[]>([])
  const sourceRef = useRef<HTMLInputElement>(null)
  const destRef = useRef<HTMLInputElement>(null)

  /** Always use directions inputs when filled; otherwise fall back to selected trip. */
  const routeSource =
    props.directionsMode || props.sourceInput.trim()
      ? props.sourceInput
      : props.startLocation
  const routeDest =
    props.directionsMode || props.destinationInput.trim()
      ? props.destinationInput
      : props.destination

  const handleShowRoute = useCallback(async () => {
    const srcText = routeSource?.trim() ?? ''
    const dstText = routeDest?.trim() ?? ''
    if (!srcText || !dstText || routeLoading) return

    setRouteLoading(true)
    setRouteError(null)

    try {
      const [source, dest] = await Promise.all([
        pinnedSource ?? geocodeAddressIndia(srcText),
        pinnedDest ?? geocodeAddressIndia(dstText),
      ])

      if (!source || !dest) {
        setRouteError('Could not locate both places. Pick each city from the suggestion list, then try again.')
        return
      }

      setPinnedSource(source)
      setPinnedDest(dest)
      props.onShowRoute()
      props.onDirectionsModeChange(false)
    } catch {
      setRouteError('Route lookup timed out. Check your network and try again.')
    } finally {
      setRouteLoading(false)
    }
  }, [props, routeSource, routeDest, pinnedSource, pinnedDest, routeLoading])

  useEffect(() => {
    if (!routeLoading) return
    const safety = window.setTimeout(() => {
      setRouteLoading(false)
      setRouteError((e) => e ?? 'Route lookup took too long. Try picking both cities from the suggestions.')
    }, 16_000)
    return () => window.clearTimeout(safety)
  }, [routeLoading])

  const mapLayersProps = {
    ...props,
    startLocation: routeSource,
    destination: routeDest,
    indiaResetTrigger,
    searchPan,
    routeApplyNonce: props.routeApplyNonce,
  }

  const onSearchSubmit = useCallback(() => {
    const q = props.searchQuery.trim()
    if (!q) {
      setIndiaResetTrigger((n) => n + 1)
      return
    }
    void geocodeAddressIndia(q).then((pt) => {
      if (pt) setSearchPan(pt)
    })
  }, [props.searchQuery])

  const swapPoints = useCallback(() => {
    const s = props.sourceInput
    const ps = pinnedSource
    const pd = pinnedDest
    props.onSourceInputChange(props.destinationInput)
    props.onDestinationInputChange(s)
    setPinnedSource(pd)
    setPinnedDest(ps)
  }, [props, pinnedSource, pinnedDest])

  const mapId = import.meta.env.VITE_GOOGLE_MAP_ID?.trim() || undefined

  const chrome = (
    <GoogleMapsIndiaChrome
      searchQuery={props.searchQuery}
      onSearchQueryChange={props.onSearchQueryChange}
      onSearchSubmit={onSearchSubmit}
      onSearchPlaceSelect={(label, lat, lng) => {
        props.onSearchQueryChange(label)
        setSearchPan({ lat, lng })
      }}
      source={props.sourceInput}
      destination={props.destinationInput}
      onSourceChange={(v) => {
        props.onSourceInputChange(v)
        setPinnedSource(null)
        setRouteError(null)
        setRouteTimelineItems([])
      }}
      onDestinationChange={(v) => {
        props.onDestinationInputChange(v)
        setPinnedDest(null)
        setRouteError(null)
        setRouteTimelineItems([])
      }}
      onSourcePlaceSelect={(label, lat, lng) => {
        props.onSourceInputChange(label)
        setPinnedSource({ lat, lng })
        setRouteError(null)
      }}
      onDestinationPlaceSelect={(label, lat, lng) => {
        props.onDestinationInputChange(label)
        setPinnedDest({ lat, lng })
        setRouteError(null)
      }}
      directionsMode={props.directionsMode}
      onDirectionsModeChange={props.onDirectionsModeChange}
      onSwapPoints={swapPoints}
      onShowRoute={props.directionsMode ? handleShowRoute : undefined}
      routeLoading={routeLoading}
      routeError={routeError}
      hasGoogleApiKey={hasKey}
      previewMapMode={props.previewMapMode}
      sourceInputRef={sourceRef}
      destinationInputRef={destRef}
    />
  )

  const showRoutePanel =
    !props.suppressMapRouteTimeline && props.routeApplyNonce > 0 && routeTimelineItems.length > 0

  if (!hasKey) {
    return (
      <div className="relative flex h-full min-h-[min(48vh,520px)] w-full flex-1 flex-col bg-[#e8e4e0] dark:bg-zinc-950">
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 [&>*]:pointer-events-auto">{chrome}</div>
        {!props.suppressSetupBanner ? <GoogleMapsApiBanner /> : null}
        {showRoutePanel ? (
          <div className="relative z-10 shrink-0 pointer-events-auto pt-[3.15rem]">
            <RouteProgressTimeline variant="panel" density="compact" items={routeTimelineItems} title="Main route stops" showTripStrip={false} />
          </div>
        ) : null}
        <div className="relative min-h-[min(42vh,480px)] flex-1 basis-0">
          <IndiaFleetMap
            {...props}
            startLocation={routeSource}
            destination={routeDest}
            googleStyle
            indiaResetTrigger={indiaResetTrigger}
            searchPan={searchPan}
            routeApplyNonce={props.routeApplyNonce}
            pinnedSource={pinnedSource}
            pinnedDest={pinnedDest}
            onRouteTimelineItems={setRouteTimelineItems}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="relative h-full w-full min-h-[480px] bg-[#e8e4e0] dark:bg-zinc-950">
      {chrome}
      <APIProvider apiKey={apiKey} libraries={['routes', 'geocoding', 'places']}>
        <Map
          defaultCenter={INDIA_LAT_LNG}
          defaultZoom={INDIA_DEFAULT_ZOOM}
          gestureHandling="greedy"
          colorScheme={ColorScheme.LIGHT}
          fullscreenControl={false}
          mapTypeControl
          streetViewControl
          zoomControl
          scaleControl
          clickableIcons
          style={{ width: '100%', height: '100%' }}
          restriction={{ latLngBounds: INDIA_BOUNDS, strictBounds: true }}
          mapTypeId="roadmap"
          {...(mapId ? { mapId } : {})}
          mapTypeControlOptions={{ position: ControlPosition.BLOCK_END_INLINE_START }}
          zoomControlOptions={{ position: ControlPosition.RIGHT_CENTER }}
          streetViewControlOptions={{ position: ControlPosition.RIGHT_BOTTOM }}
        >
          <PlacesBindings
            sourceRef={sourceRef}
            destRef={destRef}
            directionsMode={props.directionsMode}
            onSourcePlace={(address, _lat, _lng) => props.onSourceInputChange(address)}
            onDestPlace={(address, _lat, _lng) => props.onDestinationInputChange(address)}
          />
          <GoogleFleetMapLayers {...mapLayersProps} pinnedSource={pinnedSource} pinnedDest={pinnedDest} />
        </Map>
      </APIProvider>
    </div>
  )
}

export function GoogleFleetMap(props: FleetMapProps) {
  return <GoogleFleetMapInner {...props} />
}