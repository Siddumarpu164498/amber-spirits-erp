import { MoreVertical, Pencil, Plus, Power, Trash2, Truck } from 'lucide-react'
import { useMemo, useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { FilterBar, SearchInput } from '@/components/data/Filters'
import { humanize, MiniStat, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatCurrency, formatDate, formatNumber } from '@/lib/format'
import { vehicleService } from '@/services/vehicle.service'
import type { Vehicle, VehicleStatus } from '@/types/vehicles'
import { VehicleDetailDrawer } from './VehicleDetailDrawer'
import { VehicleFormModal } from './VehicleFormModal'

const STATUS_OPTIONS: VehicleStatus[] = ['available', 'on_trip', 'maintenance', 'inactive']

export function VehiclesTab() {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const canCreate = can('vehicles.create')
  const canDelete = can('vehicles.delete')
  const canUpdateStatus = can('vehicles.create') || can('vehicles.update')

  const [status, setStatus] = useState<VehicleStatus | ''>('')
  const list = useListQuery([status])
  const { data, loading, error, reload } = useAsync(
    () => vehicleService.list({ ...list.params, status: status || undefined }),
    [list.params.page, list.params.search, list.params.branch_id, list.pageSize, status],
  )

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Vehicle | null>(null)
  const [detail, setDetail] = useState<Vehicle | null>(null)

  const counts = useMemo(() => {
    const map: Record<string, number> = {}
    for (const c of data?.counts ?? []) map[c.status] = c.count
    return map
  }, [data])

  const changeStatus = async (vehicle: Vehicle, next: Exclude<VehicleStatus, 'on_trip'>) => {
    const ok = await confirm({
      title: `${humanize(next)} ${vehicle.registration_number}?`,
      message:
        next === 'inactive'
          ? 'The vehicle will be hidden from the live map and cannot start new trips.'
          : next === 'maintenance'
            ? 'Mark this vehicle as under maintenance. Active trips must be finished first.'
            : 'Mark this vehicle as available for trips.',
      confirmLabel: humanize(next),
      danger: next === 'inactive',
    })
    if (!ok) return
    try {
      await vehicleService.setStatus(vehicle.id, next)
      toast.success('Status updated', `${vehicle.registration_number} is now ${humanize(next)}`)
      await reload()
    } catch (err) {
      toast.error('Could not update status', errorMessage(err))
    }
  }

  const remove = async (vehicle: Vehicle) => {
    const ok = await confirm({
      title: `Delete ${vehicle.registration_number}?`,
      message: 'Vehicles with trip, fuel or maintenance history cannot be deleted — mark them inactive instead.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await vehicleService.remove(vehicle.id)
      toast.success('Vehicle deleted')
      await reload()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  const columns: Column<Vehicle>[] = [
    {
      key: 'reg',
      header: 'Vehicle',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.registration_number}</p>
          <p className="text-xs text-zinc-500">{humanize(row.vehicle_type)}{row.model ? ` · ${row.model}` : ''}</p>
        </div>
      ),
    },
    { key: 'branch', header: 'Branch', hideOnMobile: true, render: (row) => row.branch_name },
    {
      key: 'driver',
      header: 'Driver',
      render: (row) => row.driver_name ?? <span className="text-zinc-400 italic">Unassigned</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <Badge tone={toneFor(row.status)} dot>
          {humanize(row.status)}
        </Badge>
      ),
    },
    {
      key: 'odometer',
      header: 'Odometer',
      hideOnMobile: true,
      align: 'right',
      render: (row) => (row.odometer_km != null ? `${formatNumber(row.odometer_km)} km` : '—'),
    },
    {
      key: 'fuel',
      header: 'Fuel (month)',
      hideOnMobile: true,
      align: 'right',
      render: (row) => formatCurrency(Number(row.fuel_this_month)),
    },
    {
      key: 'service',
      header: 'Service due',
      hideOnMobile: true,
      render: (row) =>
        row.next_service_due || row.next_scheduled_service
          ? formatDate(row.next_service_due ?? row.next_scheduled_service!)
          : '—',
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) =>
        (canCreate || canDelete || canUpdateStatus) && (
          <Dropdown
            className="w-52"
            trigger={({ toggle }) => (
              <button type="button" onClick={(e) => { e.stopPropagation(); toggle() }} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/5" aria-label="Vehicle actions">
                <MoreVertical className="size-4" />
              </button>
            )}
          >
            {(close) => (
              <div className="py-1.5">
                {canCreate && (
                  <MenuItem icon={<Pencil />} onClick={() => { close(); setEditing(row); setFormOpen(true) }}>
                    Edit
                  </MenuItem>
                )}
                {canUpdateStatus && row.status !== 'on_trip' && row.status !== 'available' && (
                  <MenuItem icon={<Power />} onClick={() => { close(); void changeStatus(row, 'available') }}>
                    Mark available
                  </MenuItem>
                )}
                {canUpdateStatus && row.status !== 'on_trip' && row.status !== 'maintenance' && (
                  <MenuItem icon={<Power />} onClick={() => { close(); void changeStatus(row, 'maintenance') }}>
                    Mark maintenance
                  </MenuItem>
                )}
                {canUpdateStatus && row.status !== 'on_trip' && row.status !== 'inactive' && (
                  <MenuItem icon={<Power />} onClick={() => { close(); void changeStatus(row, 'inactive') }}>
                    Mark inactive
                  </MenuItem>
                )}
                {canDelete && (
                  <>
                    <div className="my-1 h-px bg-zinc-100 dark:bg-white/5" />
                    <MenuItem icon={<Trash2 />} danger onClick={() => { close(); void remove(row) }}>
                      Delete
                    </MenuItem>
                  </>
                )}
              </div>
            )}
          </Dropdown>
        ),
    },
  ]

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <MiniStat
          label="All"
          value={formatNumber(data?.pagination.total ?? 0)}
          icon={<Truck />}
          loading={loading && !data}
          active={!status}
          onClick={() => setStatus('')}
        />
        {STATUS_OPTIONS.map((s) => (
          <MiniStat
            key={s}
            label={humanize(s)}
            value={formatNumber(counts[s] ?? 0)}
            icon={<Truck />}
            tone={s === 'available' ? 'emerald' : s === 'on_trip' ? 'sky' : s === 'maintenance' ? 'amber' : 'red'}
            loading={loading && !data}
            active={status === s}
            onClick={() => setStatus(s)}
          />
        ))}
      </div>

      {data && (
        <p className="text-xs text-zinc-500">
          GPS device ingest: {data.gps_ingest_enabled ? 'enabled' : 'not configured'}
        </p>
      )}

      <Card className="overflow-hidden p-0">
        <FilterBar
          actions={
            <>
              <ImportButton type="vehicles" title="vehicles" />
              <ExportMenu
                meta={{ title: 'Vehicles', filename: 'vehicles' }}
                columns={[
                  { key: 'registration_number', header: 'Registration' },
                  { key: 'vehicle_type', header: 'Type' },
                  { key: 'branch_name', header: 'Branch' },
                  { key: 'driver_name', header: 'Driver' },
                  { key: 'status', header: 'Status' },
                  { key: 'odometer_km', header: 'Odometer' },
                  { key: 'fuel_this_month', header: 'Fuel this month' },
                ]}
                load={async () => {
                  const res = await vehicleService.list({
                    ...list.branch,
                    search: list.debouncedSearch || undefined,
                    status: status || undefined,
                    page: 1,
                    pageSize: 500,
                  })
                  return res.data
                }}
              />
              {canCreate && (
                <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>
                  Add vehicle
                </Button>
              )}
            </>
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search registration, model or driver" />
          <Select value={status} onChange={(e) => setStatus(e.target.value as VehicleStatus | '')} aria-label="Status" wrapperClassName="sm:w-44">
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>{humanize(s)}</option>
            ))}
          </Select>
        </FilterBar>

        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(r) => r.id}
          loading={loading}
          error={error}
          onRetry={reload}
          onRowClick={(row) => setDetail(row)}
          empty={{
            icon: <Truck />,
            title: list.debouncedSearch || status ? 'No vehicles match' : 'No vehicles yet',
            description: canCreate && !list.debouncedSearch && !status ? 'Add your first vehicle to start tracking trips and fuel.' : 'Try a different filter.',
            action: canCreate && !list.debouncedSearch && !status ? (
              <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>Add vehicle</Button>
            ) : undefined,
          }}
          pagination={
            data
              ? { page: data.pagination.page, pageSize: data.pagination.pageSize, total: data.pagination.total, onChange: list.setPage }
              : undefined
          }
        />
      </Card>

      <VehicleFormModal
        open={formOpen}
        vehicle={editing}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          setFormOpen(false)
          toast.success(editing ? 'Vehicle updated' : 'Vehicle created')
          void reload()
        }}
      />

      {detail && (
        <VehicleDetailDrawer
          vehicle={detail}
          canEditDocs={canCreate}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  )
}
