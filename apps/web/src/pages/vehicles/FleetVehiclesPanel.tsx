import {
  ArrowUpDown,
  ChevronDown,
  Clock,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Truck,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Badge } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Feedback'
import { cn, formatNumber, timeAgo } from '@/lib/format'
import type { LiveVehicle } from '@/types/vehicles'
import { FleetEmptyState } from './FleetEmptyState'
import {
  deriveFleetMotionStatus,
  FLEET_MOTION_COLOR,
  FLEET_MOTION_LABEL,
  fleetMotionTone,
  summarizeFleetMotion,
  type FleetMotionStatus,
} from './fleetLiveStatus'
import { hasCoords, isStale } from './mapHelpers'

type SortKey = 'registration' | 'driver'
type StatFilter = 'all' | FleetMotionStatus | 'idle_group'

type Props = {
  vehicles: LiveVehicle[]
  selectedId: string | null
  onSelectVehicle: (id: string) => void
  onUseAsRouteOrigin?: (vehicle: LiveVehicle) => void
  onGoToVehiclesTab?: () => void
  onClearSelection?: () => void
  onRefresh?: () => void
  refreshing?: boolean
  loading?: boolean
  className?: string
  mobileSheet?: boolean
  onCloseMobile?: () => void
  /** Full-width strip above the map (default: right sidebar). */
  layout?: 'sidebar' | 'top'
  /** Hide scrollable vehicle list (compact live-map header only). */
  hideVehicleList?: boolean
}

const PANEL_WIDTH = 380

export function FleetVehiclesPanel({
  vehicles,
  selectedId,
  onSelectVehicle,
  onUseAsRouteOrigin,
  onGoToVehiclesTab,
  onClearSelection,
  onRefresh,
  refreshing,
  loading,
  className,
  mobileSheet,
  onCloseMobile,
  layout = 'sidebar',
  hideVehicleList = false,
}: Props) {
  const topBar = layout === 'top'
  const [search, setSearch] = useState('')
  const [statFilter, setStatFilter] = useState<StatFilter>('all')
  const [branchFilter, setBranchFilter] = useState<string>('all')
  const [sortKey, setSortKey] = useState<SortKey>('registration')
  const [sortAsc, setSortAsc] = useState(true)
  const [filtersOpen, setFiltersOpen] = useState(true)

  const branches = useMemo(() => {
    const set = new Set(vehicles.map((v) => v.branch_name))
    return [...set].sort()
  }, [vehicles])

  const summary = useMemo(() => summarizeFleetMotion(vehicles), [vehicles])

  const selected = useMemo(
    () => vehicles.find((v) => v.id === selectedId) ?? null,
    [vehicles, selectedId],
  )

  const resetFilters = () => {
    setSearch('')
    setStatFilter('all')
    setBranchFilter('all')
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    let list = vehicles.filter((v) => {
      if (statFilter !== 'all') {
        const m = deriveFleetMotionStatus(v)
        if (statFilter === 'idle_group') {
          if (m !== 'idle' && m !== 'stopped') return false
        } else if (m !== statFilter) return false
      }
      if (branchFilter !== 'all' && v.branch_name !== branchFilter) return false
      if (!q) return true
      return (
        v.registration_number.toLowerCase().includes(q) ||
        (v.driver_name ?? '').toLowerCase().includes(q) ||
        (v.model ?? '').toLowerCase().includes(q) ||
        v.branch_name.toLowerCase().includes(q)
      )
    })
    list = [...list].sort((a, b) => {
      const av = sortKey === 'registration' ? a.registration_number : a.driver_name ?? ''
      const bv = sortKey === 'registration' ? b.registration_number : b.driver_name ?? ''
      return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av)
    })
    return list
  }, [vehicles, search, statFilter, branchFilter, sortKey, sortAsc])

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((v) => !v)
    else {
      setSortKey(key)
      setSortAsc(true)
    }
  }

  const idleDisplay = summary.idle + summary.stopped

  const shell = topBar ? 'template-top-bar' : mobileSheet ? 'template-mobile' : 'template-sidebar'

  return (
    <aside
      style={{ width: mobileSheet || topBar ? undefined : PANEL_WIDTH }}
      data-layout={shell}
      className={cn(
        'flex flex-col overflow-hidden bg-[#fafafa] dark:bg-zinc-950',
        topBar && 'w-full shrink-0 border-b border-zinc-200/80 dark:border-white/10',
        mobileSheet
          ? 'max-h-[58vh] rounded-t-2xl border-t border-zinc-200 shadow-[0_-8px_30px_rgba(0,0,0,0.12)]'
          : !topBar && 'h-full border-l border-zinc-200/80 dark:border-white/10',
        className,
      )}
    >
      <header
        className={cn(
          'shrink-0 border-b border-zinc-200/80 bg-white px-4 py-3.5 dark:border-white/10 dark:bg-zinc-900',
          topBar && 'border-b-0 pb-2',
        )}
      >
        <div className={cn('flex items-center justify-between gap-2', topBar && 'flex-wrap gap-y-3 lg:flex-nowrap')}>
          <div className={cn(topBar && 'min-w-[140px]')}>
            <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-white">
              <span className="flex size-8 items-center justify-center rounded-lg bg-wine-50 text-wine-800 dark:bg-wine-500/15 dark:text-wine-200">
                <Truck className="size-4" aria-hidden />
              </span>
              Fleet
            </h2>
            <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">Live positions from your fleet</p>
          </div>
          <div className="flex items-center gap-1">
            {onRefresh ? (
              <Button
                variant="ghost"
                size="sm"
                icon={<RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />}
                onClick={onRefresh}
                title="Refresh positions"
                aria-label="Refresh positions"
              />
            ) : null}
            {mobileSheet && onCloseMobile ? (
              <button
                type="button"
                onClick={onCloseMobile}
                className="rounded-lg p-2 text-zinc-500 transition hover:bg-zinc-100"
                aria-label="Close panel"
              >
                <X className="size-4" />
              </button>
            ) : null}
          </div>
          {topBar ? (
            <div className="grid min-w-0 flex-1 grid-cols-5 gap-2 lg:max-w-xl">
              <StatCard
                label="Total"
                value={summary.total}
                active={statFilter === 'all'}
                onClick={() => setStatFilter('all')}
              />
              <StatCard
                label="Moving"
                value={summary.moving}
                accent={FLEET_MOTION_COLOR.moving}
                active={statFilter === 'moving'}
                onClick={() => setStatFilter('moving')}
              />
              <StatCard
                label="Idle"
                value={idleDisplay}
                accent={FLEET_MOTION_COLOR.idle}
                active={statFilter === 'idle_group'}
                onClick={() => setStatFilter('idle_group')}
                title="Idle and stopped with recent GPS"
              />
              <StatCard
                label="Offline"
                value={summary.offline}
                accent={FLEET_MOTION_COLOR.offline}
                active={statFilter === 'offline'}
                onClick={() => setStatFilter('offline')}
              />
              <StatCard
                label="Maint."
                value={summary.maintenance}
                accent={FLEET_MOTION_COLOR.maintenance}
                active={statFilter === 'maintenance'}
                onClick={() => setStatFilter('maintenance')}
              />
            </div>
          ) : null}
        </div>

        {!topBar ? (
          <div className="mt-3 grid grid-cols-5 gap-2">
            <StatCard
              label="Total"
              value={summary.total}
              active={statFilter === 'all'}
              onClick={() => setStatFilter('all')}
            />
            <StatCard
              label="Moving"
              value={summary.moving}
              accent={FLEET_MOTION_COLOR.moving}
              active={statFilter === 'moving'}
              onClick={() => setStatFilter('moving')}
            />
            <StatCard
              label="Idle"
              value={idleDisplay}
              accent={FLEET_MOTION_COLOR.idle}
              active={statFilter === 'idle_group'}
              onClick={() => setStatFilter('idle_group')}
              title="Idle and stopped with recent GPS"
            />
            <StatCard
              label="Offline"
              value={summary.offline}
              accent={FLEET_MOTION_COLOR.offline}
              active={statFilter === 'offline'}
              onClick={() => setStatFilter('offline')}
            />
            <StatCard
              label="Maint."
              value={summary.maintenance}
              accent={FLEET_MOTION_COLOR.maintenance}
              active={statFilter === 'maintenance'}
              onClick={() => setStatFilter('maintenance')}
            />
          </div>
        ) : null}
      </header>

      <div
        className={cn(
          'shrink-0 border-b border-zinc-200/80 bg-white dark:border-white/10 dark:bg-zinc-900/50',
          topBar ? 'px-4 pb-3 pt-0' : 'space-y-2 px-4 py-3',
        )}
      >
        <div className={cn(topBar && 'flex flex-col gap-2 lg:flex-row lg:items-start lg:gap-3')}>
          <div className={cn('relative', topBar && 'min-w-0 flex-1')}>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search vehicles, drivers, branches…"
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50/80 py-2.5 pl-10 pr-3 text-sm text-zinc-900 outline-none transition focus:border-wine-300 focus:bg-white focus:ring-2 focus:ring-wine-100 dark:border-white/10 dark:bg-white/5 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-wine-500 dark:focus:bg-zinc-900 dark:focus:ring-wine-500/20"
            />
          </div>
          {topBar ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2 lg:max-w-md">
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="min-w-[8.5rem] flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-sm text-zinc-800 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-200 lg:flex-none"
                aria-label="Branch filter"
              >
                <option value="all">All branches</option>
                {branches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <Button
                variant={sortKey === 'registration' ? 'secondary' : 'ghost'}
                size="sm"
                className="h-9 text-xs"
                onClick={() => toggleSort('registration')}
              >
                Registration
                <ArrowUpDown className="ml-1 size-3 opacity-60" />
              </Button>
              <Button
                variant={sortKey === 'driver' ? 'secondary' : 'ghost'}
                size="sm"
                className="h-9 text-xs"
                onClick={() => toggleSort('driver')}
              >
                Driver
                <ArrowUpDown className="ml-1 size-3 opacity-60" />
              </Button>
            </div>
          ) : null}
        </div>
        {!topBar ? (
          <>
            <button
              type="button"
              onClick={() => setFiltersOpen((o) => !o)}
              className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-xs font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
            >
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal className="size-3.5" />
                Filters & sort
              </span>
              <ChevronDown className={cn('size-4 transition', filtersOpen && 'rotate-180')} />
            </button>
            {filtersOpen ? (
              <div className="space-y-2 pb-1">
                <label className="block text-[11px] font-medium text-zinc-500">
                  Branch
                  <select
                    value={branchFilter}
                    onChange={(e) => setBranchFilter(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-sm text-zinc-800 dark:border-white/10 dark:bg-zinc-900"
                  >
                    <option value="all">All branches</option>
                    {branches.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex gap-2">
                  <Button
                    variant={sortKey === 'registration' ? 'secondary' : 'ghost'}
                    size="sm"
                    className="h-8 flex-1 text-xs"
                    onClick={() => toggleSort('registration')}
                  >
                    Registration
                    <ArrowUpDown className="ml-1 size-3 opacity-60" />
                  </Button>
                  <Button
                    variant={sortKey === 'driver' ? 'secondary' : 'ghost'}
                    size="sm"
                    className="h-8 flex-1 text-xs"
                    onClick={() => toggleSort('driver')}
                  >
                    Driver
                    <ArrowUpDown className="ml-1 size-3 opacity-60" />
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      {selected ? (
        <FleetVehicleDetailCard
          vehicle={selected}
          onClose={() => onClearSelection?.()}
          onUseAsRouteOrigin={onUseAsRouteOrigin}
        />
      ) : null}

      {hideVehicleList || (topBar && !loading && vehicles.length === 0) ? null : (
        <div
          className={cn(
            'min-h-0 px-3 py-2',
            topBar
              ? 'max-h-[min(28vh,220px)] shrink-0 overflow-y-auto border-b border-zinc-200/60 dark:border-white/10'
              : 'flex-1 overflow-y-auto',
          )}
        >
          {loading && !vehicles.length ? (
            <div className={cn('space-y-2 p-1', topBar && 'flex gap-2 overflow-x-auto')}>
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className={cn(
                    'rounded-xl border border-zinc-100 bg-white p-3 shadow-sm dark:border-white/10 dark:bg-zinc-900',
                    topBar && 'min-w-[260px] shrink-0',
                  )}
                >
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="mt-2 h-3 w-1/2" />
                </div>
              ))}
            </div>
          ) : filtered.length === 0 ? (
            topBar ? (
              <p className="px-1 py-2 text-center text-xs text-zinc-500 dark:text-zinc-400">
                No matches — adjust search or filters.
              </p>
            ) : vehicles.length === 0 ? (
              <FleetEmptyState variant="no-vehicles" onGoToVehicles={onGoToVehiclesTab} />
            ) : (
              <FleetEmptyState variant="no-results" onResetFilters={resetFilters} />
            )
          ) : (
            <ul className={cn('pb-2', topBar ? 'flex gap-2 overflow-x-auto' : 'space-y-2')}>
              {filtered.map((v) => (
                <FleetVehicleCard
                  key={v.id}
                  vehicle={v}
                  selected={selectedId === v.id}
                  onClick={() => onSelectVehicle(v.id)}
                  compactRow={topBar}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </aside>
  )
}

function StatCard({
  label,
  value,
  accent,
  active,
  onClick,
  title,
}: {
  label: string
  value: number
  accent?: string
  active: boolean
  onClick: () => void
  title?: string
}) {
  return (
    <button
      type="button"
      title={title ?? `Filter: ${label}`}
      onClick={onClick}
      className={cn(
        'rounded-xl border bg-white px-1 py-2 text-center shadow-sm transition hover:shadow-md dark:bg-zinc-900 dark:shadow-none',
        active
          ? 'border-wine-300 ring-2 ring-wine-100 dark:border-wine-500/50 dark:ring-wine-500/20'
          : 'border-zinc-200/90 hover:border-zinc-300 dark:border-white/10 dark:hover:border-white/20',
      )}
    >
      <p className="text-[9px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">{label}</p>
      <p
        className="mt-0.5 text-lg font-semibold tabular-nums leading-none text-zinc-900 dark:text-zinc-100"
        style={accent ? { color: accent } : undefined}
      >
        {value}
      </p>
    </button>
  )
}

function FleetVehicleCard({
  vehicle,
  selected,
  onClick,
  compactRow,
}: {
  vehicle: LiveVehicle
  selected: boolean
  onClick: () => void
  compactRow?: boolean
}) {
  const motion = deriveFleetMotionStatus(vehicle)
  const positioned = hasCoords(vehicle.latitude, vehicle.longitude)
  const stale = positioned && isStale(vehicle.recorded_at)

  return (
    <li className={cn(compactRow && 'shrink-0')}>
      <button
        type="button"
        onClick={onClick}
        className={cn(
          'rounded-xl border bg-white p-3 text-left shadow-sm transition hover:border-zinc-300 hover:shadow-md dark:bg-zinc-900 dark:shadow-none dark:hover:border-white/20',
          compactRow ? 'w-[min(280px,72vw)]' : 'w-full',
          selected && 'border-wine-400 ring-2 ring-wine-100 dark:border-wine-500/60 dark:ring-wine-500/25',
          !selected && 'border-zinc-200/90 dark:border-white/10',
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-semibold text-zinc-900 dark:text-zinc-100">{vehicle.registration_number}</p>
            <p className="mt-0.5 truncate text-xs text-zinc-500">{vehicle.driver_name ?? 'Unassigned driver'}</p>
          </div>
          <Badge tone={fleetMotionTone(motion)} dot className="shrink-0">
            {FLEET_MOTION_LABEL[motion]}
          </Badge>
        </div>
        <p className="mt-2 text-[11px] text-zinc-500">{vehicle.branch_name}</p>
        {positioned ? (
          <p className={cn('mt-1.5 flex items-center gap-1.5 text-xs', stale ? 'text-amber-700' : 'text-emerald-700')}>
            <Navigation className="size-3.5 shrink-0" />
            <span className="truncate">
              <span className="font-medium">{stale ? 'GPS offline' : 'GPS active'}</span>
              {' · '}
              {vehicle.speed_kmh != null ? `${formatNumber(vehicle.speed_kmh)} km/h · ` : ''}
              {timeAgo(vehicle.recorded_at)}
              {stale ? ' (last known location)' : ''}
            </span>
          </p>
        ) : (
          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-zinc-400">
            <MapPin className="size-3.5" />
            Location unavailable
          </p>
        )}
      </button>
    </li>
  )
}

function FleetVehicleDetailCard({
  vehicle,
  onClose,
  onUseAsRouteOrigin,
}: {
  vehicle: LiveVehicle
  onClose: () => void
  onUseAsRouteOrigin?: (vehicle: LiveVehicle) => void
}) {
  const motion = deriveFleetMotionStatus(vehicle)
  const positioned = hasCoords(vehicle.latitude, vehicle.longitude)
  const stale = positioned && isStale(vehicle.recorded_at)

  return (
    <section className="shrink-0 border-b border-zinc-200/80 bg-gradient-to-b from-white to-zinc-50 px-4 py-4 dark:from-zinc-900 dark:to-zinc-950">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-base font-semibold text-zinc-900 dark:text-white">{vehicle.registration_number}</p>
          {vehicle.model ? <p className="text-xs text-zinc-500">{vehicle.model}</p> : null}
        </div>
        <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700" aria-label="Close details">
          <X className="size-4" />
        </button>
      </div>
      <Badge tone={fleetMotionTone(motion)} dot className="mt-2">
        {FLEET_MOTION_LABEL[motion]}
      </Badge>

      <dl className="mt-3 grid gap-2 text-xs">
        <DetailRow icon={<Truck className="size-3.5" />} label="Driver" value={vehicle.driver_name ?? 'Not assigned'} />
        {vehicle.driver_phone ? (
          <DetailRow
            icon={<Phone className="size-3.5" />}
            label="Phone"
            value={
              <a href={`tel:${vehicle.driver_phone}`} className="text-wine-700 hover:underline">
                {vehicle.driver_phone}
              </a>
            }
          />
        ) : null}
        <DetailRow icon={<MapPin className="size-3.5" />} label="Branch" value={vehicle.branch_name} />
        <DetailRow
          icon={<Clock className="size-3.5" />}
          label="GPS"
          value={
            !positioned
              ? 'Awaiting GPS'
              : stale
                ? `GPS offline · last known ${timeAgo(vehicle.recorded_at)}`
                : `GPS active · ${timeAgo(vehicle.recorded_at)}`
          }
        />
        {positioned && vehicle.speed_kmh != null ? (
          <DetailRow icon={<Navigation className="size-3.5" />} label="Speed" value={`${formatNumber(vehicle.speed_kmh)} km/h`} />
        ) : null}
        {positioned ? (
          <DetailRow
            icon={<MapPin className="size-3.5" />}
            label="Coordinates"
            value={`${vehicle.latitude!.toFixed(5)}, ${vehicle.longitude!.toFixed(5)}`}
          />
        ) : null}
        <DetailRow
          label="Trip"
          value={
            vehicle.trip_number
              ? `${vehicle.trip_number}: ${vehicle.start_location ?? '—'} → ${vehicle.destination ?? '—'}`
              : 'No trip in progress'
          }
        />
        <DetailRow label="Fleet record" value={vehicle.status.replace('_', ' ')} />
      </dl>

      {positioned && onUseAsRouteOrigin ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-4 w-full"
          icon={<MapPin className="size-3.5" />}
          onClick={() => onUseAsRouteOrigin(vehicle)}
        >
          Route from this vehicle
        </Button>
      ) : null}
    </section>
  )
}

function DetailRow({
  label,
  value,
  icon,
}: {
  label: string
  value: React.ReactNode
  icon?: React.ReactNode
}) {
  return (
    <div className="flex gap-2 rounded-lg bg-white/80 px-2.5 py-2 ring-1 ring-zinc-100 dark:bg-white/5 dark:ring-white/10">
      {icon ? <span className="mt-0.5 text-zinc-400">{icon}</span> : <span className="w-3.5" />}
      <div className="min-w-0 flex-1">
        <dt className="text-[10px] font-medium uppercase tracking-wide text-zinc-400">{label}</dt>
        <dd className="mt-0.5 text-zinc-800 dark:text-zinc-200">{value}</dd>
      </div>
    </div>
  )
}

export const FLEET_PANEL_WIDTH_PX = PANEL_WIDTH