import { Building2, Clock, Crosshair, History, LoaderCircle, MapPin, MousePointerClick, Navigation, Route, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui/Field'
import { useClickOutside } from '@/hooks/useClickOutside'
import { useDebounce } from '@/hooks/useDebounce'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/format'
import { vehicleService } from '@/services/vehicle.service'
import type { Place, RoadRoute } from '@/types/vehicles'
import { formatKm, formatMinutes, MAP_COLORS, point, type LatLng } from '../mapHelpers'
import { MapLegend, MapView, TripLayers } from './MapView'

/** One end of a trip as edited in a form: the name people read and, once picked, its position. */
export interface PlaceValue {
  text: string
  lat: number | null
  lng: number | null
}

export const emptyPlace = (): PlaceValue => ({ text: '', lat: null, lng: null })

const KIND_ICON = { branch: Building2, recent: History, search: MapPin, gps: Crosshair, map: MousePointerClick } as const

function PlaceInput({
  label,
  value,
  onChange,
  saved,
  near,
  error,
  accent,
  picking,
  onPickOnMap,
}: {
  label: string
  value: PlaceValue
  onChange: (value: PlaceValue) => void
  saved: Place[]
  near: LatLng | null
  error?: string
  accent: string
  picking: boolean
  onPickOnMap: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [results, setResults] = useState<Place[]>([])
  const [searching, setSearching] = useState(false)
  const [locating, setLocating] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const query = useDebounce(value.text.trim(), 450)
  const located = value.lat != null && value.lng != null
  useClickOutside(ref, () => setOpen(false), open)

  useEffect(() => {
    if (!open || located || query.length < 3) {
      setResults([])
      return
    }
    let cancelled = false
    setSearching(true)
    setProblem(null)
    vehicleService
      .searchPlaces(query, near)
      .then((places) => !cancelled && setResults(places))
      .catch((err) => !cancelled && setProblem(errorMessage(err)))
      .finally(() => !cancelled && setSearching(false))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, open, located])

  const choose = (place: Place) => {
    onChange({ text: place.short, lat: place.lat, lng: place.lng })
    setOpen(false)
  }

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setProblem('This browser cannot share your location.')
      return
    }
    setLocating(true)
    setProblem(null)
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude
        const lng = pos.coords.longitude
        try {
          const place = await vehicleService.reversePlace(lat, lng)
          onChange({ text: place.short, lat, lng })
        } catch {
          onChange({ text: `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng })
        } finally {
          setLocating(false)
          setOpen(false)
        }
      },
      (err) => {
        setLocating(false)
        setProblem(err.code === err.PERMISSION_DENIED ? 'Location permission was denied.' : 'Could not get your location.')
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    )
  }

  const text = value.text.trim().toLowerCase()
  const quick = saved.filter((p) => !text || located || p.short.toLowerCase().includes(text) || p.label.toLowerCase().includes(text)).slice(0, 6)

  return (
    <div ref={ref} className="relative">
      <Input
        label={label}
        kind="text"
        required
        value={value.text}
        placeholder="Search a place, depot or address"
        icon={<span className="inline-block size-3 rounded-full ring-2 ring-white" style={{ background: accent }} />}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          onChange({ text: e.target.value, lat: null, lng: null })
          setOpen(true)
        }}
        error={error}
        autoComplete="off"
        trailing={
          value.text ? (
            <button type="button" onClick={() => onChange(emptyPlace())} className="rounded-lg p-2 text-zinc-400 hover:text-zinc-600" aria-label={`Clear ${label}`}>
              <X className="size-4" />
            </button>
          ) : undefined
        }
      />
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {located ? (
          <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
            <MapPin className="size-3.5" /> On map · {value.lat!.toFixed(4)}, {value.lng!.toFixed(4)}
          </span>
        ) : value.text.trim().length >= 2 ? (
          <span className="text-amber-700 dark:text-amber-400">Not on the map yet: pick a suggestion or tap the map</span>
        ) : null}
        <button
          type="button"
          onClick={onPickOnMap}
          className={cn('inline-flex items-center gap-1 font-medium', picking ? 'text-wine-700 dark:text-wine-300' : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200')}
        >
          <MousePointerClick className="size-3.5" /> {picking ? 'Tap the map now…' : 'Pick on map'}
        </button>
      </div>

      {open && (
        <div className="absolute inset-x-0 top-[4.6rem] z-[1200] max-h-72 overflow-y-auto rounded-xl border border-zinc-200 bg-white py-1 shadow-xl dark:border-white/10 dark:bg-zinc-900">
          <button
            type="button"
            onClick={useMyLocation}
            className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm font-medium text-wine-700 hover:bg-zinc-50 dark:text-wine-300 dark:hover:bg-white/5"
          >
            {locating ? <LoaderCircle className="size-4 animate-spin" /> : <Crosshair className="size-4" />}
            Use my current location
          </button>
          {quick.length > 0 && <p className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-zinc-400 uppercase">Saved places</p>}
          {quick.map((place) => {
            const Icon = KIND_ICON[place.kind ?? 'search']
            return (
              <button key={`${place.kind}-${place.lat}-${place.lng}-${place.short}`} type="button" onClick={() => choose(place)} className="flex w-full items-start gap-2.5 px-3 py-2 text-left hover:bg-zinc-50 dark:hover:bg-white/5">
                <Icon className="mt-0.5 size-4 shrink-0 text-zinc-400" />
                <span className="min-w-0">
                  <span className="block truncate text-sm text-zinc-900 dark:text-white">{place.short}</span>
                  {place.label !== place.short && <span className="block truncate text-xs text-zinc-500">{place.label}</span>}
                </span>
              </button>
            )
          })}
          {!located && query.length >= 3 && (
            <p className="flex items-center gap-1.5 px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-zinc-400 uppercase">
              <Search className="size-3" /> Search results {searching && <LoaderCircle className="size-3 animate-spin" />}
            </p>
          )}
          {results.map((place) => (
            <button key={`${place.lat}-${place.lng}`} type="button" onClick={() => choose(place)} className="flex w-full items-start gap-2.5 px-3 py-2 text-left hover:bg-zinc-50 dark:hover:bg-white/5">
              <MapPin className="mt-0.5 size-4 shrink-0 text-zinc-400" />
              <span className="min-w-0">
                <span className="block truncate text-sm text-zinc-900 dark:text-white">{place.short}</span>
                <span className="block truncate text-xs text-zinc-500">{place.label}</span>
              </span>
            </button>
          ))}
          {!located && !searching && query.length >= 3 && results.length === 0 && !problem && (
            <p className="px-3 py-2 text-xs text-zinc-500">No match. Try a nearby landmark or area name, or tap the map.</p>
          )}
          {!located && value.text.trim().length > 0 && value.text.trim().length < 3 && <p className="px-3 py-2 text-xs text-zinc-500">Type at least 3 letters to search.</p>}
          {problem && <p className="px-3 py-2 text-xs text-red-600">{problem}</p>}
        </div>
      )}
    </div>
  )
}

/**
 * Source + destination editor for a trip: two place searches, one map (tap or drag pins to adjust)
 * and the planned road route with distance and driving time.
 */
export function TripPlacesEditor({
  source,
  destination,
  onChange,
  branchId,
  errors = {},
  onRoute,
}: {
  source: PlaceValue
  destination: PlaceValue
  onChange: (next: { source: PlaceValue; destination: PlaceValue }) => void
  branchId?: string | null
  errors?: { start_location?: string; destination?: string }
  onRoute?: (route: RoadRoute | null) => void
}) {
  const [saved, setSaved] = useState<Place[]>([])
  const [picking, setPicking] = useState<'source' | 'destination' | null>(null)
  const [route, setRoute] = useState<RoadRoute | null>(null)
  const [routing, setRouting] = useState(false)
  const [routeProblem, setRouteProblem] = useState<string | null>(null)

  useEffect(() => {
    vehicleService.savedPlaces(branchId ? { branch_id: branchId } : {}).then(setSaved).catch(() => setSaved([]))
  }, [branchId])

  const a = point(source.lat, source.lng)
  const b = point(destination.lat, destination.lng)

  useEffect(() => {
    setRoute(null)
    setRouteProblem(null)
    onRoute?.(null)
    if (!a || !b) return
    let cancelled = false
    setRouting(true)
    vehicleService
      .roadRoute(a, b)
      .then((r) => {
        if (cancelled) return
        setRoute(r)
        onRoute?.(r)
      })
      .catch((err) => !cancelled && setRouteProblem(errorMessage(err)))
      .finally(() => !cancelled && setRouting(false))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a?.lat, a?.lng, b?.lat, b?.lng])

  const placeAt = async (which: 'source' | 'destination', p: LatLng) => {
    const provisional: PlaceValue = { text: `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`, lat: p.lat, lng: p.lng }
    const apply = (value: PlaceValue) => onChange(which === 'source' ? { source: value, destination } : { source, destination: value })
    apply(provisional)
    try {
      const place = await vehicleService.reversePlace(p.lat, p.lng)
      apply({ text: place.short, lat: p.lat, lng: p.lng })
    } catch {
      /* keep the coordinates as the name */
    }
  }

  const onMapClick = (p: LatLng) => {
    const which = picking ?? (!a ? 'source' : !b ? 'destination' : null)
    if (!which) return
    setPicking(null)
    void placeAt(which, p)
  }

  const fit: [number, number][] = route?.geometry.length ? route.geometry : [a, b].filter((x): x is LatLng => !!x).map((x) => [x.lat, x.lng])
  const hint = picking
    ? `Tap the map to set the ${picking === 'source' ? 'source (A)' : 'destination (B)'}`
    : !a
      ? 'Tap the map to set the source (A), or search above'
      : !b
        ? 'Tap the map to set the destination (B), or search above'
        : 'Drag A or B to fine-tune'

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <PlaceInput
          label="From (source)"
          value={source}
          onChange={(value) => onChange({ source: value, destination })}
          saved={saved}
          near={b}
          error={errors.start_location}
          accent={MAP_COLORS.source}
          picking={picking === 'source'}
          onPickOnMap={() => setPicking((p) => (p === 'source' ? null : 'source'))}
        />
        <PlaceInput
          label="To (destination)"
          value={destination}
          onChange={(value) => onChange({ source, destination: value })}
          saved={saved}
          near={a}
          error={errors.destination}
          accent={MAP_COLORS.destination}
          picking={picking === 'destination'}
          onPickOnMap={() => setPicking((p) => (p === 'destination' ? null : 'destination'))}
        />
      </div>

      <div className="overflow-hidden rounded-xl border border-zinc-200 dark:border-white/10">
        <MapView fit={fit} fitKey={`${a?.lat},${a?.lng},${b?.lat},${b?.lng},${route?.geometry.length ?? 0}`} onMapClick={onMapClick} className="h-64 sm:h-72">
          <TripLayers
            source={a}
            destination={b}
            sourceLabel={source.text}
            destinationLabel={destination.text}
            planned={route?.geometry}
            draggable
            onMoveSource={(p) => void placeAt('source', p)}
            onMoveDestination={(p) => void placeAt('destination', p)}
          />
        </MapView>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 bg-zinc-50/80 px-3 py-2 text-xs dark:border-white/5 dark:bg-white/[0.03]">
          <span className="inline-flex items-center gap-1.5 text-zinc-500">
            <MousePointerClick className="size-3.5" /> {hint}
          </span>
          {routing ? (
            <span className="inline-flex items-center gap-1.5 text-zinc-500"><LoaderCircle className="size-3.5 animate-spin" /> Finding road route…</span>
          ) : route ? (
            <span className="inline-flex items-center gap-3 font-medium text-zinc-800 dark:text-zinc-100">
              <span className="inline-flex items-center gap-1"><Route className="size-3.5 text-wine-600" /> {formatKm(route.distance_km)} by road</span>
              <span className="inline-flex items-center gap-1"><Clock className="size-3.5 text-wine-600" /> ~{formatMinutes(route.duration_min)}</span>
            </span>
          ) : routeProblem ? (
            <span className="text-amber-700 dark:text-amber-400">{routeProblem}</span>
          ) : null}
        </div>
      </div>
      {(a || b) && (
        <MapLegend
          items={[
            { color: MAP_COLORS.source, label: 'A · Source' },
            { color: MAP_COLORS.destination, label: 'B · Destination' },
            { color: MAP_COLORS.planned, label: 'Planned road route', dashed: true },
          ]}
        />
      )}
      {!a && !b && (
        <p className="inline-flex items-center gap-1.5 text-xs text-zinc-500">
          <Navigation className="size-3.5" /> Placing both points on the map gives the driver directions and lets you follow progress live.
        </p>
      )}
    </div>
  )
}
