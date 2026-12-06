import { Map as MapIcon, MapPinned, MoreVertical, Play, Plus, Route, Square, XCircle } from 'lucide-react'
import { useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { DateRangeFilter, FilterBar, rangeParams, SearchInput, type DateRangeValue } from '@/components/data/Filters'
import { ExportMenu } from '@/components/data/ExportMenu'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox, Input, Select, Textarea } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam, useListQuery } from '@/hooks/useListQuery'
import { ApiError, errorMessage } from '@/lib/api'
import { formatCurrency, formatDateTime, formatNumber } from '@/lib/format'
import { vehicleService } from '@/services/vehicle.service'
import type { TripInput, TripStatus, VehicleTrip } from '@/types/vehicles'
import { formatKm, formatMinutes, MAP_COLORS } from './mapHelpers'
import { EditTripPlacesModal, TripMapModal } from './map/TripMapModal'
import { emptyPlace, TripPlacesEditor, type PlaceValue } from './map/TripPlacesEditor'

export function TripsTab() {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const canUpdate = can('vehicles.update')
  const isFleet = can('vehicles.create')

  const [status, setStatus] = useState<TripStatus | ''>('')
  const [range, setRange] = useState<DateRangeValue>({ range: 'last_30_days' })
  const list = useListQuery([status, range.range, range.from, range.to])

  const { data, loading, error, reload } = useAsync(
    () =>
      vehicleService.listTrips({
        ...list.params,
        status: status || undefined,
        ...rangeParams(range),
      }),
    [list.params.page, list.params.search, list.params.branch_id, list.pageSize, status, range.range, range.from, range.to],
  )

  const [createOpen, setCreateOpen] = useState(false)
  const [startTrip, setStartTrip] = useState<VehicleTrip | null>(null)
  const [endTrip, setEndTrip] = useState<VehicleTrip | null>(null)
  const [cancelTrip, setCancelTrip] = useState<VehicleTrip | null>(null)
  const [mapTrip, setMapTrip] = useState<string | null>(null)
  const [placesTrip, setPlacesTrip] = useState<VehicleTrip | null>(null)

  const canAct = (trip: VehicleTrip) =>
    isFleet || trip.driver_user_id === session.user.id

  const columns: Column<VehicleTrip>[] = [
    {
      key: 'trip',
      header: 'Trip',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.trip_number}</p>
          <p className="text-xs text-zinc-500">{row.registration_number}</p>
        </div>
      ),
    },
    {
      key: 'route',
      header: 'Route',
      render: (row) => (
        <button type="button" onClick={() => setMapTrip(row.id)} className="group block max-w-[260px] text-left" title="View on map">
          <p className="flex items-center gap-1.5 truncate">
            <span className="size-2 shrink-0 rounded-full" style={{ background: MAP_COLORS.source }} />
            <span className="truncate">{row.start_location}</span>
          </p>
          <p className="flex items-center gap-1.5 truncate">
            <span className="size-2 shrink-0 rounded-full" style={{ background: MAP_COLORS.destination }} />
            <span className="truncate">{row.destination}</span>
          </p>
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-wine-700 group-hover:underline dark:text-wine-300">
            <MapIcon className="size-3" />
            {row.planned_distance_km != null
              ? `${formatKm(row.planned_distance_km)} · ~${formatMinutes(row.planned_duration_min)}`
              : row.start_lat != null && row.dest_lat != null ? 'View on map' : 'Not on map yet'}
            {row.purpose ? <span className="text-zinc-500"> · {row.purpose}</span> : null}
          </p>
        </button>
      ),
    },
    { key: 'driver', header: 'Driver', hideOnMobile: true, render: (row) => row.driver_name ?? '—' },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <Badge tone={toneFor(row.status)} dot>{humanize(row.status)}</Badge>,
    },
    {
      key: 'distance',
      header: 'Distance',
      align: 'right',
      hideOnMobile: true,
      render: (row) => (row.distance_km != null ? `${formatNumber(row.distance_km)} km` : '—'),
    },
    {
      key: 'when',
      header: 'Started',
      hideOnMobile: true,
      render: (row) => (row.start_time ? formatDateTime(row.start_time) : '—'),
    },
    {
      key: 'fuel',
      header: 'Fuel',
      align: 'right',
      hideOnMobile: true,
      render: (row) => formatCurrency(Number(row.fuel_cost ?? 0)),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => {
        const active = canUpdate && canAct(row) && (row.status === 'planned' || row.status === 'in_progress')
        return (
          <Dropdown
            className="w-48"
            trigger={({ toggle }) => (
              <button type="button" onClick={toggle} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5" aria-label="Trip actions">
                <MoreVertical className="size-4" />
              </button>
            )}
          >
            {(close) => (
              <div className="py-1.5">
                <MenuItem icon={<MapIcon />} onClick={() => { close(); setMapTrip(row.id) }}>View on map</MenuItem>
                {active && (
                  <MenuItem icon={<MapPinned />} onClick={() => { close(); setPlacesTrip(row) }}>Edit route</MenuItem>
                )}
                {active && row.status === 'planned' && (
                  <MenuItem icon={<Play />} onClick={() => { close(); setStartTrip(row) }}>Start trip</MenuItem>
                )}
                {active && row.status === 'in_progress' && (
                  <MenuItem icon={<Square />} onClick={() => { close(); setEndTrip(row) }}>End trip</MenuItem>
                )}
                {active && <MenuItem icon={<XCircle />} danger onClick={() => { close(); setCancelTrip(row) }}>Cancel</MenuItem>}
              </div>
            )}
          </Dropdown>
        )
      },
    },
  ]

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden p-0">
        <FilterBar
          actions={
            <>
              <ExportMenu
                meta={{ title: 'Trips', filename: 'vehicle-trips' }}
                columns={[
                  { key: 'trip_number', header: 'Trip #' },
                  { key: 'registration_number', header: 'Vehicle' },
                  { key: 'start_location', header: 'From' },
                  { key: 'destination', header: 'To' },
                  { key: 'driver_name', header: 'Driver' },
                  { key: 'status', header: 'Status' },
                  { key: 'planned_distance_km', header: 'Planned km' },
                  { key: 'distance_km', header: 'Distance km' },
                  { key: 'fuel_cost', header: 'Fuel cost' },
                ]}
                load={async () => {
                  const res = await vehicleService.listTrips({
                    ...list.branch,
                    search: list.debouncedSearch || undefined,
                    status: status || undefined,
                    ...rangeParams(range),
                    page: 1,
                    pageSize: 500,
                  })
                  return res.data
                }}
              />
              {canUpdate && (
                <Button icon={<Plus className="size-4" />} onClick={() => setCreateOpen(true)}>
                  Plan trip
                </Button>
              )}
            </>
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search trip #, from or destination" />
          <Select value={status} onChange={(e) => setStatus(e.target.value as TripStatus | '')} aria-label="Trip status" wrapperClassName="sm:w-40">
            <option value="">All statuses</option>
            {(['planned', 'in_progress', 'completed', 'cancelled'] as TripStatus[]).map((s) => (
              <option key={s} value={s}>{humanize(s)}</option>
            ))}
          </Select>
          <DateRangeFilter value={range} onChange={setRange} />
        </FilterBar>

        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(r) => r.id}
          loading={loading}
          error={error}
          onRetry={reload}
          empty={{
            icon: <Route />,
            title: 'No trips found',
            description: 'Plan a trip for an available vehicle, then start it when the driver leaves.',
            action: canUpdate ? <Button icon={<Plus className="size-4" />} onClick={() => setCreateOpen(true)}>Plan trip</Button> : undefined,
          }}
          pagination={
            data
              ? { page: data.pagination.page, pageSize: data.pagination.pageSize, total: data.pagination.total, onChange: list.setPage }
              : undefined
          }
        />
      </Card>

      <CreateTripModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSaved={() => {
          setCreateOpen(false)
          toast.success('Trip created')
          void reload()
        }}
      />

      <StartTripModal
        trip={startTrip}
        onClose={() => setStartTrip(null)}
        onDone={() => {
          setStartTrip(null)
          toast.success('Trip started')
          void reload()
        }}
      />

      <EndTripModal
        trip={endTrip}
        onClose={() => setEndTrip(null)}
        onDone={() => {
          setEndTrip(null)
          toast.success('Trip completed')
          void reload()
        }}
      />

      <TripMapModal tripId={mapTrip} onClose={() => setMapTrip(null)} canEditPlaces={canUpdate} onChanged={() => void reload()} />

      <EditTripPlacesModal
        trip={placesTrip}
        onClose={() => setPlacesTrip(null)}
        onSaved={() => {
          setPlacesTrip(null)
          void reload()
        }}
      />

      <CancelTripModal
        trip={cancelTrip}
        onClose={() => setCancelTrip(null)}
        onDone={() => {
          setCancelTrip(null)
          toast.success('Trip cancelled')
          void reload()
        }}
      />
    </div>
  )
}

function CreateTripModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const session = useSession()
  const isFleet = useAuth().can('vehicles.create')
  const branch = useBranchParam()
  const vehicles = useAsync(
    () => vehicleService.options({ ...branch, status: 'available', pageSize: 100 }),
    [branch.branch_id],
    open,
  )
  const [form, setForm] = useState<TripInput>({
    vehicle_id: '',
    driver_user_id: null,
    purpose: '',
    start_location: '',
    destination: '',
    start_odometer: null,
    start_now: false,
    notes: '',
  })
  const [source, setSource] = useState<PlaceValue>(emptyPlace())
  const [destination, setDestination] = useState<PlaceValue>(emptyPlace())
  const [fields, setFields] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const selected = vehicles.data?.find((v) => v.id === form.vehicle_id)
  const drivers = useAsync(
    () => (selected?.branch_id ? vehicleService.drivers(selected.branch_id) : Promise.resolve([])),
    [selected?.branch_id],
    open && !!selected?.branch_id,
  )

  const submit = async () => {
    setSaving(true)
    setError(null)
    setFields({})
    try {
      await vehicleService.createTrip({
        ...form,
        purpose: form.purpose || null,
        notes: form.notes || null,
        driver_user_id: form.driver_user_id || null,
        start_odometer: form.start_odometer ?? null,
        start_location: source.text.trim(),
        destination: destination.text.trim(),
        start_lat: source.lat,
        start_lng: source.lng,
        dest_lat: destination.lat,
        dest_lng: destination.lng,
      })
      onSaved()
      setSource(emptyPlace())
      setDestination(emptyPlace())
      setForm({
        vehicle_id: '',
        driver_user_id: null,
        purpose: '',
        start_location: '',
        destination: '',
        start_odometer: null,
        start_now: false,
        notes: '',
      })
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setFields(err.fields)
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Plan trip"
      description="Choose the vehicle, then set the source and destination on the map."
      size="xl"
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={() => void submit()} loading={saving}>Create trip</Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label="Vehicle"
          value={form.vehicle_id}
          onChange={(e) => {
            const v = vehicles.data?.find((x) => x.id === e.target.value)
            setForm((f) => ({
              ...f,
              vehicle_id: e.target.value,
              driver_user_id: v?.driver_user_id ?? null,
              start_odometer: v?.odometer_km ?? null,
            }))
          }}
          error={fields.vehicle_id}
          required
        >
          <option value="">Select vehicle</option>
          {vehicles.data?.map((v) => (
            <option key={v.id} value={v.id}>{v.registration_number} · {v.branch_name}</option>
          ))}
        </Select>
        {isFleet && (
          <Select
            label="Driver"
            value={form.driver_user_id ?? ''}
            onChange={(e) => setForm((f) => ({ ...f, driver_user_id: e.target.value || null }))}
            error={fields.driver_user_id}
          >
            <option value="">Default / self</option>
            {drivers.data?.map((d) => (
              <option key={d.id} value={d.id}>{d.full_name}</option>
            ))}
          </Select>
        )}
        {!isFleet && (
          <p className="text-xs text-zinc-500 sm:self-end">You will be recorded as the driver unless a fleet manager assigns someone else.</p>
        )}
        </div>
        <Input label="Purpose" value={form.purpose ?? ''} onChange={(e) => setForm((f) => ({ ...f, purpose: e.target.value }))} error={fields.purpose} />
        <TripPlacesEditor
          source={source}
          destination={destination}
          branchId={selected?.branch_id ?? branch.branch_id ?? null}
          errors={fields}
          onChange={(next) => {
            setSource(next.source)
            setDestination(next.destination)
          }}
        />
        <Input
          label="Start odometer (km)"
          type="number"
          min={0}
          value={form.start_odometer ?? ''}
          onChange={(e) => setForm((f) => ({ ...f, start_odometer: e.target.value === '' ? null : Number(e.target.value) }))}
          error={fields.start_odometer}
        />
        <Textarea label="Notes" value={form.notes ?? ''} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={2} />
        <div>
          <Checkbox
            checked={!!form.start_now}
            onChange={(checked) => setForm((f) => ({ ...f, start_now: checked }))}
            label="Start trip now"
          />
          <p className="mt-1 text-xs text-zinc-500">Sets the vehicle to on trip immediately.</p>
        </div>
        {!session.branches.length && <p className="text-xs text-amber-600">No branch access — cannot create trips.</p>}
      </div>
    </Modal>
  )
}

function StartTripModal({ trip, onClose, onDone }: { trip: VehicleTrip | null; onClose: () => void; onDone: () => void }) {
  const [odometer, setOdometer] = useState<number | ''>('')
  const [fields, setFields] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async () => {
    if (!trip) return
    setSaving(true)
    setError(null)
    setFields({})
    try {
      await vehicleService.startTrip(trip.id, { start_odometer: odometer === '' ? null : Number(odometer) })
      onDone()
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setFields(err.fields)
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={!!trip}
      onClose={onClose}
      title={trip ? `Start ${trip.trip_number}?` : 'Start trip'}
      description="Confirm the starting odometer reading."
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={() => void submit()} loading={saving}>Start trip</Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <Input
          label="Start odometer (km)"
          type="number"
          min={0}
          value={odometer}
          onChange={(e) => setOdometer(e.target.value === '' ? '' : Number(e.target.value))}
          error={fields.start_odometer}
          hint={trip?.start_odometer != null ? `Planned reading: ${trip.start_odometer} km` : undefined}
        />
      </div>
    </Modal>
  )
}

function EndTripModal({ trip, onClose, onDone }: { trip: VehicleTrip | null; onClose: () => void; onDone: () => void }) {
  const [endOdometer, setEndOdometer] = useState<number | ''>('')
  const [distance, setDistance] = useState<number | ''>('')
  const [notes, setNotes] = useState('')
  const [fields, setFields] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async () => {
    if (!trip) return
    setSaving(true)
    setError(null)
    setFields({})
    try {
      await vehicleService.endTrip(trip.id, {
        end_odometer: endOdometer === '' ? null : Number(endOdometer),
        distance_km: distance === '' ? null : Number(distance),
        notes: notes || null,
      })
      onDone()
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setFields(err.fields)
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={!!trip}
      onClose={onClose}
      title={trip ? `End ${trip.trip_number}?` : 'End trip'}
      description="Enter the end odometer or distance travelled."
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={() => void submit()} loading={saving}>Complete trip</Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <Input
          label="End odometer (km)"
          type="number"
          min={0}
          value={endOdometer}
          onChange={(e) => setEndOdometer(e.target.value === '' ? '' : Number(e.target.value))}
          error={fields.end_odometer}
          hint={trip?.start_odometer != null ? `Start reading: ${trip.start_odometer} km` : undefined}
        />
        <Input
          label="Distance (km)"
          type="number"
          min={0}
          value={distance}
          onChange={(e) => setDistance(e.target.value === '' ? '' : Number(e.target.value))}
          error={fields.distance_km}
          hint="Required only if end odometer is not provided"
        />
        <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
      </div>
    </Modal>
  )
}

function CancelTripModal({ trip, onClose, onDone }: { trip: VehicleTrip | null; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [fields, setFields] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const confirm = useConfirm()

  const submit = async () => {
    if (!trip) return
    const ok = await confirm({
      title: `Cancel ${trip.trip_number}?`,
      message: 'The trip will be marked cancelled. If it was in progress, the vehicle returns to available.',
      confirmLabel: 'Cancel trip',
      danger: true,
    })
    if (!ok) return
    setSaving(true)
    setError(null)
    setFields({})
    try {
      await vehicleService.cancelTrip(trip.id, reason.trim())
      onDone()
      setReason('')
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setFields(err.fields)
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={!!trip}
      onClose={onClose}
      title={trip ? `Cancel ${trip.trip_number}` : 'Cancel trip'}
      description="Provide a short reason."
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Back</Button>
          <Button variant="danger" onClick={() => void submit()} loading={saving}>Cancel trip</Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <Textarea label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} error={fields.reason} required rows={3} />
      </div>
    </Modal>
  )
}
