import { Fuel, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { DateRangeFilter, FilterBar, rangeParams, type DateRangeValue } from '@/components/data/Filters'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { humanize, MiniStat, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox, Input, Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam, useListQuery } from '@/hooks/useListQuery'
import { ApiError, errorMessage } from '@/lib/api'
import { formatCurrency, formatDate, formatNumber, todayIso } from '@/lib/format'
import { vehicleService } from '@/services/vehicle.service'
import type { FuelInput, FuelLog } from '@/types/vehicles'

export function FuelTab() {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const canUpdate = can('vehicles.update')
  // Deleting a fill-up (and its pending expense) is for fleet managers only, as the API enforces.
  const canDelete = can('vehicles.update') && can('vehicles.create')
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_month' })
  const [vehicleId, setVehicleId] = useState('')
  const list = useListQuery([range.range, range.from, range.to, vehicleId])
  const vehicles = useAsync(() => vehicleService.options({ ...list.branch, pageSize: 100 }), [list.branch.branch_id])

  const { data, loading, error, reload } = useAsync(
    () =>
      vehicleService.listFuel({
        ...list.params,
        vehicle_id: vehicleId || undefined,
        ...rangeParams(range),
      }),
    [list.params.page, list.params.branch_id, list.pageSize, vehicleId, range.range, range.from, range.to],
  )

  const [formOpen, setFormOpen] = useState(false)

  const remove = async (row: FuelLog) => {
    const ok = await confirm({
      title: 'Delete fuel entry?',
      message: `${formatNumber(Number(row.litres))} L · ${formatCurrency(Number(row.amount))} on ${formatDate(row.fill_date)}. Linked pending expenses are removed too.`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await vehicleService.deleteFuel(row.id)
      toast.success('Fuel entry deleted')
      await reload()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  const columns: Column<FuelLog>[] = [
    {
      key: 'date',
      header: 'Date',
      render: (row) => formatDate(row.fill_date),
    },
    {
      key: 'vehicle',
      header: 'Vehicle',
      render: (row) => row.registration_number ?? '—',
    },
    {
      key: 'litres',
      header: 'Litres',
      align: 'right',
      render: (row) => formatNumber(Number(row.litres)),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (row) => formatCurrency(Number(row.amount)),
    },
    {
      key: 'station',
      header: 'Station',
      hideOnMobile: true,
      render: (row) => row.station ?? '—',
    },
    {
      key: 'expense',
      header: 'Expense',
      hideOnMobile: true,
      render: (row) =>
        row.expense_status ? (
          <Badge tone={toneFor(row.expense_status)}>{humanize(row.expense_status)}</Badge>
        ) : (
          '—'
        ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) =>
        canDelete && (!row.expense_status || row.expense_status === 'pending' || row.expense_status === 'rejected') ? (
          <button
            type="button"
            className="rounded-lg p-2 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"
            aria-label="Delete fuel entry"
            onClick={() => void remove(row)}
          >
            <Trash2 className="size-4" />
          </button>
        ) : null,
    },
  ]

  const totals = data?.totals

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <MiniStat label="Fill-ups" value={formatNumber(totals?.count ?? 0)} icon={<Fuel />} loading={loading && !data} />
        <MiniStat label="Litres" value={formatNumber(Number(totals?.litres ?? 0))} icon={<Fuel />} tone="sky" loading={loading && !data} />
        <MiniStat label="Amount" value={formatCurrency(Number(totals?.amount ?? 0))} icon={<Fuel />} tone="gold" loading={loading && !data} />
      </div>

      <Card className="overflow-hidden p-0">
        <FilterBar
          actions={
            <>
              <ImportButton type="fuel_logs" title="fuel logs" />
              <ExportMenu
                meta={{ title: 'Fuel logs', filename: 'vehicle-fuel' }}
                columns={[
                  { key: 'fill_date', header: 'Date' },
                  { key: 'registration_number', header: 'Vehicle' },
                  { key: 'litres', header: 'Litres' },
                  { key: 'amount', header: 'Amount' },
                  { key: 'station', header: 'Station' },
                  { key: 'expense_status', header: 'Expense' },
                ]}
                load={async () => {
                  const res = await vehicleService.listFuel({
                    ...list.branch,
                    vehicle_id: vehicleId || undefined,
                    ...rangeParams(range),
                    page: 1,
                    pageSize: 500,
                  })
                  return res.data
                }}
              />
              {canUpdate && (
                <Button icon={<Plus className="size-4" />} onClick={() => setFormOpen(true)}>
                  Log fill-up
                </Button>
              )}
            </>
          }
        >
          <Select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} aria-label="Vehicle" wrapperClassName="sm:w-48">
            <option value="">All vehicles</option>
            {vehicles.data?.map((v) => (
              <option key={v.id} value={v.id}>{v.registration_number}</option>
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
            icon: <Fuel />,
            title: 'No fuel logs',
            description: 'Record fill-ups to track spend and optionally raise a transportation expense.',
            action: canUpdate ? <Button icon={<Plus className="size-4" />} onClick={() => setFormOpen(true)}>Log fill-up</Button> : undefined,
          }}
          pagination={
            data
              ? { page: data.pagination.page, pageSize: data.pagination.pageSize, total: data.pagination.total, onChange: list.setPage }
              : undefined
          }
        />
      </Card>

      <FuelFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          setFormOpen(false)
          toast.success('Fuel logged')
          void reload()
        }}
      />
    </div>
  )
}

function FuelFormModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const branch = useBranchParam()
  const vehicles = useAsync(() => vehicleService.options({ ...branch, pageSize: 100 }), [branch.branch_id], open)
  const today = todayIso()
  const [form, setForm] = useState<FuelInput>({
    vehicle_id: '',
    fill_date: today,
    litres: 0,
    amount: 0,
    odometer_km: null,
    station: '',
    create_expense: true,
  })
  const [fields, setFields] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async () => {
    setSaving(true)
    setError(null)
    setFields({})
    try {
      await vehicleService.createFuel({
        ...form,
        station: form.station || null,
        odometer_km: form.odometer_km ?? null,
        trip_id: form.trip_id || null,
      })
      onSaved()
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
      title="Log fuel fill-up"
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={() => void submit()} loading={saving}>Save</Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <Select label="Vehicle" value={form.vehicle_id} onChange={(e) => setForm((f) => ({ ...f, vehicle_id: e.target.value }))} error={fields.vehicle_id} required>
          <option value="">Select vehicle</option>
          {vehicles.data?.map((v) => (
            <option key={v.id} value={v.id}>{v.registration_number} · {v.branch_name}</option>
          ))}
        </Select>
        <Input label="Date" type="date" value={form.fill_date} onChange={(e) => setForm((f) => ({ ...f, fill_date: e.target.value }))} error={fields.fill_date} required />
        <div className="grid grid-cols-2 gap-3">
          <Input label="Litres" type="number" min={0.01} step="0.01" value={form.litres || ''} onChange={(e) => setForm((f) => ({ ...f, litres: Number(e.target.value) }))} error={fields.litres} required />
          <Input label="Amount (₹)" type="number" min={0.01} step="0.01" value={form.amount || ''} onChange={(e) => setForm((f) => ({ ...f, amount: Number(e.target.value) }))} error={fields.amount} required />
        </div>
        <Input label="Odometer (km)" type="number" min={0} value={form.odometer_km ?? ''} onChange={(e) => setForm((f) => ({ ...f, odometer_km: e.target.value === '' ? null : Number(e.target.value) }))} error={fields.odometer_km} />
        <Input label="Station" value={form.station ?? ''} onChange={(e) => setForm((f) => ({ ...f, station: e.target.value }))} error={fields.station} />
        <Checkbox checked={!!form.create_expense} onChange={(checked) => setForm((f) => ({ ...f, create_expense: checked }))} label="Create pending transportation expense" />
      </div>
    </Modal>
  )
}
