import { CheckCircle2, Pencil, Printer, Trash2, Truck, Undo2, XCircle } from 'lucide-react'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { ErrorState } from '@/components/ui/Feedback'
import { Input, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useAsk, useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError, errorMessage } from '@/lib/api'
import { formatDate, formatDateTime, formatNumber } from '@/lib/format'
import { depotSupplyService } from '@/services/depot-supply.service'
import type { DepotDispatchDetail, DepotSupplyMeta } from '@/types/depot-supply'
import { printDeliveryChallan } from './challan'
import { DispatchStatusBadge, VehicleFields, type VehicleState } from './shared'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-zinc-500 dark:text-zinc-400">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium break-words text-zinc-900 dark:text-white">{children || '—'}</dd>
    </div>
  )
}

const date = (value: string | null) => (value ? formatDate(value) : null)

export function DispatchDetailModal({
  id,
  meta,
  onClose,
  onEdit,
  onChanged,
}: {
  id: string | null
  meta: DepotSupplyMeta | null
  onClose: () => void
  onEdit: (dispatch: DepotDispatchDetail) => void
  onChanged: () => void | Promise<void>
}) {
  const { can } = useAuth()
  const toast = useToast()
  const ask = useAsk()
  const confirm = useConfirm()
  const detail = useAsync(() => depotSupplyService.get(id!), [id], !!id)
  const [dispatchOpen, setDispatchOpen] = useState(false)
  const [deliverOpen, setDeliverOpen] = useState(false)

  const canUpdate = can('depot_supply.update')
  const canDelete = can('depot_supply.delete')
  const d = detail.data && detail.data.id === id ? detail.data : null

  const afterChange = async (message: string, updated?: DepotDispatchDetail) => {
    toast.success(message)
    if (updated) detail.setData({ ...updated, company: d?.company })
    await detail.reload()
    await onChanged()
  }

  const reject = async (row: DepotDispatchDetail) => {
    const reason = await ask({
      title: `Reject ${row.dispatch_number}?`,
      message: `Record that ${row.depot_name} depot refused this consignment of ${formatNumber(row.total_cases)} cases.`,
      label: 'Reason given by the depot',
      minLength: 3,
      confirmLabel: 'Mark rejected',
      danger: true,
    })
    if (reason === null) return
    try {
      await afterChange('Consignment marked rejected', await depotSupplyService.reject(row.id, reason.trim()))
    } catch (err) {
      toast.error('Could not reject', errorMessage(err))
    }
  }

  const cancel = async (row: DepotDispatchDetail) => {
    const reason = await ask({
      title: `Cancel ${row.dispatch_number}?`,
      message: row.status === 'dispatched' ? 'The consignment is in transit. Cancel only if it was recalled before reaching the depot.' : 'The draft will be kept for the record but cannot be dispatched.',
      label: 'Reason for cancelling',
      minLength: 3,
      confirmLabel: 'Cancel dispatch',
      danger: true,
    })
    if (reason === null) return
    try {
      await afterChange('Dispatch cancelled', await depotSupplyService.cancel(row.id, reason.trim()))
    } catch (err) {
      toast.error('Could not cancel', errorMessage(err))
    }
  }

  const remove = async (row: DepotDispatchDetail) => {
    const ok = await confirm({
      title: `Delete ${row.dispatch_number}?`,
      message: 'Only drafts can be deleted. This cannot be undone.',
      confirmLabel: 'Delete draft',
      danger: true,
    })
    if (!ok) return
    try {
      await depotSupplyService.remove(row.id)
      toast.success('Draft deleted')
      onClose()
      await onChanged()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  const footer = d ? (
    <>
      <Button variant="outline" icon={<Printer className="size-4" />} onClick={() => printDeliveryChallan(d)}>
        Challan
      </Button>
      {d.status === 'draft' && canDelete && (
        <Button variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => void remove(d)}>
          Delete
        </Button>
      )}
      {(d.status === 'draft' || d.status === 'dispatched') && canUpdate && (
        <Button variant="ghost" icon={<XCircle className="size-4" />} onClick={() => void cancel(d)}>
          Cancel
        </Button>
      )}
      {d.status === 'draft' && canUpdate && (
        <>
          <Button variant="outline" icon={<Pencil className="size-4" />} onClick={() => onEdit(d)}>
            Edit
          </Button>
          <Button icon={<Truck className="size-4" />} onClick={() => setDispatchOpen(true)}>
            Dispatch
          </Button>
        </>
      )}
      {d.status === 'dispatched' && canUpdate && (
        <>
          <Button variant="outline" icon={<Undo2 className="size-4" />} onClick={() => void reject(d)}>
            Reject
          </Button>
          <Button icon={<CheckCircle2 className="size-4" />} onClick={() => setDeliverOpen(true)}>
            Mark delivered
          </Button>
        </>
      )}
    </>
  ) : undefined

  return (
    <>
      <Modal
        open={!!id}
        onClose={onClose}
        size="xl"
        title={d?.dispatch_number ?? 'Dispatch'}
        description={d ? `${d.branch_name} → ${d.depot_name} (${d.region_name})` : undefined}
        footer={footer}
      >
        {detail.error && !d ? (
          <ErrorState message={errorMessage(detail.error)} onRetry={detail.reload} />
        ) : !d ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <DispatchStatusBadge status={d.status} />
              <span className="text-sm text-zinc-500">
                {formatNumber(d.total_cases)} cases · {d.items.length} line{d.items.length === 1 ? '' : 's'}
              </span>
            </div>
            {d.rejection_reason && (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Rejected by depot: {d.rejection_reason}</p>
            )}
            {d.cancel_reason && (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">Cancelled: {d.cancel_reason}</p>
            )}
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              <Field label="Indent no.">{d.indent_number}</Field>
              <Field label="Indent date">{date(d.indent_date)}</Field>
              <Field label="Transport permit">{d.transport_permit_number}</Field>
              <Field label="Permit valid until">{date(d.permit_valid_until)}</Field>
              <Field label="Vehicle">{d.vehicle_number ?? d.fleet_vehicle_number}</Field>
              <Field label="Driver">{[d.driver_name, d.driver_phone].filter(Boolean).join(' · ')}</Field>
              <Field label="Dispatch date">{date(d.dispatch_date)}</Field>
              <Field label="Expected delivery">{date(d.expected_delivery_date)}</Field>
              {d.status === 'delivered' && (
                <>
                  <Field label="Delivered on">{date(d.delivered_on)}</Field>
                  <Field label="Received by">{d.received_by}</Field>
                </>
              )}
              <Field label="Created by">{d.created_by_name ? `${d.created_by_name} · ${formatDateTime(d.created_at)}` : formatDateTime(d.created_at)}</Field>
              {d.dispatched_by_name && <Field label="Dispatched by">{`${d.dispatched_by_name} · ${formatDateTime(d.dispatched_at)}`}</Field>}
            </dl>
            {d.notes && <p className="text-sm whitespace-pre-line text-zinc-600 dark:text-zinc-300">{d.notes}</p>}

            <div className="overflow-x-auto rounded-2xl border border-zinc-100 dark:border-white/5">
              <table className="w-full min-w-[520px] text-sm">
                <thead className="bg-zinc-50 text-left text-xs text-zinc-500 uppercase dark:bg-white/5">
                  <tr>
                    <th className="px-3 py-2">Brand</th>
                    <th className="px-3 py-2 text-right">Size</th>
                    <th className="px-3 py-2">Batch</th>
                    <th className="px-3 py-2 text-right">Btl/case</th>
                    <th className="px-3 py-2 text-right">Cases</th>
                    <th className="px-3 py-2 text-right">Bottles</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-white/5">
                  {d.items.map((item) => (
                    <tr key={item.id}>
                      <td className="px-3 py-2 font-medium">{item.brand_name}</td>
                      <td className="px-3 py-2 text-right">{item.pack_size_ml} ml</td>
                      <td className="px-3 py-2">{item.batch_number ?? '—'}</td>
                      <td className="px-3 py-2 text-right">{item.bottles_per_case}</td>
                      <td className="px-3 py-2 text-right font-semibold">{formatNumber(item.cases)}</td>
                      <td className="px-3 py-2 text-right text-zinc-500">{formatNumber(item.bottles)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-zinc-50 font-semibold dark:bg-white/5">
                  <tr>
                    <td className="px-3 py-2" colSpan={4}>
                      Total
                    </td>
                    <td className="px-3 py-2 text-right">{formatNumber(d.total_cases)}</td>
                    <td className="px-3 py-2 text-right">{formatNumber(d.items.reduce((sum, item) => sum + item.bottles, 0))}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
      </Modal>

      <DispatchTransportModal
        open={dispatchOpen}
        dispatch={d}
        meta={meta}
        onClose={() => setDispatchOpen(false)}
        onDone={async (updated) => {
          setDispatchOpen(false)
          await afterChange('Consignment dispatched', updated)
        }}
      />
      <DeliverModal
        open={deliverOpen}
        dispatch={d}
        today={meta?.today}
        onClose={() => setDeliverOpen(false)}
        onDone={async (updated) => {
          setDeliverOpen(false)
          await afterChange('Marked delivered', updated)
        }}
      />
    </>
  )
}

function FormAlert({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
      {message}
    </div>
  )
}

const fieldErrors = (error: unknown): Record<string, string> => {
  if (!(error instanceof ApiError)) return {}
  if (Object.keys(error.fields).length) return error.fields
  return error.details && typeof error.details === 'object' ? (error.details as Record<string, string>) : {}
}

function DispatchTransportModal({
  open,
  dispatch,
  meta,
  onClose,
  onDone,
}: {
  open: boolean
  dispatch: DepotDispatchDetail | null
  meta: DepotSupplyMeta | null
  onClose: () => void
  onDone: (updated: DepotDispatchDetail) => void
}) {
  const [permit, setPermit] = useState('')
  const [validUntil, setValidUntil] = useState('')
  const [vehicle, setVehicle] = useState<VehicleState>({ vehicle_id: '', vehicle_number: '', driver_name: '', driver_phone: '' })
  const [dispatchDate, setDispatchDate] = useState('')
  const [expected, setExpected] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open || !dispatch) return
    setErrors({})
    setFormError(null)
    setPermit(dispatch.transport_permit_number ?? '')
    setValidUntil(dispatch.permit_valid_until ?? '')
    setVehicle({
      vehicle_id: dispatch.vehicle_id ?? '',
      vehicle_number: dispatch.vehicle_id ? '' : (dispatch.vehicle_number ?? ''),
      driver_name: dispatch.driver_name ?? '',
      driver_phone: dispatch.driver_phone ?? '',
    })
    const today = meta?.today ?? ''
    setDispatchDate(dispatch.dispatch_date && dispatch.dispatch_date <= today ? dispatch.dispatch_date : today)
    setExpected(dispatch.expected_delivery_date ?? '')
  }, [open, dispatch, meta])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!dispatch) return
    const local: Record<string, string> = {}
    if (!permit.trim()) local.transport_permit_number = 'Required'
    if (!validUntil) local.permit_valid_until = 'Required'
    else if (dispatchDate && validUntil < dispatchDate) local.permit_valid_until = 'Permit expires before the dispatch date'
    if (!vehicle.vehicle_id && !vehicle.vehicle_number.trim()) local.vehicle_number = 'Select a fleet vehicle or enter the number'
    if (!dispatchDate) local.dispatch_date = 'Required'
    setErrors(local)
    setFormError(null)
    if (Object.keys(local).length) return
    setSaving(true)
    try {
      const updated = await depotSupplyService.dispatch(dispatch.id, {
        transport_permit_number: permit.trim(),
        permit_valid_until: validUntil,
        vehicle_id: vehicle.vehicle_id || null,
        vehicle_number: vehicle.vehicle_id ? null : vehicle.vehicle_number.trim(),
        driver_name: vehicle.driver_name.trim() || null,
        driver_phone: vehicle.driver_phone.trim() || null,
        dispatch_date: dispatchDate,
        expected_delivery_date: expected || null,
      })
      onDone(updated)
    } catch (error) {
      setErrors(fieldErrors(error))
      setFormError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const vehicles = (meta?.vehicles ?? []).filter((v) => !dispatch || v.branch_id === dispatch.branch_id)

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="lg"
      title={dispatch ? `Dispatch ${dispatch.dispatch_number}` : 'Dispatch'}
      description={dispatch ? `${formatNumber(dispatch.total_cases)} cases to ${dispatch.depot_name}. Confirm the excise transport permit and vehicle.` : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="depot-dispatch-transport" loading={saving} icon={<Truck className="size-4" />}>
            Dispatch now
          </Button>
        </>
      }
    >
      <form id="depot-dispatch-transport" onSubmit={submit} className="space-y-4" noValidate>
        <FormAlert message={formError} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Transport permit no." required value={permit} onChange={(e) => setPermit(e.target.value)} error={errors.transport_permit_number} maxLength={60} />
          <Input label="Permit valid until" required type="date" value={validUntil} min={dispatchDate || undefined} onChange={(e) => setValidUntil(e.target.value)} error={errors.permit_valid_until} />
          <VehicleFields vehicles={vehicles} value={vehicle} onChange={setVehicle} errors={errors} required />
          <Input label="Dispatch date" required type="date" value={dispatchDate} max={meta?.today} onChange={(e) => setDispatchDate(e.target.value)} error={errors.dispatch_date} />
          <Input label="Expected delivery" type="date" value={expected} min={dispatchDate || undefined} onChange={(e) => setExpected(e.target.value)} error={errors.expected_delivery_date} />
        </div>
      </form>
    </Modal>
  )
}

function DeliverModal({
  open,
  dispatch,
  today,
  onClose,
  onDone,
}: {
  open: boolean
  dispatch: DepotDispatchDetail | null
  today?: string
  onClose: () => void
  onDone: (updated: DepotDispatchDetail) => void
}) {
  const [deliveredOn, setDeliveredOn] = useState('')
  const [receivedBy, setReceivedBy] = useState('')
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setDeliveredOn(today ?? '')
    setReceivedBy('')
    setNotes('')
    setErrors({})
    setFormError(null)
  }, [open, today])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!dispatch) return
    const local: Record<string, string> = {}
    if (!deliveredOn) local.delivered_on = 'Required'
    if (receivedBy.trim().length < 2) local.received_by = 'Enter who received it at the depot'
    setErrors(local)
    setFormError(null)
    if (Object.keys(local).length) return
    setSaving(true)
    try {
      onDone(await depotSupplyService.deliver(dispatch.id, { delivered_on: deliveredOn, received_by: receivedBy.trim(), notes: notes.trim() || null }))
    } catch (error) {
      setErrors(fieldErrors(error))
      setFormError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title={dispatch ? `Delivered · ${dispatch.dispatch_number}` : 'Mark delivered'}
      description={dispatch ? `${formatNumber(dispatch.total_cases)} cases received at ${dispatch.depot_name} depot.` : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="depot-dispatch-deliver" loading={saving} icon={<CheckCircle2 className="size-4" />}>
            Mark delivered
          </Button>
        </>
      }
    >
      <form id="depot-dispatch-deliver" onSubmit={submit} className="space-y-4" noValidate>
        <FormAlert message={formError} />
        <Input
          label="Delivered on"
          required
          type="date"
          value={deliveredOn}
          min={dispatch?.dispatch_date ?? undefined}
          max={today}
          onChange={(e) => setDeliveredOn(e.target.value)}
          error={errors.delivered_on}
        />
        <Input label="Received by (depot officer)" required value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} error={errors.received_by} maxLength={150} />
        <Textarea label="Delivery remarks" value={notes} onChange={(e) => setNotes(e.target.value)} error={errors.notes} rows={2} maxLength={1000} />
      </form>
    </Modal>
  )
}
