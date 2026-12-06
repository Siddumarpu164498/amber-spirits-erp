import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { humanize } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { ApiError, errorMessage } from '@/lib/api'
import { cn, formatNumber } from '@/lib/format'
import { batchesService } from '@/services/batches.service'
import type { BatchInput, BatchMeta, BatchShift, BottlingBatch } from '@/types/batches'
import { BATCH_SHIFTS } from '@/types/batches'

interface Props {
  open: boolean
  batch: BottlingBatch | null
  meta: BatchMeta | null
  defaultUnitId?: string
  onClose: () => void
  onSaved: (batch: BottlingBatch) => void
}

/** Form state keeps numbers as text so fields can be cleared while typing. */
interface FormState {
  batch_number: string
  unit_id: string
  brand_id: string
  size_code: string
  bottling_date: string
  line_name: string
  shift: BatchShift | ''
  blend_reference: string
  strength_percent: string
  planned_cases: string
  bottles_per_case: string
  cases_produced: string
  loose_bottles: string
  rejected_bottles: string
  notes: string
}

const toInt = (value: string) => (value.trim() === '' ? 0 : Math.trunc(Number(value)))
const isWhole = (value: string) => value.trim() === '' || /^\d+$/.test(value.trim())

/** Same formula as the API: rejected / (good + loose + rejected) × 100. */
export function previewWastage(cases: number, perCase: number, loose: number, rejected: number) {
  const good = cases * perCase + loose
  const total = good + rejected
  return { good, total, wastage: total > 0 ? Math.round((rejected / total) * 10000) / 100 : 0 }
}

export function BatchFormModal({ open, batch, meta, defaultUnitId, onClose, onSaved }: Props) {
  const [form, setForm] = useState<FormState>(() => blank(meta, defaultUnitId))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm(batch ? fromBatch(batch) : blank(meta, defaultUnitId))
    setErrors({})
    setFormError(null)
  }, [open, batch, meta, defaultUnitId])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((current) => ({ ...current, [key]: value }))

  const changeSize = (code: string) => {
    const previous = meta?.sizes.find((size) => size.code === form.size_code)
    const next = meta?.sizes.find((size) => size.code === code)
    setForm((current) => ({
      ...current,
      size_code: code,
      // Follow the pack size's usual case pack unless the user typed a custom value.
      bottles_per_case:
        next && (!current.bottles_per_case || String(previous?.default_bottles_per_case ?? '') === current.bottles_per_case)
          ? String(next.default_bottles_per_case)
          : current.bottles_per_case,
    }))
  }

  const size = meta?.sizes.find((item) => item.code === form.size_code)
  const preview = useMemo(() => {
    const result = previewWastage(toInt(form.cases_produced), toInt(form.bottles_per_case), toInt(form.loose_bottles), toInt(form.rejected_bottles))
    const litres = size ? (result.good * size.volume_ml) / 1000 : 0
    const planned = toInt(form.planned_cases)
    return { ...result, litres, achievement: planned > 0 ? Math.round((toInt(form.cases_produced) / planned) * 1000) / 10 : null }
  }, [form.cases_produced, form.bottles_per_case, form.loose_bottles, form.rejected_bottles, form.planned_cases, size])

  const today = meta?.today ?? new Date().toISOString().slice(0, 10)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!form.unit_id) next.unit_id = 'Select a production unit'
    if (!form.brand_id) next.brand_id = 'Select a brand'
    if (!form.size_code) next.size_code = 'Select a pack size'
    if (!form.bottling_date) next.bottling_date = 'Enter the bottling date'
    else if (form.bottling_date > today) next.bottling_date = 'Bottling date cannot be in the future'
    if (form.batch_number.trim() && !/^[A-Za-z0-9][A-Za-z0-9/_.-]{2,39}$/.test(form.batch_number.trim())) {
      next.batch_number = '3–40 letters, digits, - / _ or .'
    }
    if (!/^\d+$/.test(form.bottles_per_case.trim()) || toInt(form.bottles_per_case) < 1) next.bottles_per_case = 'Enter bottles per case'
    for (const key of ['planned_cases', 'cases_produced', 'loose_bottles', 'rejected_bottles'] as const) {
      if (!isWhole(form[key])) next[key] = 'Whole number, 0 or more'
    }
    if (form.strength_percent.trim()) {
      const strength = Number(form.strength_percent)
      if (!Number.isFinite(strength) || strength < 0 || strength > 100) next.strength_percent = 'Strength must be 0–100%'
    }
    setErrors(next)
    if (Object.keys(next).length) return

    const body: BatchInput = {
      batch_number: form.batch_number.trim() || null,
      unit_id: form.unit_id,
      brand_id: form.brand_id,
      size_code: form.size_code,
      bottling_date: form.bottling_date,
      line_name: form.line_name.trim() || null,
      shift: form.shift || null,
      blend_reference: form.blend_reference.trim() || null,
      strength_percent: form.strength_percent.trim() ? Number(form.strength_percent) : null,
      planned_cases: form.planned_cases.trim() ? toInt(form.planned_cases) : null,
      bottles_per_case: toInt(form.bottles_per_case),
      cases_produced: toInt(form.cases_produced),
      loose_bottles: toInt(form.loose_bottles),
      rejected_bottles: toInt(form.rejected_bottles),
      notes: form.notes.trim() || null,
    }

    setSaving(true)
    setFormError(null)
    try {
      const saved = batch ? await batchesService.update(batch.id, body) : await batchesService.create(body)
      onSaved(saved)
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      else setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const wastageTone = preview.wastage >= 5 ? 'text-red-600 dark:text-red-400' : preview.wastage >= 2 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={batch ? `Edit batch ${batch.batch_number}` : 'New bottling batch'}
      description={batch ? 'Changes are recorded in the activity log.' : 'Leave the batch number blank to auto-number it by unit and month.'}
      size="lg"
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="batch-form" loading={saving}>{batch ? 'Save changes' : 'Create batch'}</Button>
        </>
      }
    >
      <form id="batch-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
        {formError && (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2 dark:bg-red-500/10 dark:text-red-300">{formError}</p>
        )}
        <Input
          label="Batch number"
          value={form.batch_number}
          error={errors.batch_number}
          placeholder="Auto (e.g. BT-ONG-2612-0001)"
          hint={batch ? undefined : 'Optional — enter to use your own number'}
          onChange={(e) => set('batch_number', e.target.value.toUpperCase())}
          maxLength={40}
        />
        <Input
          label="Bottling date"
          required
          type="date"
          max={today}
          value={form.bottling_date}
          error={errors.bottling_date}
          onChange={(e) => set('bottling_date', e.target.value)}
        />
        <Select label="Production unit" required value={form.unit_id} error={errors.unit_id} onChange={(e) => set('unit_id', e.target.value)}>
          <option value="">Select unit</option>
          {meta?.units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
        </Select>
        <Select label="Brand" required value={form.brand_id} error={errors.brand_id} onChange={(e) => set('brand_id', e.target.value)}>
          <option value="">Select brand</option>
          {meta?.brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
        </Select>
        <Select label="Pack size" required value={form.size_code} error={errors.size_code} onChange={(e) => changeSize(e.target.value)}>
          <option value="">Select size</option>
          {meta?.sizes.map((item) => <option key={item.code} value={item.code}>{item.name} · {item.volume_ml} ml</option>)}
        </Select>
        <Input
          label="Bottles per case"
          required
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          value={form.bottles_per_case}
          error={errors.bottles_per_case}
          onChange={(e) => set('bottles_per_case', e.target.value)}
        />
        <Input label="Line" value={form.line_name} placeholder="Line 1" maxLength={60} onChange={(e) => set('line_name', e.target.value)} />
        <Select label="Shift" value={form.shift} error={errors.shift} onChange={(e) => set('shift', e.target.value as BatchShift | '')}>
          <option value="">Not specified</option>
          {BATCH_SHIFTS.map((shift) => <option key={shift} value={shift}>{humanize(shift)}</option>)}
        </Select>
        <Input
          label="Blend / vat / tank ref."
          value={form.blend_reference}
          maxLength={100}
          placeholder="e.g. VAT-07 / BL-2612-03"
          onChange={(e) => set('blend_reference', e.target.value)}
        />
        <Input
          label="Strength (% v/v)"
          type="number"
          inputMode="decimal"
          min={0}
          max={100}
          step="0.01"
          value={form.strength_percent}
          error={errors.strength_percent}
          onChange={(e) => set('strength_percent', e.target.value)}
        />
        <Input
          label="Planned cases"
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={form.planned_cases}
          error={errors.planned_cases}
          onChange={(e) => set('planned_cases', e.target.value)}
        />
        <Input
          label="Cases produced"
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={form.cases_produced}
          error={errors.cases_produced}
          onChange={(e) => set('cases_produced', e.target.value)}
        />
        <Input
          label="Loose bottles"
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={form.loose_bottles}
          error={errors.loose_bottles}
          onChange={(e) => set('loose_bottles', e.target.value)}
        />
        <Input
          label="Rejected bottles"
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={form.rejected_bottles}
          error={errors.rejected_bottles}
          onChange={(e) => set('rejected_bottles', e.target.value)}
        />

        <div className="grid grid-cols-2 gap-3 rounded-xl bg-zinc-50 p-3 text-sm sm:col-span-2 sm:grid-cols-4 dark:bg-white/5" aria-live="polite">
          <PreviewItem label="Good bottles" value={formatNumber(preview.good)} />
          <PreviewItem label="Total bottled" value={formatNumber(preview.total)} />
          <PreviewItem label="Wastage" value={`${preview.wastage.toFixed(2)}%`} className={wastageTone} />
          <PreviewItem
            label={preview.achievement !== null ? 'Of plan' : 'Bulk litres'}
            value={preview.achievement !== null ? `${preview.achievement}%` : formatNumber(Math.round(preview.litres * 100) / 100)}
          />
        </div>

        <Textarea label="Notes" value={form.notes} rows={2} maxLength={2000} onChange={(e) => set('notes', e.target.value)} wrapperClassName="sm:col-span-2" />
      </form>
    </Modal>
  )
}

function PreviewItem({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-xs text-zinc-500 dark:text-zinc-400">{label}</p>
      <p className={cn('truncate font-semibold text-zinc-900 dark:text-white', className)}>{value}</p>
    </div>
  )
}

function blank(meta: BatchMeta | null, defaultUnitId?: string): FormState {
  const size = meta?.sizes[0]
  return {
    batch_number: '',
    unit_id: defaultUnitId || meta?.units[0]?.id || '',
    brand_id: '',
    size_code: size?.code ?? '',
    bottling_date: meta?.today ?? new Date().toISOString().slice(0, 10),
    line_name: '',
    shift: '',
    blend_reference: '',
    strength_percent: '',
    planned_cases: '',
    bottles_per_case: size ? String(size.default_bottles_per_case) : '',
    cases_produced: '',
    loose_bottles: '',
    rejected_bottles: '',
    notes: '',
  }
}

function fromBatch(batch: BottlingBatch): FormState {
  const text = (value: number | null) => (value === null || value === undefined ? '' : String(value))
  return {
    batch_number: batch.batch_number,
    unit_id: batch.unit_id,
    brand_id: batch.brand_id,
    size_code: batch.size_code,
    bottling_date: batch.bottling_date,
    line_name: batch.line_name ?? '',
    shift: batch.shift ?? '',
    blend_reference: batch.blend_reference ?? '',
    strength_percent: text(batch.strength_percent),
    planned_cases: text(batch.planned_cases),
    bottles_per_case: String(batch.bottles_per_case),
    cases_produced: String(batch.cases_produced),
    loose_bottles: String(batch.loose_bottles),
    rejected_bottles: String(batch.rejected_bottles),
    notes: batch.notes ?? '',
  }
}
