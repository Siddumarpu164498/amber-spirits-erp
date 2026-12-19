import { Eye, Pencil, Plus, Printer, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { FilterBar } from '@/components/data/Filters'
import { Button } from '@/components/ui/Button'
import { Badge, type BadgeTone } from '@/components/ui/Feedback'
import { Input, Select } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { escapeHtml, printHtml } from '@/lib/export'
import { formatCurrency, formatDate, formatNumber } from '@/lib/format'
import { stocksService } from '@/services/stocks.service'
import type { PoStatus, PurchaseOrder, StocksMeta } from '@/types/stocks'
import { PAYMENT_TERMS, amountInWords, num, today } from './stocksShared'

const STATUS_TONE: Record<PoStatus, BadgeTone> = { Draft: 'neutral', Issued: 'info', Received: 'success', Cancelled: 'danger' }

export function PurchaseOrdersTab({ meta, onChanged, refreshKey }: { meta: StocksMeta; onChanged: () => void; refreshKey: number }) {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [status, setStatus] = useState<PoStatus | ''>('')
  const list = useAsync(() => stocksService.purchaseOrders({ status: status || undefined }), [status, refreshKey])
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<PurchaseOrder | null>(null)
  const [viewing, setViewing] = useState<PurchaseOrder | null>(null)
  const canCreate = can('stocks.create')
  const canUpdate = can('stocks.update')

  const refresh = async () => {
    await list.reload()
    onChanged()
  }

  const changeStatus = async (po: PurchaseOrder, next: PoStatus) => {
    const ok = await confirm({
      title: next === 'Cancelled' ? `Cancel ${po.po_number}?` : next === 'Issued' ? `Issue ${po.po_number}?` : `Mark ${po.po_number} as received?`,
      message:
        next === 'Received'
          ? 'Linked packaging stock lines will be increased by the ordered quantities. This cannot be undone.'
          : next === 'Cancelled'
            ? 'The purchase order will be void and can no longer be issued or received.'
            : 'Check the rates and quantities first: issued purchase orders can no longer be edited.',
      confirmLabel: next === 'Cancelled' ? 'Cancel PO' : next === 'Issued' ? 'Issue' : 'Mark received',
      danger: next === 'Cancelled',
    })
    if (!ok) return
    try {
      const updated = await stocksService.setPoStatus(po.id, next)
      toast.success(`${po.po_number} ${next.toLowerCase()}`)
      setViewing((v) => (v && v.id === po.id ? updated : v))
      await refresh()
    } catch (err) {
      toast.error('Could not update status', errorMessage(err))
    }
  }

  const columns: Column<PurchaseOrder>[] = useMemo(
    () => [
      {
        key: 'po',
        header: 'PO',
        render: (r) => (
          <div>
            <p className="font-medium text-zinc-900 dark:text-white">{r.po_number}</p>
            <p className="text-xs text-zinc-500">{formatDate(r.po_date)}{r.auto_generated ? ' · auto' : ''}</p>
          </div>
        ),
      },
      { key: 'supplier', header: 'Supplier', render: (r) => r.supplier_name },
      { key: 'unit', header: 'Deliver to', hideOnMobile: true, render: (r) => r.branch_code },
      { key: 'items', header: 'Items', align: 'right', hideOnMobile: true, render: (r) => r.items.length },
      { key: 'net', header: 'Net amount', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(r.net_amount)}</span> },
      { key: 'status', header: 'Status', render: (r) => <Badge tone={STATUS_TONE[r.status]} dot>{r.status}</Badge> },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (r) => (
          <div className="flex flex-wrap justify-end gap-1">
            <Button size="sm" variant="ghost" aria-label="View purchase order" onClick={() => setViewing(r)}><Eye className="size-4" /></Button>
            {canUpdate && r.status === 'Draft' && (
              <Button size="sm" variant="ghost" aria-label="Edit draft purchase order" onClick={() => setEditing(r)}><Pencil className="size-4" /></Button>
            )}
            {canUpdate && r.status === 'Draft' && <Button size="sm" variant="outline" onClick={() => changeStatus(r, 'Issued')}>Issue</Button>}
            {canUpdate && r.status === 'Issued' && <Button size="sm" variant="outline" onClick={() => changeStatus(r, 'Received')}>Receive</Button>}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canUpdate],
  )

  return (
    <div>
      <FilterBar
        actions={
          canCreate ? <Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>New purchase order</Button> : undefined
        }
      >
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as PoStatus | '')} wrapperClassName="w-full sm:w-44">
          <option value="">All statuses</option>
          {meta.po_statuses.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
      </FilterBar>
      <DataTable
        columns={columns}
        rows={list.data}
        rowKey={(r) => r.id}
        loading={list.loading && !list.data}
        error={list.error}
        onRetry={list.reload}
        onRowClick={setViewing}
        empty={{ title: 'No purchase orders', description: 'Create one, or run the Auto-PO agent to order low stock.' }}
      />
      <PoFormModal
        open={creating || !!editing}
        editing={editing}
        meta={meta}
        onClose={() => {
          setCreating(false)
          setEditing(null)
        }}
        onSaved={refresh}
      />
      <PoViewModal po={viewing} onClose={() => setViewing(null)} onStatus={canUpdate ? changeStatus : undefined} />
    </div>
  )
}

interface DraftItem { description: string; hsn_code: string; quantity: string; rate: string; packaging_id: string | null }
const blankItem = (hsn = ''): DraftItem => ({ description: '', hsn_code: hsn, quantity: '1000', rate: '1.00', packaging_id: null })

function PoFormModal({
  open,
  editing,
  meta,
  onClose,
  onSaved,
}: {
  open: boolean
  editing: PurchaseOrder | null
  meta: StocksMeta
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const toast = useToast()
  const initial = () =>
    editing
      ? {
          supplier_id: editing.supplier_id, unit_id: editing.unit_id, po_date: editing.po_date.slice(0, 10), subject: editing.subject,
          reference_no: editing.reference_no ?? '', transport: editing.transport, delivery_schedule: editing.delivery_schedule,
          payment_terms: editing.payment_terms, freight: editing.freight, gst_terms: editing.gst_terms, delivery_at: editing.delivery_at,
          gst_rate: String(editing.gst_rate),
        }
      : {
          supplier_id: '', unit_id: '', po_date: today(), subject: 'Supply of Material - Reg', reference_no: '', transport: 'By Road',
          delivery_schedule: 'Immediate', payment_terms: '45days from invoice', freight: 'Inclusive', gst_terms: 'Extra', delivery_at: 'Door Delivery', gst_rate: '18',
        }
  const [form, setForm] = useState(initial)
  const [items, setItems] = useState<DraftItem[]>([blankItem()])
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (open) {
      setForm(initial())
      setItems(
        editing
          ? editing.items.map((it) => ({
              description: it.description, hsn_code: it.hsn_code ?? '', quantity: String(it.quantity), rate: String(it.rate),
              packaging_id: it.packaging_id ?? null,
            }))
          : [blankItem()],
      )
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing])

  const set = (key: keyof ReturnType<typeof initial>) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }))
  const supplier = meta.suppliers.find((s) => s.id === form.supplier_id)
  const pickSupplier = (id: string) => {
    const s = meta.suppliers.find((x) => x.id === id)
    setForm((f) => ({ ...f, supplier_id: id, payment_terms: s?.payment_terms || f.payment_terms }))
    setItems((list) => list.map((it) => ({ ...it, hsn_code: it.hsn_code || s?.hsn_code || '' })))
  }
  const setItem = (index: number, key: keyof DraftItem, value: string) => setItems((list) => list.map((it, i) => (i === index ? { ...it, [key]: value } : it)))

  const subtotal = items.reduce((sum, it) => sum + num(it.quantity) * num(it.rate), 0)
  const gst = (subtotal * num(form.gst_rate)) / 100

  const save = async (status: 'Draft' | 'Issued') => {
    if (!form.supplier_id || !form.unit_id) {
      toast.error('Choose a supplier and a delivery unit')
      return
    }
    const clean = items.filter((it) => it.description.trim())
    if (clean.length === 0 || clean.some((it) => num(it.quantity) <= 0)) {
      toast.error('Add at least one item with a description and a quantity above zero')
      return
    }
    setSaving(true)
    try {
      const body = {
        ...form,
        gst_rate: num(form.gst_rate),
        status,
        items: clean.map((it) => ({
          description: it.description.trim(), hsn_code: it.hsn_code.trim(), quantity: num(it.quantity), rate: num(it.rate), packaging_id: it.packaging_id,
        })),
      }
      const po = editing ? await stocksService.updatePurchaseOrder(editing.id, body) : await stocksService.createPurchaseOrder(body)
      toast.success(status === 'Draft' ? 'Draft purchase order saved' : 'Purchase order issued', po.po_number)
      onClose()
      await onSaved()
    } catch (err) {
      toast.error('Could not save purchase order', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="xl"
      title={editing ? `Edit ${editing.po_number}` : 'New purchase order'}
      description={editing ? 'Draft purchase orders can be corrected until they are issued.' : 'The PO number is generated automatically for the financial year.'}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="outline" onClick={() => void save('Draft')} disabled={saving}>Save as draft</Button>
          <Button onClick={() => void save('Issued')} loading={saving}>Issue purchase order</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Select label="Supplier" value={form.supplier_id} onChange={(e) => pickSupplier(e.target.value)} required>
          <option value="">Select supplier…</option>
          {meta.suppliers.filter((s) => s.is_active).map((s) => <option key={s.id} value={s.id}>{s.supplier_name}</option>)}
        </Select>
        <Select label="Deliver to (unit)" value={form.unit_id} onChange={set('unit_id')} required>
          <option value="">Select unit…</option>
          {meta.units.filter((u) => u.is_active).map((u) => <option key={u.id} value={u.id}>{u.branch_code} — {u.unit_name}</option>)}
        </Select>
        <Input label="PO date" type="date" value={form.po_date} onChange={set('po_date')} />
        <Input label="Reference" value={form.reference_no} onChange={set('reference_no')} placeholder="Quotation / offer ref." />
        <Input label="Subject" value={form.subject} onChange={set('subject')} wrapperClassName="sm:col-span-2" />
        <Select label="Payment terms" value={form.payment_terms} onChange={set('payment_terms')}>
          {[...new Set([...PAYMENT_TERMS, form.payment_terms])].map((t) => <option key={t} value={t}>{t}</option>)}
        </Select>
        <Input label="GST rate (%)" type="number" min={0} max={100} value={form.gst_rate} onChange={set('gst_rate')} />
        <Input label="Transport" value={form.transport} onChange={set('transport')} />
        <Input label="Delivery schedule" value={form.delivery_schedule} onChange={set('delivery_schedule')} />
        <Input label="Freight" value={form.freight} onChange={set('freight')} />
        <Input label="GST terms" value={form.gst_terms} onChange={set('gst_terms')} />
        <Input label="Delivery at" value={form.delivery_at} onChange={set('delivery_at')} wrapperClassName="sm:col-span-2" />
      </div>
      {supplier && <p className="mt-2 text-xs text-zinc-500">GSTIN {supplier.gstin || 'n/a'} · default HSN {supplier.hsn_code || 'n/a'}</p>}

      <h3 className="mt-6 mb-2 text-sm font-semibold text-zinc-900 dark:text-white">Line items</h3>
      <div className="space-y-3">
        {items.map((it, index) => (
          <div key={index} className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
            <Input label="Description" value={it.description} onChange={(e) => setItem(index, 'description', e.target.value)} />
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Input label="HSN" value={it.hsn_code} onChange={(e) => setItem(index, 'hsn_code', e.target.value)} />
              <Input label="Quantity" type="number" min={0} value={it.quantity} onChange={(e) => setItem(index, 'quantity', e.target.value)} />
              <Input label="Rate" type="number" min={0} step="0.001" value={it.rate} onChange={(e) => setItem(index, 'rate', e.target.value)} />
              <div className="flex items-end justify-between gap-2">
                <div>
                  <p className="text-xs text-zinc-500">Amount</p>
                  <p className="text-sm font-semibold">{formatCurrency(num(it.quantity) * num(it.rate))}</p>
                </div>
                {items.length > 1 && (
                  <Button size="sm" variant="ghost" aria-label="Remove line" onClick={() => setItems((l) => l.filter((_, i) => i !== index))}>
                    <Trash2 className="size-4 text-red-500" />
                  </Button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
      <Button className="mt-3" size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => setItems((l) => [...l, blankItem(supplier?.hsn_code ?? '')])}>
        Add line
      </Button>
      <div className="mt-4 space-y-1 text-right text-sm">
        <p>Taxable value: <strong>{formatCurrency(subtotal)}</strong></p>
        <p>GST {num(form.gst_rate)}%: <strong>{formatCurrency(gst)}</strong></p>
        <p className="text-base">Net amount: <strong>{formatCurrency(subtotal + gst)}</strong></p>
      </div>
    </Modal>
  )
}

function poHtml(po: PurchaseOrder) {
  const e = escapeHtml
  const cell = 'border:1px solid #111827;padding:6px;'
  const rows = po.items
    .map(
      (it, i) =>
        `<tr><td style="${cell}">${i + 1}</td><td style="${cell}">${e(it.description)}</td><td style="${cell}">${e(it.hsn_code || '—')}</td>` +
        `<td style="${cell}text-align:right">${Number(it.quantity).toLocaleString('en-IN')}</td><td style="${cell}text-align:right">${Number(it.rate).toFixed(3)}</td>` +
        `<td style="${cell}text-align:right">${Number(it.total_amount ?? it.quantity * it.rate).toFixed(2)}</td></tr>`,
    )
    .join('')
  const kv = (a: string, b: string, c: string, d: string) =>
    `<tr><td style="${cell}font-weight:600;width:18%">${a}</td><td style="${cell}width:32%">${e(b)}</td><td style="${cell}font-weight:600;width:18%">${c}</td><td style="${cell}width:32%">${e(d)}</td></tr>`
  return `
  <div style="font-family:Arial,sans-serif;color:#111827;font-size:12.5px;line-height:1.45;border:1.5px solid #111827;padding:18px">
    <div style="text-align:center;margin-bottom:12px"><div style="font-size:20px;font-weight:800;letter-spacing:1px">AMBER SPIRITS PVT LTD</div><div style="font-size:13px;font-weight:700">PURCHASE ORDER</div></div>
    <div style="display:flex;justify-content:space-between;font-weight:600;margin-bottom:10px"><div>P.O. # ${e(po.po_number)}</div><div>Date: ${e(po.po_date)}</div></div>
    <div style="display:flex;border:1px solid #111827;margin-bottom:12px">
      <div style="flex:1;padding:8px;border-right:1px solid #111827"><b>To,</b><div style="font-weight:600">${e(po.supplier_name)}</div><div>${e(po.supplier_address)}</div><div style="margin-top:8px;font-weight:600">GSTIN No: ${e(po.supplier_gstin || 'N/A')}</div></div>
      <div style="flex:1;padding:8px"><b>Delivery:</b> ${e(po.branch_code)}<div style="font-weight:600">${e(po.sub_lease_name)}</div><div>${e(po.unit_address)}</div>${po.unit_phone ? `<div>Mob: ${e(po.unit_phone)}</div>` : ''}<div style="margin-top:8px;font-weight:600">Amber-${e(po.branch_code)} GST: ${e(po.unit_gstin)}</div></div>
    </div>
    <div style="margin-bottom:8px"><div><b>Ref:</b> ${e(po.reference_no || '—')}</div><div style="margin-top:4px"><b>Dear Sir,</b></div><div style="margin-left:32px"><b>Sub:</b> ${e(po.subject)}</div><div style="margin-top:4px">With reference to your offer, we are herewith issuing PO for supply of Material as detailed below.</div></div>
    <table style="width:100%;border-collapse:collapse;margin-bottom:10px"><thead><tr style="background:#f3f4f6"><th style="${cell}">S.No.</th><th style="${cell}">Description</th><th style="${cell}">HSN Code</th><th style="${cell}text-align:right">Qty</th><th style="${cell}text-align:right">Rate</th><th style="${cell}text-align:right">Total Amount</th></tr></thead><tbody>${rows}
    <tr><td colspan="5" style="${cell}text-align:right;font-weight:700">Total (Taxable Value)</td><td style="${cell}text-align:right;font-weight:700">${po.subtotal.toFixed(2)}</td></tr>
    <tr><td colspan="5" style="${cell}text-align:right;font-weight:700">GST - ${po.gst_rate}%</td><td style="${cell}text-align:right;font-weight:700">${po.gst_amount.toFixed(2)}</td></tr>
    <tr><td colspan="5" style="${cell}text-align:right;font-weight:800">Net Amount</td><td style="${cell}text-align:right;font-weight:800">${po.net_amount.toFixed(2)}</td></tr></tbody></table>
    <div style="border:1px solid #111827;padding:6px;margin-bottom:10px;font-weight:600">Amount in words: ${e(amountInWords(po.net_amount))}</div>
    <table style="width:100%;border-collapse:collapse;margin-bottom:16px"><tbody>${kv('Transport', po.transport, 'Freight', po.freight)}${kv('Delivery Schedule', po.delivery_schedule, 'GST', po.gst_terms)}${kv('Payment terms', po.payment_terms, 'Delivery at', po.delivery_at)}</tbody></table>
    <div style="margin-top:18px"><div style="font-weight:700">For Amber Spirits Private Limited,</div><div>${e(po.sub_lease_name)}</div><div style="margin-top:28px;font-weight:700">Authorised Signatory</div></div>
  </div>`
}

function PoViewModal({ po, onClose, onStatus }: { po: PurchaseOrder | null; onClose: () => void; onStatus?: (po: PurchaseOrder, status: PoStatus) => void }) {
  return (
    <Modal
      open={!!po}
      onClose={onClose}
      size="xl"
      title={po?.po_number ?? ''}
      description={po ? `${po.supplier_name} → ${po.branch_code} · ${formatDate(po.po_date)}` : undefined}
      footer={
        po ? (
          <>
            {onStatus && (po.status === 'Draft' || po.status === 'Issued') && (
              <Button variant="outline" onClick={() => onStatus(po, 'Cancelled')}>Cancel PO</Button>
            )}
            {onStatus && po.status === 'Draft' && <Button variant="outline" onClick={() => onStatus(po, 'Issued')}>Issue</Button>}
            {onStatus && po.status === 'Issued' && <Button variant="outline" onClick={() => onStatus(po, 'Received')}>Mark received</Button>}
            <Button icon={<Printer className="size-4" />} onClick={() => printHtml(po.po_number, poHtml(po))}>Print / Save PDF</Button>
          </>
        ) : undefined
      }
    >
      {po && (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_TONE[po.status]} dot>{po.status}</Badge>
            {po.auto_generated && <Badge tone="wine">Auto-generated</Badge>}
            <span className="text-zinc-500">{po.subject}</span>
          </div>
          <ul className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {po.items.map((it, i) => (
              <li key={i} className="flex items-start justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="font-medium text-zinc-900 dark:text-white">{it.description}</p>
                  <p className="text-xs text-zinc-500">{formatNumber(it.quantity)} × {Number(it.rate).toFixed(3)}{it.hsn_code ? ` · HSN ${it.hsn_code}` : ''}</p>
                </div>
                <p className="shrink-0 font-semibold">{formatCurrency(it.total_amount ?? it.quantity * it.rate)}</p>
              </li>
            ))}
          </ul>
          <div className="space-y-1 text-right">
            <p>Taxable value: <strong>{formatCurrency(po.subtotal)}</strong></p>
            <p>GST {po.gst_rate}%: <strong>{formatCurrency(po.gst_amount)}</strong></p>
            <p className="text-base">Net amount: <strong>{formatCurrency(po.net_amount)}</strong></p>
            <p className="text-xs text-zinc-500">{amountInWords(po.net_amount)}</p>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs text-zinc-600 dark:text-zinc-400">
            <div><dt className="font-medium">Transport</dt><dd>{po.transport}</dd></div>
            <div><dt className="font-medium">Freight</dt><dd>{po.freight}</dd></div>
            <div><dt className="font-medium">Delivery schedule</dt><dd>{po.delivery_schedule}</dd></div>
            <div><dt className="font-medium">GST terms</dt><dd>{po.gst_terms}</dd></div>
            <div><dt className="font-medium">Payment terms</dt><dd>{po.payment_terms}</dd></div>
            <div><dt className="font-medium">Delivery at</dt><dd>{po.delivery_at}</dd></div>
          </dl>
        </div>
      )}
    </Modal>
  )
}
