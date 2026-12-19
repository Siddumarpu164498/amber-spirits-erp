import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  PackageCheck,
  Pencil,
  Printer,
  Trash2,
  XCircle,
} from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { DocumentsPanel } from '@/components/data/DocumentsPanel'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Feedback'
import { Checkbox, Input, Select, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { Tabs } from '@/components/ui/Misc'
import { useAuth } from '@/context/AuthContext'
import { useAsk, useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { ApiError, errorMessage } from '@/lib/api'
import { escapeHtml, printHtml } from '@/lib/export'
import { formatDate } from '@/lib/format'
import { purchaseService } from '@/services/purchase.service'
import type { PaymentMethod, PurchaseDetail, PurchaseItem } from '@/types/purchases'
import { money, todayIso } from './money'

type TabId = 'items' | 'receipts' | 'payments' | 'attachments'

export function PurchaseDetailModal({
  open,
  purchase,
  onClose,
  onChanged,
  onEdit,
}: {
  open: boolean
  purchase: PurchaseDetail | null
  onClose: () => void
  onChanged: (purchase: PurchaseDetail) => void
  onEdit: (purchase: PurchaseDetail) => void
}) {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const ask = useAsk()
  const [tab, setTab] = useState<TabId>('items')
  const [receiptOpen, setReceiptOpen] = useState(false)
  const [payOpen, setPayOpen] = useState(false)
  const [chequeOpen, setChequeOpen] = useState(false)
  const [verifyId, setVerifyId] = useState<string | null>(null)
  const [rejectId, setRejectId] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setTab('items')
      setReceiptOpen(false)
      setPayOpen(false)
      setChequeOpen(false)
      setVerifyId(null)
      setRejectId(null)
    }
  }, [open, purchase?.id])

  if (!purchase) return null

  const canUpdate = can('purchases.update')
  const canDelete = can('purchases.delete')
  const canPay = can('payments.create')
  const canCheque = can('cheques.create')
  // verify route requires both purchases.update and inventory.update
  const canVerifyStock = can('purchases.update') && can('inventory.update')

  const editable = ['draft', 'ordered'].includes(purchase.status) && purchase.receipts.every((r) => r.status === 'rejected')
  const canReceive =
    canUpdate &&
    ['ordered', 'partially_received'].includes(purchase.status) &&
    purchase.items.some((item) => outstandingQty(item) > 0)
  const canCancel = canUpdate && ['draft', 'ordered'].includes(purchase.status) && purchase.paid_amount <= 0
  const canRemove = canDelete && purchase.status === 'draft'
  const balance = purchase.balance_due

  const cancelPurchase = async () => {
    const reason = await ask({
      title: `Cancel ${purchase.purchase_number ?? 'this purchase'}?`,
      message: 'The order is cancelled; nothing has been received or paid.',
      label: 'Reason for cancelling',
      minLength: 3,
      confirmLabel: 'Cancel purchase',
      danger: true,
    })
    if (reason == null) return
    if (reason.trim().length < 3) {
      return
    }
    const ok = await confirm({
      title: `Cancel ${purchase.purchase_number}?`,
      message: 'Ordered quantities will not be received. This cannot be undone.',
      confirmLabel: 'Cancel purchase',
      danger: true,
    })
    if (!ok) return
    try {
      const updated = await purchaseService.cancel(purchase.id, reason.trim())
      toast.success('Purchase cancelled')
      onChanged(updated)
    } catch (err) {
      toast.error('Could not cancel', errorMessage(err))
    }
  }

  const deletePurchase = async () => {
    const ok = await confirm({
      title: `Delete draft ${purchase.purchase_number}?`,
      message: 'This permanently removes the draft purchase order.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await purchaseService.remove(purchase.id)
      toast.success('Draft deleted')
      onClose()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  const printOrder = () => {
    const rows = purchase.items
      .map(
        (item) => `<tr>
          <td>${escapeHtml(item.product_name)}<br/><span class="muted">${escapeHtml(item.sku)}</span></td>
          <td style="text-align:right">${item.quantity}</td>
          <td style="text-align:right">${escapeHtml(money(item.unit_cost))}</td>
          <td style="text-align:right">${item.tax_rate}%</td>
          <td style="text-align:right">${escapeHtml(money(item.discount_amount))}</td>
          <td style="text-align:right">${escapeHtml(money(item.line_total))}</td>
        </tr>`,
      )
      .join('')
    printHtml(`Purchase ${purchase.purchase_number}`, `
      <h1>Purchase order ${escapeHtml(purchase.purchase_number)}</h1>
      <p class="muted">${escapeHtml(purchase.branch_name)} · ${escapeHtml(formatDate(purchase.purchase_date))} · ${escapeHtml(humanize(purchase.status))}</p>
      <p><strong>Supplier:</strong> ${escapeHtml(purchase.supplier_name)}
        ${purchase.supplier_gstin ? ` · GSTIN ${escapeHtml(purchase.supplier_gstin)}` : ''}
        ${purchase.supplier_phone ? ` · ${escapeHtml(purchase.supplier_phone)}` : ''}</p>
      ${purchase.supplier_invoice ? `<p><strong>Supplier invoice:</strong> ${escapeHtml(purchase.supplier_invoice)}</p>` : ''}
      <table>
        <thead><tr>
          <th>Product</th><th style="text-align:right">Qty</th><th style="text-align:right">Unit cost</th>
          <th style="text-align:right">Tax</th><th style="text-align:right">Discount</th><th style="text-align:right">Line total</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="text-align:right;margin-top:12px">
        Subtotal ${escapeHtml(money(purchase.subtotal))}<br/>
        Discount ${escapeHtml(money(purchase.discount_amount))}<br/>
        Tax ${escapeHtml(money(purchase.tax_amount))}<br/>
        <strong>Total ${escapeHtml(money(purchase.total_amount))}</strong><br/>
        Paid ${escapeHtml(money(purchase.paid_amount))} · Balance ${escapeHtml(money(purchase.balance_due))}
      </p>
      ${purchase.notes ? `<p class="muted">Notes: ${escapeHtml(purchase.notes)}</p>` : ''}
    `)
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="xl"
        title={purchase.purchase_number}
        description={`${purchase.branch_name} · ${purchase.supplier_name} · ${formatDate(purchase.purchase_date)}`}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" icon={<Printer className="size-3.5" />} onClick={printOrder}>
                Print
              </Button>
              {editable && canUpdate && (
                <Button type="button" variant="outline" size="sm" icon={<Pencil className="size-3.5" />} onClick={() => onEdit(purchase)}>
                  Edit
                </Button>
              )}
              {canCancel && (
                <Button type="button" variant="danger" size="sm" icon={<XCircle className="size-3.5" />} onClick={() => void cancelPurchase()}>
                  Cancel PO
                </Button>
              )}
              {canRemove && (
                <Button type="button" variant="danger" size="sm" icon={<Trash2 className="size-3.5" />} onClick={() => void deletePurchase()}>
                  Delete
                </Button>
              )}
            </div>
            <Button type="button" variant="outline" onClick={onClose}>
              Close
            </Button>
          </div>
        }
      >
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Badge tone={toneFor(purchase.status)} dot>
            {humanize(purchase.status)}
          </Badge>
          <Badge tone={toneFor(purchase.payment_status)}>{humanize(purchase.payment_status)}</Badge>
          {purchase.pending_receipts > 0 && (
            <Badge tone="warning">{purchase.pending_receipts} awaiting verification</Badge>
          )}
        </div>

        <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: 'Total', value: money(purchase.total_amount) },
            { label: 'Paid', value: money(purchase.paid_amount) },
            { label: 'Balance due (received goods)', value: money(balance) },
            {
              label: 'Received',
              value: `${purchase.received_quantity} / ${purchase.ordered_quantity}`,
            },
          ].map((stat) => (
            <div key={stat.label} className="rounded-xl bg-zinc-50 px-3 py-2 dark:bg-white/[0.03]">
              <p className="text-[11px] tracking-wide text-zinc-500 uppercase">{stat.label}</p>
              <p className="mt-0.5 text-sm font-semibold text-zinc-900 dark:text-white">{stat.value}</p>
            </div>
          ))}
        </div>

        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              Recording a delivery only creates a goods receipt. <strong>Stock increases only after verification</strong>.
              Reject a receipt if the delivery was incorrect — rejected quantities remain outstanding.
            </span>
          </p>
        </div>

        <Tabs
          tabs={[
            { id: 'items', label: 'Items' },
            { id: 'receipts', label: `Receipts (${purchase.receipts.length})` },
            { id: 'payments', label: `Payments (${purchase.payments.length})` },
            { id: 'attachments', label: 'Attachments' },
          ]}
          active={tab}
          onChange={(id) => setTab(id as TabId)}
        />

        <div className="mt-4">
          {tab === 'items' && (
            <div className="space-y-3">
              <div className="overflow-x-auto rounded-xl border border-zinc-100 dark:border-white/5">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 bg-zinc-50/70 text-left text-xs text-zinc-500 uppercase dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-3 py-2">Product</th>
                      <th className="px-3 py-2 text-right">Ordered</th>
                      <th className="px-3 py-2 text-right">Received</th>
                      <th className="px-3 py-2 text-right">Pending GRN</th>
                      <th className="px-3 py-2 text-right">Still due</th>
                      <th className="px-3 py-2 text-right">Line total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchase.items.map((item) => (
                      <tr key={item.id} className="border-b border-zinc-50 dark:border-white/5">
                        <td className="px-3 py-2">
                          <p className="font-medium text-zinc-900 dark:text-white">{item.product_name}</p>
                          <p className="text-xs text-zinc-500">
                            {item.sku}
                            {item.volume_ml ? ` · ${item.volume_ml} ml` : ''} · {money(item.unit_cost)}
                          </p>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{item.quantity}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{item.received_quantity}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{item.pending_quantity}</td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">{outstandingQty(item)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(item.line_total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {canReceive && (
                <Button icon={<PackageCheck className="size-4" />} onClick={() => setReceiptOpen(true)}>
                  Record delivery
                </Button>
              )}
            </div>
          )}

          {tab === 'receipts' && (
            <div className="space-y-3">
              {!purchase.receipts.length ? (
                <p className="text-sm text-zinc-500">No goods receipts yet.</p>
              ) : (
                purchase.receipts.map((receipt) => (
                  <article key={receipt.id} className="rounded-2xl border border-zinc-100 p-4 dark:border-white/5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-medium text-zinc-900 dark:text-white">{receipt.receipt_number}</p>
                        <p className="text-xs text-zinc-500">
                          Delivered {formatDate(receipt.received_date)} · by {receipt.received_by_name ?? '—'}
                        </p>
                      </div>
                      <Badge tone={toneFor(receipt.status)}>{humanize(receipt.status)}</Badge>
                    </div>
                    <ul className="mt-2 space-y-1 text-sm text-zinc-600 dark:text-zinc-300">
                      {(receipt.items ?? []).map((item, i) => (
                        <li key={`${receipt.id}-${i}`}>
                          {item.product_name} × {item.quantity}
                        </li>
                      ))}
                    </ul>
                    {receipt.status === 'verified' && (
                      <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-300">
                        Verified by {receipt.verified_by_name ?? '—'}
                        {receipt.verified_at ? ` · ${formatDate(receipt.verified_at)}` : ''} — stock updated.
                      </p>
                    )}
                    {receipt.status === 'rejected' && (
                      <p className="mt-2 text-xs text-red-600 dark:text-red-300">Rejected: {receipt.rejection_reason}</p>
                    )}
                    {receipt.status === 'pending' && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {canVerifyStock && (
                          <Button size="sm" icon={<CheckCircle2 className="size-3.5" />} onClick={() => setVerifyId(receipt.id)}>
                            Verify & add stock
                          </Button>
                        )}
                        {canUpdate && (
                          <Button size="sm" variant="danger" icon={<XCircle className="size-3.5" />} onClick={() => setRejectId(receipt.id)}>
                            Reject
                          </Button>
                        )}
                      </div>
                    )}
                  </article>
                ))
              )}
              {canReceive && (
                <Button icon={<PackageCheck className="size-4" />} onClick={() => setReceiptOpen(true)}>
                  Record delivery
                </Button>
              )}
            </div>
          )}

          {tab === 'payments' && (
            <div className="space-y-3">
              {!purchase.payments.length ? (
                <p className="text-sm text-zinc-500">No payments recorded against this purchase.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-zinc-100 dark:border-white/5">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-zinc-100 bg-zinc-50/70 text-left text-xs text-zinc-500 uppercase dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Method</th>
                        <th className="px-3 py-2">Reference</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {purchase.payments.map((p) => (
                        <tr key={p.id} className="border-b border-zinc-50 dark:border-white/5">
                          <td className="px-3 py-2">{formatDate(p.payment_date)}</td>
                          <td className="px-3 py-2">{humanize(p.method)}</td>
                          <td className="px-3 py-2">{p.reference || '—'}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{money(p.amount)}</td>
                          <td className="px-3 py-2">
                            <Badge tone={toneFor(p.status)}>{humanize(p.status)}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {balance > 0 && !['draft', 'cancelled'].includes(purchase.status) && (
                <div className="flex flex-wrap gap-2">
                  {canPay && (
                    <Button icon={<Banknote className="size-4" />} onClick={() => setPayOpen(true)}>
                      Record payment
                    </Button>
                  )}
                  {canCheque && (
                    <Button variant="outline" onClick={() => setChequeOpen(true)}>
                      Issue cheque
                    </Button>
                  )}
                </div>
              )}
              {balance > 0 && (
                <p className="text-xs text-zinc-500">
                  Outstanding balance {money(balance)}. Cheque payments do not reduce the balance until the cheque is cleared.
                </p>
              )}
            </div>
          )}

          {tab === 'attachments' && (
            <DocumentsPanel entityType="purchase" entityId={purchase.id} canEdit={canUpdate} docType="invoice" />
          )}
        </div>
      </Modal>

      <RecordReceiptModal
        open={receiptOpen}
        purchase={purchase}
        onClose={() => setReceiptOpen(false)}
        onSaved={(updated) => {
          setReceiptOpen(false)
          onChanged(updated)
          setTab('receipts')
        }}
      />
      <VerifyReceiptModal
        open={!!verifyId}
        receiptId={verifyId}
        onClose={() => setVerifyId(null)}
        onSaved={(updated) => {
          setVerifyId(null)
          onChanged(updated)
        }}
      />
      <RejectReceiptModal
        open={!!rejectId}
        receiptId={rejectId}
        onClose={() => setRejectId(null)}
        onSaved={(updated) => {
          setRejectId(null)
          onChanged(updated)
        }}
      />
      <PaySupplierModal
        open={payOpen}
        purchase={purchase}
        onClose={() => setPayOpen(false)}
        onSaved={(updated) => {
          setPayOpen(false)
          onChanged(updated)
        }}
      />
      <IssueChequeModal
        open={chequeOpen}
        purchase={purchase}
        onClose={() => setChequeOpen(false)}
        onSaved={() => {
          setChequeOpen(false)
          toast.success('Cheque recorded', 'Balance updates when the cheque clears.')
        }}
      />
    </>
  )
}

function outstandingQty(item: PurchaseItem) {
  return Math.max(0, item.quantity - item.received_quantity - item.pending_quantity)
}

function RecordReceiptModal({
  open,
  purchase,
  onClose,
  onSaved,
}: {
  open: boolean
  purchase: PurchaseDetail
  onClose: () => void
  onSaved: (p: PurchaseDetail) => void
}) {
  const toast = useToast()
  const [date, setDate] = useState(todayIso())
  const [notes, setNotes] = useState('')
  const [qtys, setQtys] = useState<Record<string, number>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const lines = useMemo(
    () => purchase.items.map((item) => ({ item, max: outstandingQty(item) })).filter((l) => l.max > 0),
    [purchase.items],
  )

  useEffect(() => {
    if (!open) return
    setDate(todayIso())
    setNotes('')
    setError(null)
    const openLines = purchase.items
      .map((item) => ({ item, max: outstandingQty(item) }))
      .filter((l) => l.max > 0)
    setQtys(Object.fromEntries(openLines.map(({ item, max }) => [item.id, max])))
  }, [open, purchase])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const items = lines
      .map(({ item }) => ({ purchase_item_id: item.id, quantity: qtys[item.id] ?? 0 }))
      .filter((row) => row.quantity > 0)
    if (!items.length) {
      setError('Enter a quantity for at least one product')
      return
    }
    for (const { item, max } of lines) {
      const q = qtys[item.id] ?? 0
      if (q > max) {
        setError(`${item.product_name}: only ${max} still outstanding`)
        return
      }
    }
    setSaving(true)
    setError(null)
    try {
      const updated = await purchaseService.recordReceipt(purchase.id, {
        received_date: date,
        notes: notes.trim() || null,
        items,
      })
      toast.success('Delivery recorded', 'Verify the receipt before stock is added.')
      onSaved(updated)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title="Record delivery"
      description="Quantities must not exceed what is still outstanding (ordered − received − pending verification)."
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button form="receipt-form" type="submit" loading={saving}>
            Save receipt
          </Button>
        </div>
      }
    >
      <form id="receipt-form" onSubmit={submit} className="space-y-4">
        {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
        <Input label="Delivery date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        <div className="space-y-2">
          {lines.map(({ item, max }) => (
            <div key={item.id} className="flex items-end gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-zinc-900 dark:text-white">{item.product_name}</p>
                <p className="text-xs text-zinc-500">Outstanding {max}</p>
              </div>
              <Input
                type="number"
                min={0}
                max={max}
                wrapperClassName="w-28"
                value={qtys[item.id] ?? 0}
                onChange={(e) => setQtys((c) => ({ ...c, [item.id]: Number(e.target.value) || 0 }))}
                aria-label={`Received qty for ${item.product_name}`}
              />
            </div>
          ))}
        </div>
        <Textarea label="Notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
      </form>
    </Modal>
  )
}

function VerifyReceiptModal({
  open,
  receiptId,
  onClose,
  onSaved,
}: {
  open: boolean
  receiptId: string | null
  onClose: () => void
  onSaved: (p: PurchaseDetail) => void
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const [updateCost, setUpdateCost] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) setUpdateCost(false)
  }, [open])

  const submit = async () => {
    if (!receiptId) return
    const ok = await confirm({
      title: 'Verify goods receipt?',
      message: updateCost
        ? 'Stock will increase and product cost prices will be updated from this purchase.'
        : 'Stock will increase for the received quantities. Cost prices will not change.',
      confirmLabel: 'Verify & add stock',
    })
    if (!ok) return
    setSaving(true)
    try {
      const updated = await purchaseService.verifyReceipt(receiptId, updateCost)
      toast.success('Receipt verified', 'Stock has been updated.')
      onSaved(updated)
    } catch (err) {
      toast.error('Verification failed', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title="Verify goods receipt"
      description="Stock is added only when you verify. This cannot be undone from here."
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button loading={saving} onClick={() => void submit()}>
            Verify & add stock
          </Button>
        </div>
      }
    >
      <Checkbox
        checked={updateCost}
        onChange={setUpdateCost}
        label="Also update product cost price from this purchase"
      />
    </Modal>
  )
}

function RejectReceiptModal({
  open,
  receiptId,
  onClose,
  onSaved,
}: {
  open: boolean
  receiptId: string | null
  onClose: () => void
  onSaved: (p: PurchaseDetail) => void
}) {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setReason('')
      setError(null)
    }
  }, [open])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!receiptId) return
    if (reason.trim().length < 3) {
      setError('Give a reason (min 3 characters)')
      return
    }
    setSaving(true)
    try {
      const updated = await purchaseService.rejectReceipt(receiptId, reason.trim())
      toast.success('Receipt rejected')
      onSaved(updated)
    } catch (err) {
      if (err instanceof ApiError && err.fields.reason) setError(err.fields.reason)
      else setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title="Reject goods receipt"
      description="Rejected quantities remain outstanding so you can record the correct delivery later."
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button form="reject-form" type="submit" variant="danger" loading={saving}>
            Reject receipt
          </Button>
        </div>
      }
    >
      <form id="reject-form" onSubmit={submit}>
        <Textarea label="Reason" required rows={3} value={reason} error={error ?? undefined} onChange={(e) => setReason(e.target.value)} maxLength={500} />
      </form>
    </Modal>
  )
}

function PaySupplierModal({
  open,
  purchase,
  onClose,
  onSaved,
}: {
  open: boolean
  purchase: PurchaseDetail
  onClose: () => void
  onSaved: (p: PurchaseDetail) => void
}) {
  const toast = useToast()
  const [amount, setAmount] = useState(purchase.balance_due)
  const [method, setMethod] = useState<PaymentMethod>('bank_transfer')
  const [reference, setReference] = useState('')
  const [paymentDate, setPaymentDate] = useState(todayIso())
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setAmount(purchase.balance_due)
    setMethod('bank_transfer')
    setReference('')
    setPaymentDate(todayIso())
    setNotes('')
    setErrors({})
    setFormError(null)
  }, [open, purchase.balance_due])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const found: Record<string, string> = {}
    if (!(amount > 0)) found.amount = 'Amount must be greater than zero'
    if (amount > purchase.balance_due) found.amount = `Only ${money(purchase.balance_due)} is outstanding`
    if (method !== 'cash' && method !== 'other' && !reference.trim()) found.reference = 'Required for card, UPI and bank transfers'
    setErrors(found)
    if (Object.keys(found).length) return

    setSaving(true)
    setFormError(null)
    try {
      await purchaseService.paySupplier({
        branch_id: purchase.branch_id,
        direction: 'out',
        party_type: 'supplier',
        supplier_id: purchase.supplier_id,
        purchase_id: purchase.id,
        amount,
        method,
        reference: reference.trim() || null,
        payment_date: paymentDate,
        notes: notes.trim() || null,
      })
      const updated = await purchaseService.get(purchase.id)
      toast.success('Payment recorded')
      onSaved(updated)
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title="Pay supplier"
      description={`Balance due ${money(purchase.balance_due)}. Cheques are recorded separately.`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button form="pay-form" type="submit" loading={saving}>
            Record payment
          </Button>
        </div>
      }
    >
      <form id="pay-form" onSubmit={submit} className="space-y-3">
        {formError && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{formError}</p>}
        <Input label="Amount" type="number" min={0.01} step="0.01" required value={amount} error={errors.amount} onChange={(e) => setAmount(Number(e.target.value) || 0)} />
        <Select label="Method" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
          <option value="cash">Cash</option>
          <option value="upi">UPI</option>
          <option value="card">Card</option>
          <option value="bank_transfer">Bank transfer</option>
          <option value="other">Other</option>
        </Select>
        <Input label="Reference" value={reference} error={errors.reference} onChange={(e) => setReference(e.target.value)} hint="UTR / UPI ref / card auth" />
        <Input label="Payment date" type="date" required value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
        <Textarea label="Notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </form>
    </Modal>
  )
}

function IssueChequeModal({
  open,
  purchase,
  onClose,
  onSaved,
}: {
  open: boolean
  purchase: PurchaseDetail
  onClose: () => void
  onSaved: () => void
}) {
  const [form, setForm] = useState({
    cheque_number: '',
    bank_name: '',
    account_holder: '',
    account_number: '',
    ifsc_code: '',
    amount: purchase.balance_due,
    cheque_date: todayIso(),
    notes: '',
  })
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setForm({
      cheque_number: '',
      bank_name: '',
      account_holder: '',
      account_number: '',
      ifsc_code: '',
      amount: purchase.balance_due,
      cheque_date: todayIso(),
      notes: '',
    })
    setErrors({})
    setFormError(null)
  }, [open, purchase.balance_due])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setFormError(null)
    try {
      await purchaseService.issueCheque({
        branch_id: purchase.branch_id,
        direction: 'issued',
        cheque_number: form.cheque_number.trim(),
        bank_name: form.bank_name.trim(),
        account_holder: form.account_holder.trim() || null,
        account_number: form.account_number.trim() || null,
        ifsc_code: form.ifsc_code.trim() || null,
        amount: form.amount,
        cheque_date: form.cheque_date,
        party_name: purchase.supplier_name,
        supplier_id: purchase.supplier_id,
        purchase_id: purchase.id,
        notes: form.notes.trim() || null,
      })
      onSaved()
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title="Issue cheque to supplier"
      description="The purchase balance decreases only after the cheque is cleared in Cheques."
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button form="cheque-form" type="submit" loading={saving}>
            Record cheque
          </Button>
        </div>
      }
    >
      <form id="cheque-form" onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {formError && (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2 dark:bg-red-500/10 dark:text-red-300">{formError}</p>
        )}
        <Input label="Cheque number" required value={form.cheque_number} error={errors.cheque_number} onChange={(e) => setForm((c) => ({ ...c, cheque_number: e.target.value }))} hint="6–12 digits" />
        <Input label="Bank name" required value={form.bank_name} error={errors.bank_name} onChange={(e) => setForm((c) => ({ ...c, bank_name: e.target.value }))} />
        <Input label="Amount" type="number" min={0.01} step="0.01" required value={form.amount} error={errors.amount} onChange={(e) => setForm((c) => ({ ...c, amount: Number(e.target.value) || 0 }))} />
        <Input label="Cheque date" type="date" required value={form.cheque_date} error={errors.cheque_date} onChange={(e) => setForm((c) => ({ ...c, cheque_date: e.target.value }))} />
        <Input label="Account holder" value={form.account_holder} onChange={(e) => setForm((c) => ({ ...c, account_holder: e.target.value }))} />
        <Input label="Account number" value={form.account_number} error={errors.account_number} onChange={(e) => setForm((c) => ({ ...c, account_number: e.target.value }))} />
        <Input label="IFSC" value={form.ifsc_code} error={errors.ifsc_code} onChange={(e) => setForm((c) => ({ ...c, ifsc_code: e.target.value.toUpperCase() }))} />
        <Textarea label="Notes" rows={2} value={form.notes} onChange={(e) => setForm((c) => ({ ...c, notes: e.target.value }))} wrapperClassName="sm:col-span-2" />
      </form>
    </Modal>
  )
}
