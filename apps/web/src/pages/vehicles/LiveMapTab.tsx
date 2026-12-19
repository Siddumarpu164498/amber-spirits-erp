import { AlertTriangle } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { GoogleMapsExperience } from '@/features/google-maps'
import { Skeleton } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/format'
import { errorMessage } from '@/lib/api'
import { useBranchParam } from '@/hooks/useListQuery'
import type { LiveVehicle } from '@/types/vehicles'
import { FleetVehiclesPanel } from './FleetVehiclesPanel'
import { useLiveFleet } from './hooks/useLiveFleet'
import { useTrackingConfig } from './hooks/useTrackingConfig'
import { hasCoords } from './mapHelpers'
import { RouteTimeline } from '@/components/route-timeline'
import type { RouteTimelineResult } from '@/lib/route-timeline/types'

type Props = {
  onOpenVehiclesTab?: () => void
}

export function LiveMapTab({ onOpenVehiclesTab }: Props) {
  const branch = useBranchParam()
  useTrackingConfig()
  const { data, loading, refreshing, error, reload } = useLiveFleet({ branchParams: branch })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focusTarget, setFocusTarget] = useState<[number, number] | null>(null)
  const [routeOriginSeed, setRouteOriginSeed] = useState<string | null>(null)
  const [plannerRoute, setPlannerRoute] = useState<Pick<RouteTimelineResult, 'sourceLabel' | 'destinationLabel'> | null>(
    null,
  )
  const [routeApplyTrigger, setRouteApplyTrigger] = useState(0)
  const mapSectionRef = useRef<HTMLDivElement>(null)
  const autoRetried = useRef(false)

  const vehicles = data?.data ?? []

  const selected = useMemo(
    () => vehicles.find((v) => v.id === selectedId) ?? null,
    [vehicles, selectedId],
  )

  useEffect(() => {
    if (!error) autoRetried.current = false
  }, [error])

  useEffect(() => {
    if (!error || data || autoRetried.current) return
    autoRetried.current = true
    const t = window.setTimeout(() => void reload(), 800)
    return () => window.clearTimeout(t)
  }, [error, data, reload])

  useEffect(() => {
    if (!selected?.id) return
    if (hasCoords(selected.latitude, selected.longitude)) {
      setFocusTarget([selected.latitude!, selected.longitude!])
    }
  }, [selected?.id, selected?.latitude, selected?.longitude])

  const handleUseAsOrigin = (v: LiveVehicle) => {
    if (hasCoords(v.latitude, v.longitude)) {
      setRouteOriginSeed(`${v.latitude},${v.longitude}`)
    } else if (v.start_location) {
      setRouteOriginSeed(v.start_location)
    }
  }

  const fleetOverlay = useMemo(
    () => ({
      vehicles,
      selectedId,
      onSelectVehicle: (id: string) => {
        setSelectedId(id)
      },
      onClearSelection: () => setSelectedId(null),
    }),
    [vehicles, selectedId],
  )

  const scrollToMap = () => {
    mapSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  return (
    <div
      className={cn(
        'flex flex-col overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)]',
        'dark:border-white/10 dark:bg-zinc-950 dark:shadow-none',
        'min-h-[min(100dvh-8rem,920px)]',
      )}
    >
      <FleetVehiclesPanel
        layout="top"
        hideVehicleList
        vehicles={vehicles}
        selectedId={selectedId}
        onSelectVehicle={setSelectedId}
        onUseAsRouteOrigin={handleUseAsOrigin}
        onClearSelection={() => setSelectedId(null)}
        onGoToVehiclesTab={onOpenVehiclesTab}
        onRefresh={() => void reload()}
        refreshing={refreshing}
        loading={loading && !data}
      />

      <RouteTimeline
        className="z-10 shrink-0 overflow-visible rounded-none border-x-0 border-t-0 border-b border-zinc-200 bg-[#fafafa] shadow-none dark:border-white/10 dark:bg-zinc-900"
        defaultSource="Hyderabad"
        defaultDestination="Srikakulam"
        hideEmptyPlaceholder
        title="Route stops"
        onRouteResolved={(r) => {
          setPlannerRoute({ sourceLabel: r.sourceLabel, destinationLabel: r.destinationLabel })
          setRouteOriginSeed(null)
          setRouteApplyTrigger((t) => t + 1)
          requestAnimationFrame(() => scrollToMap())
        }}
      />

      {error && !data ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="flex-1">{errorMessage(error)}</span>
          <Button variant="ghost" size="sm" onClick={() => void reload()}>
            Retry
          </Button>
        </div>
      ) : null}

      <div ref={mapSectionRef} className="relative min-h-[min(52vh,560px)] w-full flex-1 bg-[#e8e4e0] dark:bg-zinc-950">
        {loading && !data ? (
          <Skeleton className="absolute inset-0 h-full w-full" />
        ) : (
          <GoogleMapsExperience
            className="absolute inset-0 h-full w-full"
            tripOrigin={plannerRoute?.sourceLabel ?? selected?.start_location}
            tripDestination={plannerRoute?.destinationLabel ?? selected?.destination}
            focusPosition={focusTarget}
            routeOriginSeed={routeOriginSeed}
            routeApplyTrigger={routeApplyTrigger}
            suppressMapRouteTimeline
            fleet={fleetOverlay}
          />
        )}
      </div>
    </div>
  )
}