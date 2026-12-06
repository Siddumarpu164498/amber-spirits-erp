import { Copy, MoreVertical, Pencil, Plus, Target, Trash2 } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { FilterBar } from '@/components/data/Filters'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError, errorMessage } from '@/lib/api'
import { salesTargetsService } from '@/services/sales-targets.service'
import type { DepotSalesTarget, DepotSalesTargetInput, SalesTargetsMeta } from '@/types/sales-targets'
import { ImportButton } from '@/components/data/ImportButton'
import {
  DepotSelect,
  formatCases,
  FormError,
  inputToPeriod,
  periodLabel,
  periodToInput,
  previousPeriod,
  type Period,
} from './salesTargetsShared'

const PAGE_SIZE = 50

export function TargetsTab({ period, meta }: { period: Period; meta: SalesTargetsMeta | null }) {
  const toast = useToast()
  const confirm = useConfirm()
  const [depotId, setDepotId] = useState('')
  const [userId, setUserId] = useState('')
  const [brandId, setBrandId] = useState('')
  const [page, setPage] = useState(1)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<DepotSalesTarget | null>(null)
  const [copying, setCopying] = useState(false)

  useEffect(() => setPage(1), [period.year, period.month, depotId, userId, brandId])

  const query = useAsync(
    () =>
      salesTargetsService.targets({
        year: period.year,
        month: period.month,
        depot_id: depotId || undefined,
        user_id: userId || undefined,
        brand_id: brandId || undefined,
        page,
        pageSize: PAGE_SIZE,
      }),
    [period.year, period.month, depotId, userId, brandId, page],
  )

  const copyPrevious = async () => {
    const from = previousPeriod(period)
    const ok = await confirm({
      title: `Copy targets from ${periodLabel(from)}?`,
      message: `Every target from ${periodLabel(from)} is copied into ${periodLabel(period)}. Targets that already exist in ${periodLabel(period)} are kept unchanged.`,
      confirmLabel: 'Copy targets',
    })
    if (!ok) return
    setCopying(true)
    try {
      const result = await salesTargetsService.copyTargets({ from_year: from.year, from_month: from.month, to_year: period.year, to_month: period.month })
      toast.success(`${result.copied} target${result.copied === 1 ? '' : 's'} copied`, result.skipped ? `${result.skipped} skipped (already set or inactive)` : undefined)
      await query.reload()
    } catch (err) {
      toast.error('Could not copy targets', errorMessage(err))
    } finally {
      setCopying(false)
    }
  }

  const remove = async (row: DepotSalesTarget) => {
    const ok = await confirm({
      title: 'Delete target?',
      message: `${row.depot_name} · ${row.user_name ?? 'Depot target'} · ${row.brand_name ?? 'All brands'} — ${formatCases(row.target_cases)} cases`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await salesTargetsService.removeTarget(row.id)
      toast.success('Target deleted')
      await query.reload()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  const openForm = (row: DepotSalesTarget | null) => {
    setEditing(row)
    setFormOpen(true)
  }

  const columns: Column<DepotSalesTarget>[] = [
    {
      key: 'depot',
      header: 'Depot',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.depot_name}</p>
          <p className="text-xs text-zinc-500">{row.region_name}</p>
          <p className="text-xs text-zinc-500 md:hidden">{row.user_name ?? 'Depot target'} · {row.brand_name ?? 'All brands'}</p>
        </div>
      ),
    },
    { key: 'user', header: 'Sales person', hideOnMobile: true, render: (row) => row.user_name ?? <span className="text-zinc-400">Depot target</span> },
    { key: 'brand', header: 'Brand', hideOnMobile: true, render: (row) => row.brand_name ?? <span className="text-zinc-400">All brands</span> },
    { key: 'target', header: 'Target (cases)', align: 'right', render: (row) => <span className="font-semibold tabular-nums">{formatCases(row.target_cases)}</span> },
    { key: 'notes', header: 'Notes', hideOnMobile: true, render: (row) => <span className="line-clamp-1 text-xs text-zinc-500">{row.notes || '—'}</span> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => (
        <Dropdown
          className="w-44"
          trigger={({ toggle }) => (
            <button type="button" onClick={toggle} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5" aria-label="Target actions">
              <MoreVertical className="size-4" />
            </button>
          )}
        >
          {(close) => (
            <div className="py-1.5">
              <MenuItem icon={<Pencil />} onClick={() => { close(); openForm(row) }}>Edit</MenuItem>
              <MenuItem icon={<Trash2 />} danger onClick={() => { close(); void remove(row) }}>Delete</MenuItem>
            </div>
          )}
        </Dropdown>
      ),
    },
  ]

  return (
    <>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {query.data?.summary
            ? `${query.data.summary.count} target${query.data.summary.count === 1 ? '' : 's'} · ${formatCases(query.data.summary.target_cases)} cases in ${periodLabel(period)}`
            : `Targets for ${periodLabel(period)}`}
        </p>
        <div className="flex flex-wrap gap-2">
          <ImportButton type="sales_targets" title="sales targets" />
          <Button variant="outline" icon={<Copy className="size-4" />} loading={copying} onClick={() => void copyPrevious()}>
            Copy from previous month
          </Button>
          <Button icon={<Plus className="size-4" />} onClick={() => openForm(null)}>Add target</Button>
        </div>
      </div>

      <Card className="overflow-hidden">
        <FilterBar>
          <DepotSelect regions={meta?.regions ?? []} value={depotId} onChange={setDepotId} allowAll wrapperClassName="sm:w-48" />
          <Select value={userId} onChange={(e) => setUserId(e.target.value)} wrapperClassName="sm:w-48" aria-label="Sales person">
            <option value="">Everyone</option>
            <option value="none">Depot-level targets</option>
            {meta?.people.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}
          </Select>
          <Select value={brandId} onChange={(e) => setBrandId(e.target.value)} wrapperClassName="sm:w-48" aria-label="Brand">
            <option value="">All brands</option>
            {meta?.brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
          </Select>
        </FilterBar>
        <DataTable
          columns={columns}
          rows={query.data?.data}
          rowKey={(row) => row.id}
          loading={query.loading}
          error={query.error}
          onRetry={query.reload}
          pagination={
            query.data
              ? { page: query.data.pagination.page, pageSize: query.data.pagination.pageSize, total: query.data.pagination.total, onChange: setPage }
              : undefined
          }
          empty={{
            icon: <Target />,
            title: `No targets for ${periodLabel(period)}`,
            description: 'Set monthly case targets per depot, optionally per sales person or brand.',
            action: <Button icon={<Plus className="size-4" />} onClick={() => openForm(null)}>Add target</Button>,
          }}
        />
      </Card>

      <TargetFormModal
        open={formOpen}
        target={editing}
        period={period}
        meta={meta}
        defaultDepotId={depotId}
        onClose={() => setFormOpen(false)}
        onSaved={async () => {
          setFormOpen(false)
          toast.success(editing ? 'Target updated' : 'Target added')
          await query.reload()
        }}
      />
    </>
  )
}

interface FormState {
  month: string
  depot_id: string
  user_id: string
  brand_id: string
  target_cases: string
  notes: string
}

function TargetFormModal({
  open,
  target,
  period,
  meta,
  defaultDepotId,
  onClose,
  onSaved,
}: {
  open: boolean
  target: DepotSalesTarget | null
  period: Period
  meta: SalesTargetsMeta | null
  defaultDepotId: string
  onClose: () => void
  onSaved: () => void | Promise<void>
}) {
  const [form, setForm] = useState<FormState>(() => blank(period, defaultDepotId))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm(
      target
        ? {
            month: periodToInput({ year: target.period_year, month: target.period_month }),
            depot_id: target.depot_id,
            user_id: target.user_id ?? '',
            brand_id: target.brand_id ?? '',
            target_cases: String(target.target_cases),
            notes: target.notes ?? '',
          }
        : blank(period, defaultDepotId),
    )
    setErrors({})
    setFormError(null)
  }, [open, target, period, defaultDepotId])

  const set = (key: keyof FormState, value: string) => setForm((current) => ({ ...current, [key]: value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const p = inputToPeriod(form.month)
    const cases = Number(form.target_cases)
    const next: Record<string, string> = {}
    if (!p) next.period_month = 'Select a month'
    if (!form.depot_id) next.depot_id = 'Select a depot'
    if (!(cases > 0)) next.target_cases = 'Target must be greater than zero'
    setErrors(next)
    if (Object.keys(next).length || !p) return

    const body: DepotSalesTargetInput = {
      period_year: p.year,
      period_month: p.month,
      depot_id: form.depot_id,
      user_id: form.user_id || null,
      brand_id: form.brand_id || null,
      target_cases: cases,
      notes: form.notes.trim() || null,
    }
    setSaving(true)
    setFormError(null)
    try {
      if (target) await salesTargetsService.updateTarget(target.id, body)
      else await salesTargetsService.createTarget(body)
      await onSaved()
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      else setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={target ? 'Edit target' : 'Add target'}
      description="Cases to be lifted from the depot in the month. Leave sales person empty for a depot target and brand empty for all brands."
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="sales-target-form" loading={saving}>{target ? 'Save changes' : 'Add target'}</Button>
        </>
      }
    >
      <form id="sales-target-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={submit}>
        <FormError>{formError}</FormError>
        <Input label="Month" required type="month" value={form.month} error={errors.period_month || errors.period_year} onChange={(e) => set('month', e.target.value)} />
        <Input
          label="Target (cases)"
          required
          type="number"
          min={0.01}
          step="0.01"
          value={form.target_cases}
          error={errors.target_cases}
          onChange={(e) => set('target_cases', e.target.value)}
        />
        <DepotSelect label="Depot" required regions={meta?.regions ?? []} value={form.depot_id} error={errors.depot_id} onChange={(value) => set('depot_id', value)} wrapperClassName="sm:col-span-2" />
        <Select label="Sales person" value={form.user_id} error={errors.user_id} onChange={(e) => set('user_id', e.target.value)}>
          <option value="">Depot target (no one)</option>
          {meta?.people.map((person) => (
            <option key={person.id} value={person.id}>{person.full_name}{person.role_code !== 'cashier' ? ` (${person.role_name})` : ''}</option>
          ))}
        </Select>
        <Select label="Brand" value={form.brand_id} error={errors.brand_id} onChange={(e) => set('brand_id', e.target.value)}>
          <option value="">All brands</option>
          {meta?.brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
        </Select>
        <Textarea label="Notes" value={form.notes} onChange={(e) => set('notes', e.target.value)} rows={2} wrapperClassName="sm:col-span-2" />
      </form>
    </Modal>
  )
}

function blank(period: Period, depotId: string): FormState {
  return { month: periodToInput(period), depot_id: depotId, user_id: '', brand_id: '', target_cases: '', notes: '' }
}
