import { Factory, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { FilterBar } from '@/components/data/Filters'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Feedback'
import { Input, Select } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import type { ExportColumn } from '@/lib/export'
import { formatNumber } from '@/lib/format'
import { stocksService } from '@/services/stocks.service'
import type { ContainerType, PackagingLine, SizeCode, StocksMeta } from '@/types/stocks'
import { MATERIAL_OPTIONS, SIZE_LABEL, num, today } from './stocksShared'

const pct = (row: PackagingLine) => (row.utilised > 0 ? (row.wastage / row.utilised) * 100 : 0)
const cases = (row: PackagingLine) => (row.bottles_per_case > 0 ? Math.floor(row.closing_balance / row.bottles_per_case) : row.closing_balance)

const exportColumns: ExportColumn<PackagingLine>[] = [
  { key: 'branch_code', header: 'Unit' },
  { key: 'brand_name', header: 'Brand' },
  { key: 'container_type', header: 'PET/Glass' },
  { key: 'size_ml', header: 'Size (ml)' },
  { key: 'material_type', header: 'Material' },
  { key: 'opening_balance', header: 'O.B', align: 'right' },
  { key: 'receipts', header: 'Receipts', align: 'right' },
  { key: 'utilised', header: 'Utilised', align: 'right' },
  { key: 'wastage', header: 'Wastage', align: 'right' },
  { key: 'wastage_pct', header: 'Wastage %', value: (r) => Number(pct(r).toFixed(2)), align: 'right' },
  { key: 'closing_balance', header: 'C.B', align: 'right' },
  { key: 'cases', header: 'In cases', value: cases, align: 'right' },
]

export function PackagingTab({ meta, lowOnly, onLowOnly, onChanged }: { meta: StocksMeta; lowOnly: boolean; onLowOnly: (value: boolean) => void; onChanged: () => void }) {
  const { can } = useAuth()
  const toast = useToast()
  const [unitId, setUnitId] = useState('')
  const [container, setContainer] = useState<ContainerType | ''>('')
  const [brandId, setBrandId] = useState('')
  const list = useAsync(
    () => stocksService.packaging({ unit_id: unitId || undefined, brand_id: brandId || undefined, container_type: container || undefined }),
    [unitId, brandId, container],
  )
  const [editing, setEditing] = useState<PackagingLine | null>(null)
  const [adding, setAdding] = useState(false)
  const [producing, setProducing] = useState(false)
  const rows = useMemo(() => (lowOnly ? (list.data ?? []).filter((r) => r.is_low) : list.data), [list.data, lowOnly])
  const canCreate = can('stocks.create')
  const canUpdate = can('stocks.update')
  const canDelete = can('stocks.delete')

  const refresh = async () => {
    await list.reload()
    onChanged()
  }

  const remove = async (row: PackagingLine) => {
    if (!window.confirm(`Delete ${row.brand_name} ${row.size_ml}ml ${row.material_type} (${row.branch_code})?`)) return
    try {
      await stocksService.removePackaging(row.id)
      toast.success('Stock line deleted')
      await refresh()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  const columns: Column<PackagingLine>[] = useMemo(
    () => [
      {
        key: 'item',
        header: 'Material',
        render: (r) => (
          <div>
            <p className="font-medium text-zinc-900 dark:text-white">{r.material_type}</p>
            <p className="text-xs text-zinc-500">
              {r.brand_name} · {r.size_ml} ml · {r.branch_code}
            </p>
          </div>
        ),
      },
      { key: 'type', header: 'Type', render: (r) => <Badge tone={r.container_type === 'GLASS' ? 'info' : 'wine'}>{r.container_type}</Badge> },
      { key: 'ob', header: 'O.B', align: 'right', render: (r) => formatNumber(r.opening_balance), hideOnMobile: true },
      { key: 'rec', header: 'Receipts', align: 'right', render: (r) => formatNumber(r.receipts) },
      { key: 'ut', header: 'Utilised', align: 'right', render: (r) => formatNumber(r.utilised) },
      { key: 'wa', header: 'Wastage', align: 'right', render: (r) => `${formatNumber(r.wastage)} (${pct(r).toFixed(1)}%)`, hideOnMobile: true },
      {
        key: 'cb',
        header: 'Closing',
        align: 'right',
        render: (r) => (
          <span className={r.closing_balance < 0 ? 'font-semibold text-red-600' : 'font-semibold text-zinc-900 dark:text-white'}>
            {formatNumber(r.closing_balance)}
            {r.is_low && <Badge tone="danger" className="ml-2">Low</Badge>}
          </span>
        ),
      },
      { key: 'cases', header: 'Cases', align: 'right', render: (r) => formatNumber(cases(r)) },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (r) => (
          <div className="flex justify-end gap-1">
            {canUpdate && (
              <Button size="sm" variant="ghost" aria-label="Update entry" onClick={() => setEditing(r)}>
                <Pencil className="size-4" />
              </Button>
            )}
            {canDelete && (
              <Button size="sm" variant="ghost" aria-label="Delete line" onClick={() => remove(r)}>
                <Trash2 className="size-4 text-red-500" />
              </Button>
            )}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canUpdate, canDelete],
  )

  return (
    <div>
      <FilterBar
        actions={
          <>
            {canCreate && (
              <Button variant="outline" icon={<Factory className="size-4" />} onClick={() => setProducing(true)}>
                Record production
              </Button>
            )}
            {canCreate && (
              <Button icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
                Add stock line
              </Button>
            )}
            <ExportMenu
              meta={{ title: 'Packaging stock sheet', subtitle: 'Amber Spirits Pvt Ltd', filename: `packaging-stock-${container || 'all'}` }}
              columns={exportColumns}
              load={async () => rows ?? []}
              disabled={!rows?.length}
            />
          </>
        }
      >
        <Select aria-label="Unit" value={unitId} onChange={(e) => setUnitId(e.target.value)} wrapperClassName="w-full sm:w-48">
          <option value="">All units</option>
          {meta.units.map((u) => (
            <option key={u.id} value={u.id}>{u.branch_code} — {u.unit_name}</option>
          ))}
        </Select>
        <Select aria-label="Container" value={container} onChange={(e) => setContainer(e.target.value as ContainerType | '')} wrapperClassName="w-full sm:w-36">
          <option value="">PET + Glass</option>
          <option value="PET">PET</option>
          <option value="GLASS">Glass</option>
        </Select>
        <label className="flex min-h-10 items-center gap-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
          <input type="checkbox" checked={lowOnly} onChange={(e) => onLowOnly(e.target.checked)} className="size-4 accent-wine-500" />
          Low stock only
        </label>
        <Select aria-label="Brand" value={brandId} onChange={(e) => setBrandId(e.target.value)} wrapperClassName="w-full sm:w-48">
          <option value="">All brands</option>
          {meta.brands.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </Select>
      </FilterBar>

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={list.loading && !list.data}
        error={list.error}
        onRetry={list.reload}
        empty={{ title: lowOnly ? 'Nothing is low on stock' : 'No packaging stock lines', description: lowOnly ? 'Every packaging line is above its reorder level.' : 'Add a line or change the filters.' }}
        rowClassName={(r) => (r.closing_balance < 0 ? 'bg-red-50/60 dark:bg-red-950/20' : undefined)}
      />

      <EntryModal row={editing} onClose={() => setEditing(null)} onSaved={refresh} />
      <AddLineModal open={adding} meta={meta} onClose={() => setAdding(false)} onSaved={refresh} />
      <ProductionModal open={producing} meta={meta} onClose={() => setProducing(false)} onSaved={refresh} />
    </div>
  )
}

function EntryModal({ row, onClose, onSaved }: { row: PackagingLine | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast()
  const [form, setForm] = useState({ opening_balance: '0', receipts: '0', utilised: '0', wastage: '0' })
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!row) return
    setForm({
      opening_balance: String(row.opening_balance),
      receipts: String(row.receipts),
      utilised: String(row.utilised),
      wastage: String(row.wastage),
    })
  }, [row])
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const closing = num(form.opening_balance) + num(form.receipts) - num(form.utilised) - num(form.wastage)

  const save = async () => {
    if (!row) return
    setSaving(true)
    try {
      await stocksService.updatePackaging(row.id, {
        opening_balance: num(form.opening_balance),
        receipts: num(form.receipts),
        utilised: num(form.utilised),
        wastage: num(form.wastage),
      })
      toast.success('Stock ledger updated')
      onClose()
      await onSaved()
    } catch (err) {
      toast.error('Could not save', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={!!row}
      onClose={onClose}
      locked={saving}
      title="Update stock entry"
      description={row ? `${row.brand_name} · ${row.size_ml} ml · ${row.material_type} · ${row.branch_code}` : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={closing < 0}>Save</Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Input label="Opening balance" type="number" min={0} value={form.opening_balance} onChange={set('opening_balance')} />
        <Input label="Receipts" type="number" min={0} value={form.receipts} onChange={set('receipts')} />
        <Input label="Utilised" type="number" min={0} value={form.utilised} onChange={set('utilised')} />
        <Input label="Wastage" type="number" min={0} value={form.wastage} onChange={set('wastage')} />
      </div>
      <p className={`mt-4 text-sm font-medium ${closing < 0 ? 'text-red-600' : 'text-zinc-700 dark:text-zinc-300'}`}>
        Closing balance: {formatNumber(closing)}
        {closing < 0 ? ' — utilised and wastage exceed the stock available' : ''}
      </p>
    </Modal>
  )
}

function AddLineModal({ open, meta, onClose, onSaved }: { open: boolean; meta: StocksMeta; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast()
  const blank = { unit_id: '', brand_id: '', container_type: 'PET' as ContainerType, size_code: 'N' as SizeCode, material_type: 'Bottles', opening_balance: '0', receipts: '0' }
  const [form, setForm] = useState(blank)
  const [saving, setSaving] = useState(false)
  const set = (key: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }))

  const save = async () => {
    if (!form.unit_id || !form.brand_id) {
      toast.error('Choose a unit and a brand')
      return
    }
    setSaving(true)
    try {
      await stocksService.savePackaging({
        unit_id: form.unit_id,
        brand_id: form.brand_id,
        container_type: form.container_type,
        size_code: form.size_code,
        material_type: form.material_type,
        opening_balance: num(form.opening_balance),
        receipts: num(form.receipts),
        utilised: 0,
        wastage: 0,
      })
      toast.success('Stock line saved', 'An existing line for the same material is overwritten.')
      setForm(blank)
      onClose()
      await onSaved()
    } catch (err) {
      toast.error('Could not save', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title="Add packaging stock line"
      description="Saving a material that already exists for this unit, brand and size replaces its balances."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} loading={saving}>Save line</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Select label="Unit" value={form.unit_id} onChange={set('unit_id')} required>
          <option value="">Select unit…</option>
          {meta.units.map((u) => <option key={u.id} value={u.id}>{u.branch_code} — {u.unit_name}</option>)}
        </Select>
        <Select label="Brand" value={form.brand_id} onChange={set('brand_id')} required>
          <option value="">Select brand…</option>
          {meta.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
        <Select label="PET / Glass" value={form.container_type} onChange={set('container_type')}>
          <option value="PET">PET</option>
          <option value="GLASS">Glass</option>
        </Select>
        <Select label="Size" value={form.size_code} onChange={set('size_code')}>
          {meta.sizes.map((s) => <option key={s.code} value={s.code}>{SIZE_LABEL[s.code]}</option>)}
        </Select>
        <Select label="Material" value={form.material_type} onChange={set('material_type')} wrapperClassName="sm:col-span-2">
          {MATERIAL_OPTIONS.map((m) => <option key={m} value={m}>{m}</option>)}
        </Select>
        <Input label="Opening balance" type="number" min={0} value={form.opening_balance} onChange={set('opening_balance')} />
        <Input label="Receipts" type="number" min={0} value={form.receipts} onChange={set('receipts')} />
      </div>
    </Modal>
  )
}

function ProductionModal({ open, meta, onClose, onSaved }: { open: boolean; meta: StocksMeta; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast()
  const [form, setForm] = useState({ unit_id: '', brand_id: '', container_type: 'PET' as ContainerType, size_code: 'N' as SizeCode, cases_produced: '100', prod_date: today() })
  const [saving, setSaving] = useState(false)
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const perCase = meta.sizes.find((s) => s.code === form.size_code)?.per_case ?? 0

  const save = async () => {
    if (!form.unit_id || !form.brand_id) {
      toast.error('Choose a unit and a brand')
      return
    }
    setSaving(true)
    try {
      const result = await stocksService.recordProduction({ ...form, cases_produced: num(form.cases_produced) })
      toast.success('Production recorded', `${formatNumber(result.cases)} cases · ${result.packaging_lines_updated} packaging lines deducted`)
      onClose()
      await onSaved()
    } catch (err) {
      toast.error('Could not record production', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title="Record production"
      description="Bottles, caps, labels and cartons for this unit, brand and size are deducted automatically."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} loading={saving}>Record</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Select label="Unit" value={form.unit_id} onChange={set('unit_id')} required>
          <option value="">Select unit…</option>
          {meta.units.map((u) => <option key={u.id} value={u.id}>{u.branch_code} — {u.unit_name}</option>)}
        </Select>
        <Select label="Brand" value={form.brand_id} onChange={set('brand_id')} required>
          <option value="">Select brand…</option>
          {meta.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
        <Select label="PET / Glass" value={form.container_type} onChange={set('container_type')}>
          <option value="PET">PET</option>
          <option value="GLASS">Glass</option>
        </Select>
        <Select label="Size" value={form.size_code} onChange={set('size_code')}>
          {meta.sizes.map((s) => <option key={s.code} value={s.code}>{SIZE_LABEL[s.code]}</option>)}
        </Select>
        <Input label="Cases produced" type="number" min={1} value={form.cases_produced} onChange={set('cases_produced')} hint={`${formatNumber(num(form.cases_produced) * perCase)} bottles`} />
        <Input label="Date" type="date" value={form.prod_date} max={today()} onChange={set('prod_date')} />
      </div>
    </Modal>
  )
}
