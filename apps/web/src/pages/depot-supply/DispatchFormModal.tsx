import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { ApiError, errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { depotSupplyService } from '@/services/depot-supply.service'
import type { DepotDispatchDetail, DepotSupplyMeta, DispatchHeaderInput, DispatchItemInput } from '@/types/depot-supply'
import { DepotSelect, VehicleFields, type VehicleState } from './shared'

interface Line {
  key: number
  brand_id: string
  pack_size_ml: string
  cases: string
  bottles_per_case: string
  batch_number: string
}

let lineKey = 0
const blankLine = (): Line => ({ key: ++lineKey, brand_id: '', pack_size_ml: '', cases: '', bottles_per_case: '', batch_number: '' })

const orNull = (value: string) => (value.trim() ? value.trim() : null)

export function DispatchFormModal({
  open,
  meta,
  dispatch,
  defaultBranchId,
  onClose,
  onSaved,
}: {
  open: boolean
  meta: DepotSupplyMeta | null
  /** Draft being edited; null creates a new dispatch. */
  dispatch: DepotDispatchDetail | null
  defaultBranchId?: string
  onClose: () => void
  onSaved: (saved: DepotDispatchDetail) => void
}) {
  const [branchId, setBranchId] = useState('')
  const [depotId, setDepotId] = useState('')
  const [indentNumber, setIndentNumber] = useState('')
  const [indentDate, setIndentDate] = useState('')
  const [permitNumber, setPermitNumber] = useState('')
  const [permitValidUntil, setPermitValidUntil] = useState('')
  const [vehicle, setVehicle] = useState<VehicleState>({ vehicle_id: '', vehicle_number: '', driver_name: '', driver_phone: '' })
  const [dispatchDate, setDispatchDate] = useState('')
  const [expectedDate, setExpectedDate] = useState('')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<Line[]>([blankLine()])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setErrors({})
    setFormError(null)
    if (dispatch) {
      setBranchId(dispatch.branch_id)
      setDepotId(dispatch.depot_id)
      setIndentNumber(dispatch.indent_number ?? '')
      setIndentDate(dispatch.indent_date ?? '')
      setPermitNumber(dispatch.transport_permit_number ?? '')
      setPermitValidUntil(dispatch.permit_valid_until ?? '')
      setVehicle({
        vehicle_id: dispatch.vehicle_id ?? '',
        vehicle_number: dispatch.vehicle_id ? '' : (dispatch.vehicle_number ?? ''),
        driver_name: dispatch.driver_name ?? '',
        driver_phone: dispatch.driver_phone ?? '',
      })
      setDispatchDate(dispatch.dispatch_date ?? '')
      setExpectedDate(dispatch.expected_delivery_date ?? '')
      setNotes(dispatch.notes ?? '')
      setLines(
        dispatch.items.length
          ? dispatch.items.map((item) => ({
              key: ++lineKey,
              brand_id: item.brand_id,
              pack_size_ml: String(item.pack_size_ml),
              cases: String(item.cases),
              bottles_per_case: String(item.bottles_per_case),
              batch_number: item.batch_number ?? '',
            }))
          : [blankLine()],
      )
    } else {
      const fallback = meta?.branches.find((b) => b.id === defaultBranchId)?.id ?? meta?.branches[0]?.id ?? ''
      setBranchId(fallback)
      setDepotId('')
      setIndentNumber('')
      setIndentDate('')
      setPermitNumber('')
      setPermitValidUntil('')
      setVehicle({ vehicle_id: '', vehicle_number: '', driver_name: '', driver_phone: '' })
      setDispatchDate('')
      setExpectedDate('')
      setNotes('')
      setLines([blankLine()])
    }
  }, [open, dispatch, meta, defaultBranchId])

  const sizes = useMemo(() => {
    const list = [...(meta?.sizes ?? [])]
    // Keep sizes saved on an older draft selectable even if the size list changed since.
    for (const line of lines) {
      const ml = Number(line.pack_size_ml)
      if (ml && !list.some((s) => s.volume_ml === ml)) list.push({ code: `${ml}`, name: `${ml} ml`, volume_ml: ml, bottles_per_case: 12 })
    }
    return list
  }, [meta, lines])

  const totals = lines.reduce(
    (acc, line) => {
      const cases = Number(line.cases) || 0
      const perCase = Number(line.bottles_per_case) || 0
      return { cases: acc.cases + cases, bottles: acc.bottles + cases * perCase }
    },
    { cases: 0, bottles: 0 },
  )

  const updateLine = (key: number, patch: Partial<Line>) =>
    setLines((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)))

  const changeSize = (line: Line, value: string) => {
    const size = sizes.find((s) => String(s.volume_ml) === value)
    updateLine(line.key, { pack_size_ml: value, bottles_per_case: size ? String(size.bottles_per_case) : line.bottles_per_case })
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setErrors({})
    setFormError(null)
    const filled = lines.filter((line) => line.brand_id || line.pack_size_ml || line.cases)
    if (!filled.length) {
      setFormError('Add at least one line with brand, size and cases.')
      return
    }
    const items: DispatchItemInput[] = filled.map((line) => ({
      brand_id: line.brand_id,
      pack_size_ml: Number(line.pack_size_ml) || 0,
      cases: Number(line.cases) || 0,
      bottles_per_case: Number(line.bottles_per_case) || undefined,
      batch_number: orNull(line.batch_number),
    }))
    const header: DispatchHeaderInput = {
      depot_id: depotId,
      indent_number: orNull(indentNumber),
      indent_date: indentDate || null,
      transport_permit_number: orNull(permitNumber),
      permit_valid_until: permitValidUntil || null,
      vehicle_id: vehicle.vehicle_id || null,
      vehicle_number: vehicle.vehicle_id ? null : orNull(vehicle.vehicle_number),
      driver_name: orNull(vehicle.driver_name),
      driver_phone: orNull(vehicle.driver_phone),
      dispatch_date: dispatchDate || null,
      expected_delivery_date: expectedDate || null,
      notes: orNull(notes),
    }
    setSaving(true)
    try {
      const saved = dispatch
        ? await depotSupplyService.update(dispatch.id, { ...header, items })
        : await depotSupplyService.create({ ...header, branch_id: branchId, items })
      onSaved(saved)
    } catch (error) {
      if (error instanceof ApiError) {
        const fields = { ...error.fields }
        // Line errors arrive as `items.<index>.<field>` against the filled lines; map them back to row keys.
        const mapped: Record<string, string> = {}
        for (const [key, message] of Object.entries(fields)) {
          const match = /^items\.(\d+)\.(\w+)$/.exec(key)
          if (match) {
            const row = filled[Number(match[1])]
            if (row) mapped[`line.${row.key}.${match[2]}`] = message
          } else mapped[key] = message
        }
        if (error.details && typeof error.details === 'object' && error.code !== 'VALIDATION_ERROR') {
          for (const [key, message] of Object.entries(error.details as Record<string, string>)) {
            const match = /^items\.(\d+)\.(\w+)$/.exec(key)
            const row = match ? filled[Number(match[1])] : undefined
            if (match && row) mapped[`line.${row.key}.${match[2]}`] = String(message)
            else mapped[key] = String(message)
          }
        }
        setErrors(mapped)
      }
      setFormError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const branchVehicles = (meta?.vehicles ?? []).filter((v) => !branchId || v.branch_id === branchId)

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="xl"
      title={dispatch ? `Edit ${dispatch.dispatch_number}` : 'New depot dispatch'}
      description="Saved as a draft. Transport details can be completed now or when you dispatch."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="depot-dispatch-form" loading={saving}>
            {dispatch ? 'Save draft' : 'Create draft'}
          </Button>
        </>
      }
    >
      <form id="depot-dispatch-form" onSubmit={submit} className="space-y-5" noValidate>
        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </div>
        )}

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label="Dispatching unit"
            required
            value={branchId}
            disabled={!!dispatch}
            onChange={(e) => {
              setBranchId(e.target.value)
              setVehicle((v) => ({ ...v, vehicle_id: '' }))
            }}
            error={errors.branch_id}
            hint={dispatch ? 'The unit is fixed once the dispatch number is issued.' : undefined}
          >
            <option value="">Select unit</option>
            {(meta?.branches ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.code})
              </option>
            ))}
          </Select>
          <DepotSelect label="Destination depot" required regions={meta?.regions ?? []} value={depotId} onChange={setDepotId} error={errors.depot_id} />
          <Input label="Indent number" value={indentNumber} onChange={(e) => setIndentNumber(e.target.value)} error={errors.indent_number} maxLength={60} />
          <Input label="Indent date" type="date" value={indentDate} max={meta?.today} onChange={(e) => setIndentDate(e.target.value)} error={errors.indent_date} />
        </section>

        <section className="space-y-4 rounded-2xl border border-zinc-100 p-4 dark:border-white/5">
          <h4 className="text-sm font-semibold">Transport (optional for drafts)</h4>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Transport permit no." value={permitNumber} onChange={(e) => setPermitNumber(e.target.value)} error={errors.transport_permit_number} maxLength={60} />
            <Input label="Permit valid until" type="date" value={permitValidUntil} onChange={(e) => setPermitValidUntil(e.target.value)} error={errors.permit_valid_until} />
            <VehicleFields vehicles={branchVehicles} value={vehicle} onChange={setVehicle} errors={errors} />
            <Input label="Dispatch date" type="date" value={dispatchDate} onChange={(e) => setDispatchDate(e.target.value)} error={errors.dispatch_date} />
            <Input label="Expected delivery" type="date" value={expectedDate} min={dispatchDate || undefined} onChange={(e) => setExpectedDate(e.target.value)} error={errors.expected_delivery_date} />
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">Consignment lines</h4>
            <Button type="button" size="sm" variant="outline" icon={<Plus className="size-3.5" />} onClick={() => setLines((rows) => [...rows, blankLine()])}>
              Add line
            </Button>
          </div>
          {errors.items && <p className="text-xs text-red-600">{errors.items}</p>}
          <div className="space-y-3">
            {lines.map((line, index) => (
              <div
                key={line.key}
                className="grid grid-cols-2 gap-2 rounded-xl border border-zinc-100 p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_90px_90px_minmax(0,1fr)_auto] sm:items-start sm:border-0 sm:p-0 dark:border-white/5"
              >
                <Select
                  aria-label={`Brand ${index + 1}`}
                  wrapperClassName="col-span-2 sm:col-span-1"
                  value={line.brand_id}
                  onChange={(e) => updateLine(line.key, { brand_id: e.target.value })}
                  error={errors[`line.${line.key}.brand_id`]}
                >
                  <option value="">Brand</option>
                  {(meta?.brands ?? []).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
                <Select
                  aria-label={`Size ${index + 1}`}
                  value={line.pack_size_ml}
                  onChange={(e) => changeSize(line, e.target.value)}
                  error={errors[`line.${line.key}.pack_size_ml`]}
                >
                  <option value="">Size</option>
                  {sizes.map((s) => (
                    <option key={s.code} value={String(s.volume_ml)}>
                      {s.name} · {s.volume_ml} ml
                    </option>
                  ))}
                </Select>
                <Input
                  type="number"
                  min={1}
                  step={1}
                  placeholder="Cases"
                  aria-label={`Cases ${index + 1}`}
                  value={line.cases}
                  onChange={(e) => updateLine(line.key, { cases: e.target.value })}
                  error={errors[`line.${line.key}.cases`]}
                />
                <Input
                  type="number"
                  min={1}
                  step={1}
                  placeholder="Btl/case"
                  aria-label={`Bottles per case ${index + 1}`}
                  title="Bottles per case"
                  value={line.bottles_per_case}
                  onChange={(e) => updateLine(line.key, { bottles_per_case: e.target.value })}
                  error={errors[`line.${line.key}.bottles_per_case`]}
                />
                <Input
                  placeholder="Batch no."
                  aria-label={`Batch number ${index + 1}`}
                  value={line.batch_number}
                  maxLength={60}
                  onChange={(e) => updateLine(line.key, { batch_number: e.target.value })}
                  error={errors[`line.${line.key}.batch_number`]}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove line ${index + 1}`}
                  disabled={lines.length === 1}
                  onClick={() => setLines((rows) => rows.filter((row) => row.key !== line.key))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap justify-end gap-4 rounded-xl bg-zinc-50 px-4 py-3 text-sm dark:bg-white/5">
            <span>
              Total cases <strong className="ml-1 text-zinc-900 dark:text-white">{formatNumber(totals.cases)}</strong>
            </span>
            <span className="text-zinc-500">Bottles {formatNumber(totals.bottles)}</span>
          </div>
        </section>

        <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} error={errors.notes} rows={2} maxLength={1000} />
      </form>
    </Modal>
  )
}
