import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Feedback'
import { Input, Select } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { stocksService } from '@/services/stocks.service'
import type { ComponentType, RawComponent, StocksMeta } from '@/types/stocks'
import { num } from './stocksShared'

type EntryField = 'add_receipts' | 'add_utilised' | 'add_wastage'
const ENTRY_LABEL: Record<EntryField, string> = { add_receipts: 'Receipt', add_utilised: 'Utilised', add_wastage: 'Wastage' }

export function RawTab({ meta, lowOnly, onLowOnly, onChanged }: { meta: StocksMeta; lowOnly: boolean; onLowOnly: (value: boolean) => void; onChanged: () => void }) {
  const { can } = useAuth()
  const toast = useToast()
  const list = useAsync(() => stocksService.raw(), [])
  const [editing, setEditing] = useState<RawComponent | 'new' | null>(null)
  const [entry, setEntry] = useState<{ row: RawComponent; field: EntryField } | null>(null)
  const rows = useMemo(() => (lowOnly ? (list.data ?? []).filter((r) => r.is_low) : list.data), [list.data, lowOnly])
  const canCreate = can('stocks.create')
  const canUpdate = can('stocks.update')
  const canDelete = can('stocks.delete')

  const refresh = async () => {
    await list.reload()
    onChanged()
  }

  const remove = async (row: RawComponent) => {
    if (!window.confirm(`Delete ${row.name}?`)) return
    try {
      await stocksService.removeRaw(row.id)
      toast.success('Component deleted')
      await refresh()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  const columns: Column<RawComponent>[] = useMemo(
    () => [
      {
        key: 'name',
        header: 'Component',
        render: (r) => (
          <div>
            <p className="font-medium text-zinc-900 dark:text-white">{r.name}</p>
            <p className="text-xs text-zinc-500">{r.component_code}{r.branch_code ? ` · ${r.branch_code}` : ''}</p>
          </div>
        ),
      },
      { key: 'type', header: 'Type', render: (r) => <Badge tone="neutral">{r.component_type}</Badge> },
      { key: 'ob', header: 'O.B', align: 'right', hideOnMobile: true, render: (r) => formatNumber(r.opening_balance) },
      { key: 'rec', header: 'Receipts', align: 'right', render: (r) => formatNumber(r.receipts) },
      { key: 'ut', header: 'Utilised', align: 'right', render: (r) => formatNumber(r.utilised) },
      { key: 'wa', header: 'Wastage', align: 'right', hideOnMobile: true, render: (r) => formatNumber(r.wastage) },
      {
        key: 'cb',
        header: 'Closing',
        align: 'right',
        render: (r) => (
          <div className="text-right">
            <span className="font-semibold text-zinc-900 dark:text-white">{formatNumber(r.closing_balance)}</span>{' '}
            <span className="text-xs text-zinc-500">{r.unit_measure}</span>
            {r.closing_balance <= r.reorder_level && <div><Badge tone="danger">Low · reorder at {formatNumber(r.reorder_level)}</Badge></div>}
          </div>
        ),
      },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (r) => (
          <div className="flex flex-wrap justify-end gap-1">
            {canUpdate && (
              <>
                <Button size="sm" variant="outline" onClick={() => setEntry({ row: r, field: 'add_receipts' })}>+ Receipt</Button>
                <Button size="sm" variant="outline" onClick={() => setEntry({ row: r, field: 'add_utilised' })}>+ Used</Button>
                <Button size="sm" variant="ghost" aria-label="Edit component" onClick={() => setEditing(r)}><Pencil className="size-4" /></Button>
              </>
            )}
            {canDelete && <Button size="sm" variant="ghost" aria-label="Delete component" onClick={() => remove(r)}><Trash2 className="size-4 text-red-500" /></Button>}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canUpdate, canDelete],
  )

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <label className="flex min-h-10 items-center gap-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
          <input type="checkbox" checked={lowOnly} onChange={(e) => onLowOnly(e.target.checked)} className="size-4 accent-wine-500" />
          Low stock only
        </label>
        {canCreate && <Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>Add component</Button>}
      </div>
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        loading={list.loading && !list.data}
        error={list.error}
        onRetry={list.reload}
        empty={{ title: 'No raw components', description: 'Add flavours, ENA, spirits and additives to track them here.' }}
      />
      <ComponentModal target={editing} meta={meta} onClose={() => setEditing(null)} onSaved={refresh} />
      <EntryModal target={entry} onClose={() => setEntry(null)} onSaved={refresh} />
    </div>
  )
}

function ComponentModal({ target, meta, onClose, onSaved }: { target: RawComponent | 'new' | null; meta: StocksMeta; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast()
  const [form, setForm] = useState({ component_code: '', name: '', component_type: 'Flavour' as ComponentType, unit_measure: 'Ltr', unit_id: '', opening_balance: '0', reorder_level: '25' })
  const [saving, setSaving] = useState(false)
  const row = target && target !== 'new' ? target : null

  useEffect(() => {
    if (!target) return
    setForm(
      row
        ? { component_code: row.component_code, name: row.name, component_type: row.component_type, unit_measure: row.unit_measure, unit_id: row.unit_id ?? '', opening_balance: String(row.opening_balance), reorder_level: String(row.reorder_level) }
        : { component_code: '', name: '', component_type: 'Flavour', unit_measure: 'Ltr', unit_id: '', opening_balance: '0', reorder_level: '25' },
    )
  }, [target, row])

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }))

  const save = async () => {
    if (!form.component_code.trim() || !form.name.trim()) {
      toast.error('Code and name are required')
      return
    }
    setSaving(true)
    try {
      const body = { ...form, unit_id: form.unit_id || null, opening_balance: num(form.opening_balance), reorder_level: num(form.reorder_level) }
      if (row) await stocksService.updateRaw(row.id, body)
      else await stocksService.createRaw(body)
      toast.success(row ? 'Component updated' : 'Component added')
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
      open={!!target}
      onClose={onClose}
      locked={saving}
      title={row ? 'Edit raw component' : 'Add raw component'}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} loading={saving}>Save</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input label="Code" value={form.component_code} onChange={set('component_code')} required />
        <Select label="Type" value={form.component_type} onChange={set('component_type')}>
          {meta.component_types.map((t) => <option key={t} value={t}>{t}</option>)}
        </Select>
        <Input label="Name" value={form.name} onChange={set('name')} required wrapperClassName="sm:col-span-2" />
        <Input label="Unit of measure" value={form.unit_measure} onChange={set('unit_measure')} placeholder="Ltr, Kg…" />
        <Select label="Stored at" value={form.unit_id} onChange={set('unit_id')}>
          <option value="">— Not assigned —</option>
          {meta.units.map((u) => <option key={u.id} value={u.id}>{u.branch_code} — {u.unit_name}</option>)}
        </Select>
        <Input label="Opening balance" type="number" min={0} value={form.opening_balance} onChange={set('opening_balance')} />
        <Input label="Reorder level" type="number" min={0} value={form.reorder_level} onChange={set('reorder_level')} />
      </div>
    </Modal>
  )
}

function EntryModal({ target, onClose, onSaved }: { target: { row: RawComponent; field: EntryField } | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast()
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => setValue(''), [target])

  const save = async () => {
    if (!target || num(value) <= 0) {
      toast.error('Enter a quantity greater than zero')
      return
    }
    setSaving(true)
    try {
      await stocksService.rawEntry(target.row.id, { [target.field]: num(value) })
      toast.success(`${ENTRY_LABEL[target.field]} recorded`, target.row.name)
      onClose()
      await onSaved()
    } catch (err) {
      toast.error('Could not record', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={!!target}
      onClose={onClose}
      locked={saving}
      size="sm"
      title={target ? `Record ${ENTRY_LABEL[target.field].toLowerCase()}` : ''}
      description={target ? `${target.row.name} — ${formatNumber(target.row.closing_balance)} ${target.row.unit_measure} in stock` : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} loading={saving}>Record</Button>
        </>
      }
    >
      <Input label={`Quantity (${target?.row.unit_measure ?? ''})`} type="number" min={0} value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
    </Modal>
  )
}
