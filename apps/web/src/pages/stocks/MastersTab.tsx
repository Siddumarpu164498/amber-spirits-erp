import { Building2, Pencil, Plus, Tag, Truck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Feedback'
import { Input, Select } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { errorMessage } from '@/lib/api'
import { stocksService } from '@/services/stocks.service'
import type { StockBrand, StockSupplier, StockUnit, StocksMeta } from '@/types/stocks'
import { PAYMENT_TERMS } from './stocksShared'

type Target =
  | { kind: 'unit'; row: StockUnit | null }
  | { kind: 'brand'; row: StockBrand | null }
  | { kind: 'supplier'; row: StockSupplier | null }

function Section({ title, icon, count, onAdd, children }: { title: string; icon: React.ReactNode; count: number; onAdd?: () => void; children: React.ReactNode }) {
  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-white [&_svg]:size-4 [&_svg]:text-wine-600">
          {icon} {title} <span className="font-normal text-zinc-500">({count})</span>
        </h3>
        {onAdd && <Button size="sm" icon={<Plus className="size-4" />} onClick={onAdd}>Add</Button>}
      </div>
      <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">{children}</ul>
    </Card>
  )
}

function Row({ title, sub, inactive, onEdit }: { title: string; sub: string; inactive?: boolean; onEdit?: () => void }) {
  return (
    <li className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="font-medium break-words text-zinc-900 dark:text-white">{title} {inactive && <Badge tone="neutral">Inactive</Badge>}</p>
        <p className="text-xs break-words text-zinc-500">{sub}</p>
      </div>
      {onEdit && <Button size="sm" variant="ghost" aria-label={`Edit ${title}`} onClick={onEdit}><Pencil className="size-4" /></Button>}
    </li>
  )
}

export function MastersTab({ meta, onChanged }: { meta: StocksMeta; onChanged: () => void }) {
  const { can } = useAuth()
  const canCreate = can('stocks.create')
  const canUpdate = can('stocks.update')
  const [target, setTarget] = useState<Target | null>(null)

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Section title="Units / branches" icon={<Building2 />} count={meta.units.length} onAdd={canCreate ? () => setTarget({ kind: 'unit', row: null }) : undefined}>
        {meta.units.map((u) => (
          <Row key={u.id} title={`${u.branch_code} — ${u.unit_name}`} sub={`GSTIN ${u.gstin} · ${u.address}`} inactive={!u.is_active} onEdit={canUpdate ? () => setTarget({ kind: 'unit', row: u }) : undefined} />
        ))}
      </Section>
      <Section title="Brands" icon={<Tag />} count={meta.brands.length} onAdd={canCreate ? () => setTarget({ kind: 'brand', row: null }) : undefined}>
        {meta.brands.map((b) => (
          <Row key={b.id} title={`${b.brand_code} — ${b.name}`} sub={b.category} inactive={!b.is_active} onEdit={canUpdate ? () => setTarget({ kind: 'brand', row: b }) : undefined} />
        ))}
      </Section>
      <div className="xl:col-span-2">
        <Section title="Suppliers" icon={<Truck />} count={meta.suppliers.length} onAdd={canCreate ? () => setTarget({ kind: 'supplier', row: null }) : undefined}>
          {meta.suppliers.map((s) => (
            <Row key={s.id} title={`${s.supplier_name}`} sub={`${s.supplier_code} · GSTIN ${s.gstin || 'n/a'} · HSN ${s.hsn_code || 'n/a'} · ${s.payment_terms}`} inactive={!s.is_active} onEdit={canUpdate ? () => setTarget({ kind: 'supplier', row: s }) : undefined} />
          ))}
        </Section>
      </div>
      <MasterModal target={target} onClose={() => setTarget(null)} onSaved={onChanged} />
    </div>
  )
}

function MasterModal({ target, onClose, onSaved }: { target: Target | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [f, setF] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!target) return
    const r = target.row as unknown as Record<string, string | null> | null
    const pick = (keys: string[], defaults: Record<string, string> = {}) =>
      Object.fromEntries(keys.map((k) => [k, (r?.[k] as string | null | undefined) ?? defaults[k] ?? '']))
    if (target.kind === 'unit') setF(pick(['branch_code', 'unit_name', 'sub_lease_name', 'address', 'phone', 'gstin']))
    else if (target.kind === 'brand') setF(pick(['brand_code', 'name', 'category'], { category: 'Whisky' }))
    else setF(pick(['supplier_code', 'supplier_name', 'address', 'gstin', 'hsn_code', 'payment_terms'], { payment_terms: '45days from invoice' }))
  }, [target])

  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((v) => ({ ...v, [key]: e.target.value }))

  const save = async () => {
    if (!target) return
    setSaving(true)
    try {
      const id = target.row?.id ?? null
      if (target.kind === 'unit') await stocksService.saveUnit(id, f as never)
      else if (target.kind === 'brand') await stocksService.saveBrand(id, f as never)
      else await stocksService.saveSupplier(id, f as never)
      toast.success(`${target.kind[0].toUpperCase()}${target.kind.slice(1)} ${id ? 'updated' : 'added'}`)
      onClose()
      onSaved()
    } catch (err) {
      toast.error('Could not save', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const title = target ? `${target.row ? 'Edit' : 'Add'} ${target.kind}` : ''
  return (
    <Modal
      open={!!target}
      onClose={onClose}
      locked={saving}
      title={title}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} loading={saving}>Save</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {target?.kind === 'unit' && (
          <>
            <Input label="Branch code" value={f.branch_code ?? ''} onChange={set('branch_code')} required />
            <Input label="Phone" value={f.phone ?? ''} onChange={set('phone')} />
            <Input label="Unit name" value={f.unit_name ?? ''} onChange={set('unit_name')} required wrapperClassName="sm:col-span-2" />
            <Input label="Sub-lease name" value={f.sub_lease_name ?? ''} onChange={set('sub_lease_name')} required wrapperClassName="sm:col-span-2" />
            <Input label="Address" value={f.address ?? ''} onChange={set('address')} required wrapperClassName="sm:col-span-2" />
            <Input label="GSTIN" value={f.gstin ?? ''} onChange={set('gstin')} required wrapperClassName="sm:col-span-2" />
          </>
        )}
        {target?.kind === 'brand' && (
          <>
            <Input label="Brand code" value={f.brand_code ?? ''} onChange={set('brand_code')} required />
            <Select label="Category" value={f.category ?? 'Whisky'} onChange={set('category')}>
              {['Whisky', 'Brandy', 'Rum', 'Vodka', 'Gin', 'Wine'].map((c) => <option key={c}>{c}</option>)}
            </Select>
            <Input label="Brand name" value={f.name ?? ''} onChange={set('name')} required wrapperClassName="sm:col-span-2" />
          </>
        )}
        {target?.kind === 'supplier' && (
          <>
            <Input label="Supplier code" value={f.supplier_code ?? ''} onChange={set('supplier_code')} required />
            <Input label="HSN code" value={f.hsn_code ?? ''} onChange={set('hsn_code')} />
            <Input label="Supplier name" value={f.supplier_name ?? ''} onChange={set('supplier_name')} required wrapperClassName="sm:col-span-2" />
            <Input label="Address" value={f.address ?? ''} onChange={set('address')} required wrapperClassName="sm:col-span-2" />
            <Input label="GSTIN" value={f.gstin ?? ''} onChange={set('gstin')} />
            <Select label="Payment terms" value={f.payment_terms ?? ''} onChange={set('payment_terms')}>
              {[...new Set([...PAYMENT_TERMS, f.payment_terms ?? ''])].filter(Boolean).map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          </>
        )}
      </div>
    </Modal>
  )
}
