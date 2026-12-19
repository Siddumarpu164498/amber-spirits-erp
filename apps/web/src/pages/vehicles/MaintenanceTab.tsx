import { CheckCircle2, MoreVertical, Plus, Wrench, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { FilterBar } from '@/components/data/Filters'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox, Input, Select, Textarea } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam, useListQuery } from '@/hooks/useListQuery'
import { ApiError, errorMessage } from '@/lib/api'
import { formatCurrency, formatDate, todayIso } from '@/lib/format'
import { vehicleService } from '@/services/vehicle.service'
import type { CompleteMaintenanceInput, MaintenanceInput, MaintenanceRecord, MaintenanceStatus } from '@/types/vehicles'

export function MaintenanceTab() {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  // Service records are kept by fleet managers (vehicles.create + vehicles.update), as the API enforces.
  const canManage = can('vehicles.create') && can('vehicles.update')
  const [status, setStatus] = useState<MaintenanceStatus | ''>('scheduled')
  const [vehicleId, setVehicleId] = useState('')
  const list = useListQuery([status, vehicleId])
  const vehicles = useAsync(() => vehicleService.options({ ...list.branch, pageSize: 100 }), [list.branch.branch_id])

  const { data, loading, error, reload } = useAsync(
    () =>
      vehicleService.listMaintenance({
        ...list.params,
        vehicle_id: vehicleId || undefined,
        status: status || undefined,
      }),
    [list.params.page, list.params.branch_id, list.pageSize, vehicleId, status],
  )

  const [formOpen, setFormOpen] = useState(false)
  const [completeRow, setCompleteRow] = useState<MaintenanceRecord | null>(null)

  const cancel = async (row: MaintenanceRecord) => {
    const ok = await confirm({
      title: `Cancel ${row.service_type}?`,
      message: `Scheduled for ${formatDate(row.service_date)} on ${row.registration_number}.`,
      confirmLabel: 'Cancel service',
      danger: true,
    })
    if (!ok) return
    try {
      await vehicleService.cancelMaintenance(row.id)
      toast.success('Maintenance cancelled')
      await reload()
    } catch (err) {
      toast.error('Could not cancel', errorMessage(err))
    }
  }

  const columns: Column<MaintenanceRecord>[] = [
    {
      key: 'service',
      header: 'Service',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.service_type}</p>
          <p className="text-xs text-zinc-500">{row.registration_number}</p>
        </div>
      ),
    },
    { key: 'date', header: 'Date', render: (row) => formatDate(row.service_date) },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <Badge tone={toneFor(row.status)} dot>{humanize(row.status)}</Badge>,
    },
    {
      key: 'cost',
      header: 'Cost',
      align: 'right',
      render: (row) => formatCurrency(Number(row.cost)),
    },
    {
      key: 'vendor',
      header: 'Vendor',
      hideOnMobile: true,
      render: (row) => row.vendor ?? '—',
    },
    {
      key: 'next',
      header: 'Next due',
      hideOnMobile: true,
      render: (row) => (row.next_due_date ? formatDate(row.next_due_date) : '—'),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) =>
        canManage && row.status === 'scheduled' ? (
          <Dropdown
            className="w-48"
            trigger={({ toggle }) => (
              <button type="button" onClick={toggle} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5" aria-label="Maintenance actions">
                <MoreVertical className="size-4" />
              </button>
            )}
          >
            {(close) => (
              <div className="py-1.5">
                <MenuItem icon={<CheckCircle2 />} onClick={() => { close(); setCompleteRow(row) }}>Complete</MenuItem>
                <MenuItem icon={<XCircle />} danger onClick={() => { close(); void cancel(row) }}>Cancel</MenuItem>
              </div>
            )}
          </Dropdown>
        ) : null,
    },
  ]

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden p-0">
        <FilterBar
          actions={
            <>
              <ImportButton type="maintenance" title="maintenance records" />
              <ExportMenu
                meta={{ title: 'Maintenance', filename: 'vehicle-maintenance' }}
                columns={[
                  { key: 'service_type', header: 'Service' },
                  { key: 'registration_number', header: 'Vehicle' },
                  { key: 'service_date', header: 'Date' },
                  { key: 'status', header: 'Status' },
                  { key: 'cost', header: 'Cost' },
                  { key: 'vendor', header: 'Vendor' },
                  { key: 'next_due_date', header: 'Next due' },
                ]}
                load={async () => {
                  const res = await vehicleService.listMaintenance({
                    ...list.branch,
                    vehicle_id: vehicleId || undefined,
                    status: status || undefined,
                    page: 1,
                    pageSize: 500,
                  })
                  return res.data
                }}
              />
              {canManage && (
                <Button icon={<Plus className="size-4" />} onClick={() => setFormOpen(true)}>
                  Schedule service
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
          <Select value={status} onChange={(e) => setStatus(e.target.value as MaintenanceStatus | '')} aria-label="Status" wrapperClassName="sm:w-40">
            <option value="">All statuses</option>
            {(['scheduled', 'completed', 'cancelled'] as MaintenanceStatus[]).map((s) => (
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
          empty={{
            icon: <Wrench />,
            title: 'No maintenance records',
            description: 'Schedule servicing and mark it complete with cost when done.',
            action: canManage ? <Button icon={<Plus className="size-4" />} onClick={() => setFormOpen(true)}>Schedule service</Button> : undefined,
          }}
          pagination={
            data
              ? { page: data.pagination.page, pageSize: data.pagination.pageSize, total: data.pagination.total, onChange: list.setPage }
              : undefined
          }
        />
      </Card>

      <MaintenanceFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          setFormOpen(false)
          toast.success('Maintenance saved')
          void reload()
        }}
      />

      <CompleteModal
        record={completeRow}
        onClose={() => setCompleteRow(null)}
        onDone={() => {
          setCompleteRow(null)
          toast.success('Service completed')
          void reload()
        }}
      />
    </div>
  )
}

function MaintenanceFormModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const branch = useBranchParam()
  const vehicles = useAsync(() => vehicleService.options({ ...branch, pageSize: 100 }), [branch.branch_id], open)
  const today = todayIso()
  const [form, setForm] = useState<MaintenanceInput>({
    vehicle_id: '',
    service_date: today,
    service_type: '',
    description: '',
    cost: 0,
    odometer_km: null,
    vendor: '',
    next_due_date: '',
    status: 'scheduled',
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
      await vehicleService.createMaintenance({
        ...form,
        description: form.description || null,
        vendor: form.vendor || null,
        next_due_date: form.next_due_date || null,
        odometer_km: form.odometer_km ?? null,
        cost: form.cost ?? 0,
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
      title="Schedule maintenance"
      locked={saving}
      size="lg"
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
            <option key={v.id} value={v.id}>{v.registration_number}</option>
          ))}
        </Select>
        <Input label="Service type" value={form.service_type} onChange={(e) => setForm((f) => ({ ...f, service_type: e.target.value }))} error={fields.service_type} required placeholder="Oil change, tyre, fitness…" />
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Service date" type="date" value={form.service_date} onChange={(e) => setForm((f) => ({ ...f, service_date: e.target.value }))} error={fields.service_date} required />
          <Input label="Next due" type="date" value={form.next_due_date ?? ''} onChange={(e) => setForm((f) => ({ ...f, next_due_date: e.target.value }))} error={fields.next_due_date} />
          <Input label="Cost (₹)" type="number" min={0} value={form.cost || ''} onChange={(e) => setForm((f) => ({ ...f, cost: Number(e.target.value) || 0 }))} error={fields.cost} />
          <Input label="Odometer (km)" type="number" min={0} value={form.odometer_km ?? ''} onChange={(e) => setForm((f) => ({ ...f, odometer_km: e.target.value === '' ? null : Number(e.target.value) }))} error={fields.odometer_km} />
          <Input label="Vendor" value={form.vendor ?? ''} onChange={(e) => setForm((f) => ({ ...f, vendor: e.target.value }))} error={fields.vendor} />
          <Select label="Status" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as 'scheduled' | 'completed' }))}>
            <option value="scheduled">Scheduled</option>
            <option value="completed">Completed now</option>
          </Select>
        </div>
        <Textarea label="Description" value={form.description ?? ''} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} rows={2} />
        {form.status === 'completed' && (
          <Checkbox checked={!!form.create_expense} onChange={(checked) => setForm((f) => ({ ...f, create_expense: checked }))} label="Create pending maintenance expense when cost > 0" />
        )}
      </div>
    </Modal>
  )
}

function CompleteModal({ record, onClose, onDone }: { record: MaintenanceRecord | null; onClose: () => void; onDone: () => void }) {
  const today = todayIso()
  const [form, setForm] = useState<CompleteMaintenanceInput>({
    service_date: today,
    cost: 0,
    odometer_km: null,
    next_due_date: null,
    create_expense: true,
  })
  const [fields, setFields] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!record) return
    setForm({
      service_date: record.service_date || today,
      cost: Number(record.cost ?? 0),
      odometer_km: record.odometer_km ?? null,
      next_due_date: record.next_due_date ?? null,
      create_expense: true,
    })
    setFields({})
    setError(null)
  }, [record, today])

  const submit = async () => {
    if (!record) return
    setSaving(true)
    setError(null)
    setFields({})
    try {
      await vehicleService.completeMaintenance(record.id, {
        ...form,
        next_due_date: form.next_due_date || null,
        odometer_km: form.odometer_km ?? null,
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
      open={!!record}
      onClose={onClose}
      title={record ? `Complete ${record.service_type}` : 'Complete service'}
      description={record ? `${record.registration_number} · ${formatDate(record.service_date)}` : undefined}
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={() => void submit()} loading={saving}>Mark completed</Button>
        </>
      }
    >
      <div className="space-y-3">
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <Input label="Service date" type="date" value={form.service_date} onChange={(e) => setForm((f) => ({ ...f, service_date: e.target.value }))} error={fields.service_date} required />
        <Input label="Cost (₹)" type="number" min={0} value={form.cost} onChange={(e) => setForm((f) => ({ ...f, cost: Number(e.target.value) || 0 }))} error={fields.cost} required />
        <Input label="Odometer (km)" type="number" min={0} value={form.odometer_km ?? ''} onChange={(e) => setForm((f) => ({ ...f, odometer_km: e.target.value === '' ? null : Number(e.target.value) }))} error={fields.odometer_km} />
        <Input label="Next due" type="date" value={form.next_due_date ?? ''} onChange={(e) => setForm((f) => ({ ...f, next_due_date: e.target.value || null }))} error={fields.next_due_date} />
        <Checkbox checked={!!form.create_expense} onChange={(checked) => setForm((f) => ({ ...f, create_expense: checked }))} label={`Create expense${form.cost > 0 ? ` (${formatCurrency(form.cost)})` : ''}`} />
        {form.cost === 0 && <p className="text-xs text-zinc-500">Enter the final cost. Expense is created only when cost is greater than zero.</p>}
      </div>
    </Modal>
  )
}
