import {
  ArrowLeftRight,
  Navigation2,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { useId } from 'react'
import { IndiaPlaceAutocomplete } from './IndiaPlaceAutocomplete'

export type GoogleMapsChromeProps = {
  searchQuery: string
  onSearchQueryChange: (value: string) => void
  onSearchSubmit?: () => void
  onSearchPlaceSelect?: (label: string, lat: number, lng: number) => void
  source: string
  destination: string
  onSourceChange: (value: string) => void
  onDestinationChange: (value: string) => void
  directionsMode: boolean
  onDirectionsModeChange: (open: boolean) => void
  onSwapPoints?: () => void
  onShowRoute?: () => void
  onSourcePlaceSelect?: (label: string, lat: number, lng: number) => void
  onDestinationPlaceSelect?: (label: string, lat: number, lng: number) => void
  routeLoading?: boolean
  routeError?: string | null
  hasGoogleApiKey: boolean
  previewMapMode?: boolean
  sourceInputRef?: React.RefObject<HTMLInputElement | null>
  destinationInputRef?: React.RefObject<HTMLInputElement | null>
  /** When true, map uses native Google controls only — no duplicate FABs. */
  nativeMapControls?: boolean
}

export function GoogleMapsIndiaChrome({
  searchQuery,
  onSearchQueryChange,
  onSearchSubmit,
  onSearchPlaceSelect,
  source,
  destination,
  onSourceChange,
  onDestinationChange,
  directionsMode,
  onDirectionsModeChange,
  onSwapPoints,
  onShowRoute,
  onSourcePlaceSelect,
  onDestinationPlaceSelect,
  routeLoading = false,
  routeError = null,
  hasGoogleApiKey,
  previewMapMode = false,
  sourceInputRef,
  destinationInputRef,
}: GoogleMapsChromeProps) {
  const devMap = previewMapMode || !hasGoogleApiKey
  const searchPlaceholder = devMap ? 'Search city, address, or depot…' : 'Search cities, addresses, depots…'
  const srcId = useId()
  const dstId = useId()

  return (
    <div className="pointer-events-none absolute inset-0 z-[1000] font-[Roboto,system-ui,sans-serif]">
      {/* Top bar — matches google.com/maps: search pill + directions (India fleet: left-aligned card) */}
      <div className="pointer-events-auto absolute left-3 right-3 top-3 sm:left-4 sm:right-auto sm:w-[min(400px,calc(100%-24px))]">
        {!directionsMode ? (
          <div className="flex items-center gap-0 rounded-2xl border border-zinc-200/90 bg-white py-1 pl-4 pr-1 shadow-lg dark:border-white/10 dark:bg-zinc-900 dark:shadow-xl dark:shadow-black/40">
            {!devMap ? (
              <Sparkles className="size-5 shrink-0 text-[#1a73e8]" strokeWidth={1.75} aria-hidden />
            ) : (
              <Search className="size-5 shrink-0 text-wine-700" strokeWidth={2} aria-hidden />
            )}
            {devMap ? (
              <IndiaPlaceAutocomplete
                value={searchQuery}
                onChange={onSearchQueryChange}
                onSelectPlace={(label, lat, lng) => {
                  onSearchQueryChange(label)
                  onSearchPlaceSelect?.(label, lat, lng)
                }}
                onEnter={onSearchSubmit}
                placeholder={searchPlaceholder}
                className="min-w-0 flex-1 border-0 bg-transparent py-3.5 pl-3 pr-2 text-[15px] text-zinc-800 outline-none placeholder:text-zinc-500 dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />
            ) : (
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && onSearchSubmit?.()}
                placeholder={searchPlaceholder}
                className="min-w-0 flex-1 border-0 bg-transparent py-3.5 pl-3 pr-2 text-[15px] text-zinc-800 outline-none placeholder:text-zinc-500 dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />
            )}
            <button
              type="button"
              onClick={() => onSearchSubmit?.()}
              className="flex size-11 shrink-0 items-center justify-center rounded-full text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/10"
              aria-label="Search"
            >
              <Search className="size-5" />
            </button>
            <button
              type="button"
              onClick={() => onDirectionsModeChange(true)}
              className="ml-0.5 flex size-11 shrink-0 items-center justify-center rounded-full bg-[#e8f0fe] text-[#1a73e8] hover:bg-[#d2e3fc]"
              aria-label="Directions"
              title="Directions"
            >
              <Navigation2 className="size-5" strokeWidth={2.25} />
            </button>
          </div>
        ) : (
          <div className="overflow-visible rounded-2xl border border-zinc-200/90 bg-white shadow-lg dark:border-white/10 dark:bg-zinc-900 dark:shadow-xl dark:shadow-black/40">
            <div className="flex items-center gap-2 border-b border-zinc-100 px-2 py-1.5 dark:border-white/10">
              <button
                type="button"
                onClick={() => onDirectionsModeChange(false)}
                className="flex size-10 items-center justify-center rounded-full text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/10"
                aria-label="Close directions"
              >
                <X className="size-5" />
              </button>
              <span className="text-sm font-medium text-zinc-800 dark:text-zinc-100">Directions · India</span>
            </div>
            <div className="relative flex gap-1 p-2">
              <div className="flex flex-col items-center gap-0.5 py-2 pl-1">
                <span
                  className="flex size-2.5 shrink-0 rounded-full border border-white bg-[#34a853] shadow ring-1 ring-zinc-300"
                  title="A"
                />
                <span className="w-px flex-1 bg-zinc-300 dark:bg-zinc-600" />
                <span
                  className="size-2.5 shrink-0 border border-white bg-[#ea4335] shadow ring-1 ring-zinc-300"
                  title="B"
                />
              </div>
              <div className="min-w-0 flex-1 space-y-1 pr-8">
                {devMap ? (
                  <>
                    <IndiaPlaceAutocomplete
                      inputRef={sourceInputRef}
                      id={srcId}
                      value={source}
                      onChange={onSourceChange}
                      onSelectPlace={(label, lat, lng) => onSourcePlaceSelect?.(label, lat, lng)}
                      onEnter={onShowRoute}
                      placeholder="Choose starting point, or click on the map"
                      className="w-full rounded-md border-0 bg-zinc-50 px-3 py-2.5 text-sm text-zinc-900 outline-none ring-1 ring-zinc-200 focus:bg-white focus:ring-2 focus:ring-[#1a73e8] dark:bg-white/5 dark:text-zinc-100 dark:ring-white/10 dark:focus:bg-zinc-900 dark:focus:ring-wine-500/40"
                    />
                    <IndiaPlaceAutocomplete
                      inputRef={destinationInputRef}
                      id={dstId}
                      value={destination}
                      onChange={onDestinationChange}
                      onSelectPlace={(label, lat, lng) => onDestinationPlaceSelect?.(label, lat, lng)}
                      onEnter={onShowRoute}
                      placeholder="Choose destination, or click on the map"
                      className="w-full rounded-md border-0 bg-zinc-50 px-3 py-2.5 text-sm text-zinc-900 outline-none ring-1 ring-zinc-200 focus:bg-white focus:ring-2 focus:ring-[#1a73e8] dark:bg-white/5 dark:text-zinc-100 dark:ring-white/10 dark:focus:bg-zinc-900 dark:focus:ring-wine-500/40"
                    />
                  </>
                ) : (
                  <>
                    <input
                      ref={sourceInputRef}
                      id={srcId}
                      type="text"
                      value={source}
                      onChange={(e) => onSourceChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') onShowRoute?.()
                      }}
                      placeholder="Choose starting point, or click on the map"
                      autoComplete="off"
                      className="w-full rounded-md border-0 bg-zinc-50 px-3 py-2.5 text-sm text-zinc-900 outline-none ring-1 ring-zinc-200 focus:bg-white focus:ring-2 focus:ring-[#1a73e8] dark:bg-white/5 dark:text-zinc-100 dark:ring-white/10 dark:focus:bg-zinc-900 dark:focus:ring-wine-500/40"
                    />
                    <input
                      ref={destinationInputRef}
                      id={dstId}
                      type="text"
                      value={destination}
                      onChange={(e) => onDestinationChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') onShowRoute?.()
                      }}
                      placeholder="Choose destination, or click on the map"
                      autoComplete="off"
                      className="w-full rounded-md border-0 bg-zinc-50 px-3 py-2.5 text-sm text-zinc-900 outline-none ring-1 ring-zinc-200 focus:bg-white focus:ring-2 focus:ring-[#1a73e8] dark:bg-white/5 dark:text-zinc-100 dark:ring-white/10 dark:focus:bg-zinc-900 dark:focus:ring-wine-500/40"
                    />
                  </>
                )}
              </div>
              {onSwapPoints ? (
                <button
                  type="button"
                  onClick={onSwapPoints}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-2 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/10"
                  title="Swap start and destination"
                >
                  <ArrowLeftRight className="size-4" />
                </button>
              ) : null}
            </div>
            {onShowRoute ? (
              <div className="mx-2 mb-2 space-y-1">
                <button
                  type="button"
                  disabled={routeLoading || !source.trim() || !destination.trim()}
                  onClick={onShowRoute}
                  className="w-full rounded-lg bg-[#1a73e8] py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[#1765cc] disabled:cursor-not-allowed disabled:bg-zinc-300"
                >
                  {routeLoading ? 'Finding route…' : 'Show route'}
                </button>
                {routeError ? <p className="text-center text-xs text-red-600">{routeError}</p> : null}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  )
}