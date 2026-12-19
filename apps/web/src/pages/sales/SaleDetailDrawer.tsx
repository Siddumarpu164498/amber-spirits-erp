import { Printer, RotateCcw, Wallet, Ban } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea, Checkbox } from '@/components/ui/Field'
import { Badge, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { ApiError, errorMessage } from '@/lib/api'
import { formatCurrency, formatDate, formatDateTime, todayIso } from '@/lib/format'
import { humanize, toneFor } from '@/components/data/Stats'
import { salesService } from '@/services/sales.service'
import type { RefundMethod, SaleDetail, SaleItem } from '@/types/sales'
import { printSaleReceipt } from './receipt'

interface SaleDetailDrawerProps {
  saleId: string | null
  receiptFooter?: string | null
  onClose: () => void
  onChanged: () => void
}

export function SaleDetailDrawer({ saleId, receiptFooter, onClose, onChanged }: SaleDetailDrawerProps) {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [sale, setSale] = useState<SaleDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [payOpen, setPayOpen] = useState(false)
  const [returnOpen, setReturnOpen] = useState(false)
  const [voidOpen, setVoidOpen] = useState(false)

  const load = async (id: string) => {
    setLoading(true)
    setError(null)
    try {
      setSale(await salesService.get(id))
    } catch (err) {
      setError(err)
      setSale(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (saleId) void load(saleId)
    else setSale(null)
  }, [saleId])

  if (!saleId) return null
  // The server refuses returns while a cheque for this sale is still with the bank; say so up front.
  const pendingCheque = sale?.cheques.find((c) => c.status === 'received' || c.status === 'deposited')

  return (
    <>
      <Modal
        open={!!saleId}
        onClose={onClose}
        title={sale?.invoice_number ?? 'Sale'}
        description={sale ? `${sale.branch_name} · ${formatDateTime(sale.sale_date)}` : undefined}
        size="xl"
        footer={
          sale && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" icon={<Printer className="size-4" />} onClick={() => printSaleReceipt(sale, receiptFooter)}>
                Print
              </Button>
              {can('payments.create') && sale.status !== 'void' && sale.balance_due > 0 && (
                <Button variant="secondary" icon={<Wallet className="size-4" />} onClick={() => setPayOpen(true)}>
                  Record payment
                </Button>
              )}
              {can('sales.update') && sale.status !== 'void' && sale.status !== 'returned' && sale.items.some((i) => i.returnable_quantity > 0) && (
                <>
                  {pendingCheque && (
                    <p className="basis-full text-right text-xs text-amber-600 dark:text-amber-400" role="note">
                      {returnBlockedMessage(pendingCheque.cheque_number)}
                    </p>
                  )}
                  <Button
                    variant="outline"
                    icon={<RotateCcw className="size-4" />}
                    disabled={!!pendingCheque}
                    title={pendingCheque ? returnBlockedMessage(pendingCheque.cheque_number) : undefined}
                    onClick={() => setReturnOpen(true)}
                  >
                    Return items
                  </Button>
                </>
              )}
              {can('sales.delete') && sale.status === 'completed' && (
                <Button variant="danger" icon={<Ban className="size-4" />} onClick={() => setVoidOpen(true)}>
                  Void sale
                </Button>
              )}
            </div>
          )
        }
      >
        {loading && !sale ? (
          <div className="space-y-3">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : error && !sale ? (
          <ErrorState message={errorMessage(error)} onRetry={() => void load(saleId)} />
        ) : sale ? (
          <div className="space-y-6">
            <div className="flex flex-wrap gap-2">
              <Badge tone={toneFor(sale.status)} dot>{humanize(sale.status)}</Badge>
              <Badge tone={toneFor(sale.payment_status)}>{humanize(sale.payment_status)}</Badge>
              <Badge tone="neutral">{humanize(sale.payment_method)}</Badge>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <Meta label="Customer" value={sale.customer_name ?? 'Walk-in'} />
              <Meta label="Cashier" value={sale.cashier_name ?? '—'} />
              <Meta label="Total" value={formatCurrency(sale.total_amount)} />
              <Meta label="Balance due" value={formatCurrency(sale.balance_due)} />
              <Meta label="Paid" value={formatCurrency(sale.paid_amount)} />
              <Meta label="Discount" value={formatCurrency(sale.discount_amount)} />
              <Meta label="Tax" value={formatCurrency(sale.tax_amount)} />
              <Meta label="Refunded" value={formatCurrency(sale.refunded_amount)} />
            </dl>
            {sale.void_reason && (
              <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
                Voided{sale.voided_by_name ? ` by ${sale.voided_by_name}` : ''}{sale.voided_at ? ` · ${formatDateTime(sale.voided_at)}` : ''}: {sale.void_reason}
              </p>
            )}

            <Section title="Items">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-zinc-500 uppercase">
                    <th className="py-1">Product</th>
                    <th className="py-1 text-right">Qty</th>
                    <th className="py-1 text-right">Returned</th>
                    <th className="py-1 text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {sale.items.map((item) => (
                    <tr key={item.id} className="border-t border-zinc-100 dark:border-white/5">
                      <td className="py-2">
                        <p className="font-medium">{item.product_name}</p>
                        <p className="text-xs text-zinc-500">{item.sku}</p>
                      </td>
                      <td className="py-2 text-right">{item.quantity}</td>
                      <td className="py-2 text-right">{item.returned_quantity}</td>
                      <td className="py-2 text-right">{formatCurrency(item.line_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>

            <Section title="Payments">
              {!sale.payments.length ? (
                <p className="text-sm text-zinc-500">No payments recorded yet.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {sale.payments.map((p) => (
                    <li key={p.id} className="flex justify-between gap-2">
                      <span>
                        {humanize(p.method)} · {p.direction} · {formatDate(p.payment_date)}
                        {p.reference ? ` · ${p.reference}` : ''}
                        {p.receipt_number ? ` · ${p.receipt_number}` : ''}
                        <Badge tone={toneFor(p.status)} className="ml-2">{humanize(p.status)}</Badge>
                      </span>
                      <span className="font-medium">{formatCurrency(p.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Cheques">
              {!sale.cheques.length ? (
                <p className="text-sm text-zinc-500">No cheques linked.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {sale.cheques.map((c) => (
                    <li key={c.id} className="flex justify-between gap-2">
                      <span>
                        #{c.cheque_number} · {c.bank_name} · {formatDate(c.cheque_date)}
                        <Badge tone={toneFor(c.status)} className="ml-2">{humanize(c.status)}</Badge>
                      </span>
                      <span className="font-medium">{formatCurrency(c.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Returns">
              {!sale.returns.length ? (
                <p className="text-sm text-zinc-500">No returns.</p>
              ) : (
                <ul className="space-y-3 text-sm">
                  {sale.returns.map((r) => (
                    <li key={r.id} className="rounded-xl border border-zinc-100 p-3 dark:border-white/5">
                      <div className="flex justify-between gap-2">
                        <span className="font-medium">{r.return_number}</span>
                        <span>{formatCurrency(r.return_value)}</span>
                      </div>
                      <p className="text-xs text-zinc-500">{formatDateTime(r.created_at)} · {r.created_by_name ?? '—'} · refund {formatCurrency(r.refund_amount)}{r.refund_method ? ` via ${r.refund_method}` : ''}</p>
                      <p className="mt-1">{r.reason}</p>
                      {r.items?.length ? (
                        <ul className="mt-2 text-xs text-zinc-600 dark:text-zinc-300">
                          {r.items.map((item, idx) => (
                            <li key={idx}>{item.product_name} × {item.quantity} · {formatCurrency(item.amount)}</li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            {sale.notes && <p className="text-sm text-zinc-500">Notes: {sale.notes}</p>}
          </div>
        ) : null}
      </Modal>

      {sale && (
        <>
          <RecordPaymentModal
            open={payOpen}
            sale={sale}
            onClose={() => setPayOpen(false)}
            onSaved={async () => {
              setPayOpen(false)
              await load(sale.id)
              onChanged()
            }}
          />
          <ReturnModal
            open={returnOpen}
            sale={sale}
            onClose={() => setReturnOpen(false)}
            onSaved={async () => {
              setReturnOpen(false)
              await load(sale.id)
              onChanged()
            }}
          />
          <VoidModal
            open={voidOpen}
            sale={sale}
            confirm={confirm}
            onClose={() => setVoidOpen(false)}
            onSaved={async () => {
              setVoidOpen(false)
              await load(sale.id)
              onChanged()
              toast.success('Sale voided')
            }}
          />
        </>
      )}
    </>
  )
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="font-medium text-zinc-900 dark:text-white">{value}</dd>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-zinc-900 dark:text-white">{title}</h3>
      {children}
    </section>
  )
}

function RecordPaymentModal({
  open,
  sale,
  onClose,
  onSaved,
}: {
  open: boolean
  sale: SaleDetail
  onClose: () => void
  onSaved: () => void
}) {
  const toast = useToast()
  const [amount, setAmount] = useState(String(sale.balance_due))
  const [method, setMethod] = useState<'cash' | 'card' | 'upi' | 'bank_transfer' | 'other'>('cash')
  const [reference, setReference] = useState('')
  const [paymentDate, setPaymentDate] = useState(todayIso())
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) {
      setAmount(String(sale.balance_due))
      setMethod('cash')
      setReference('')
      setPaymentDate(todayIso())
      setNotes('')
      setErrors({})
    }
  }, [open, sale.balance_due])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    const value = Number(amount)
    if (!(value > 0)) next.amount = 'Amount must be greater than zero'
    if (value > sale.balance_due) next.amount = `Only ${sale.balance_due.toFixed(2)} is outstanding`
    if (method !== 'cash' && method !== 'other' && !reference.trim()) next.reference = 'Required for card, UPI and bank transfers'
    setErrors(next)
    if (Object.keys(next).length) return
    setSaving(true)
    try {
      await salesService.recordPayment({
        branch_id: sale.branch_id,
        direction: 'in',
        party_type: sale.customer_id ? 'customer' : 'other',
        customer_id: sale.customer_id,
        sale_id: sale.id,
        amount: value,
        method,
        reference: reference.trim() || null,
        payment_date: paymentDate,
        received_from: sale.customer_name ?? 'Walk-in customer',
        notes: notes.trim() || null,
      })
      toast.success('Payment recorded')
      onSaved()
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields)
      toast.error('Could not record payment', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Record payment" description={`Balance due ${formatCurrency(sale.balance_due)}`} locked={saving}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="sale-pay" type="submit" loading={saving}>Save payment</Button></div>}
    >
      <form id="sale-pay" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Input label="Amount" type="number" min={0.01} step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} error={errors.amount} />
        <Select label="Method" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
          <option value="cash">Cash</option>
          <option value="card">Card</option>
          <option value="upi">UPI</option>
          <option value="bank_transfer">Bank transfer</option>
          <option value="other">Other</option>
        </Select>
        <Input label="Payment date" type="date" required value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
        <Input label="Reference" value={reference} onChange={(e) => setReference(e.target.value)} error={errors.reference} />
        <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} wrapperClassName="sm:col-span-2" rows={2} />
      </form>
    </Modal>
  )
}

function ReturnModal({
  open,
  sale,
  onClose,
  onSaved,
}: {
  open: boolean
  sale: SaleDetail
  onClose: () => void
  onSaved: () => void
}) {
  const toast = useToast()
  const returnable = useMemo(() => sale.items.filter((i) => i.returnable_quantity > 0), [sale.items])
  const [qty, setQty] = useState<Record<string, number>>({})
  const [reason, setReason] = useState('')
  const [restock, setRestock] = useState(true)
  const [refundMethod, setRefundMethod] = useState<RefundMethod>('cash')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) {
      setQty(Object.fromEntries(returnable.map((i) => [i.id, 0])))
      setReason('')
      setRestock(true)
      setRefundMethod('cash')
      setErrors({})
    }
  }, [open, returnable])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const items = Object.entries(qty)
      .filter(([, quantity]) => quantity > 0)
      .map(([sale_item_id, quantity]) => ({ sale_item_id, quantity }))
    const next: Record<string, string> = {}
    if (!items.length) next.items = 'Select at least one item to return'
    if (reason.trim().length < 5) next.reason = 'Give a reason of at least 5 characters'
    for (const item of items) {
      const line = sale.items.find((i) => i.id === item.sale_item_id) as SaleItem
      if (item.quantity > line.returnable_quantity) next[`qty_${item.sale_item_id}`] = `Only ${line.returnable_quantity} returnable`
    }
    setErrors(next)
    if (Object.keys(next).length) return
    setSaving(true)
    try {
      const result = await salesService.createReturn(sale.id, { items, reason: reason.trim(), restock, refund_method: refundMethod })
      toast.success('Return recorded', result.return_number)
      onSaved()
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields)
      toast.error('Could not process return', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Return items" size="lg" locked={saving}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="sale-return" type="submit" loading={saving}>Submit return</Button></div>}
    >
      <form id="sale-return" onSubmit={submit} className="space-y-4">
        {errors.items && <p className="text-xs font-medium text-red-600">{errors.items}</p>}
        <ul className="space-y-3">
          {returnable.map((item) => (
            <li key={item.id} className="flex flex-col gap-2 rounded-xl border border-zinc-100 p-3 sm:flex-row sm:items-center sm:justify-between dark:border-white/5">
              <div>
                <p className="font-medium">{item.product_name}</p>
                <p className="text-xs text-zinc-500">Returnable {item.returnable_quantity} · line {formatCurrency(item.line_total)}</p>
              </div>
              <Input
                type="number"
                min={0}
                max={item.returnable_quantity}
                value={qty[item.id] ?? 0}
                onChange={(e) => setQty((current) => ({ ...current, [item.id]: Number(e.target.value) || 0 }))}
                className="w-24"
                error={errors[`qty_${item.id}`]}
                aria-label={`Return qty for ${item.product_name}`}
              />
            </li>
          ))}
        </ul>
        <Textarea label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} error={errors.reason} rows={3} />
        <Select label="Refund method" value={refundMethod} onChange={(e) => setRefundMethod(e.target.value as RefundMethod)}>
          <option value="cash">Cash</option>
          <option value="card">Card</option>
          <option value="upi">UPI</option>
          <option value="bank_transfer">Bank transfer</option>
          <option value="other">Other</option>
        </Select>
        <Checkbox checked={restock} onChange={setRestock} label="Restock returned bottles" />
      </form>
    </Modal>
  )
}

function VoidModal({
  open,
  sale,
  onClose,
  onSaved,
  confirm,
}: {
  open: boolean
  sale: SaleDetail
  onClose: () => void
  onSaved: () => void
  confirm: ReturnType<typeof useConfirm>
}) {
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [refundMethod, setRefundMethod] = useState<RefundMethod>('cash')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) {
      setReason('')
      setRefundMethod('cash')
      setErrors({})
    }
  }, [open])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (reason.trim().length < 5) {
      setErrors({ reason: 'Give a reason of at least 5 characters' })
      return
    }
    const ok = await confirm({
      title: `Void ${sale.invoice_number}?`,
      message: 'Stock will be restored and any paid amount refunded. This cannot be undone.',
      confirmLabel: 'Void sale',
      danger: true,
    })
    if (!ok) return
    setSaving(true)
    try {
      await salesService.void(sale.id, { reason: reason.trim(), refund_method: refundMethod })
      onSaved()
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields)
      toast.error('Could not void sale', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Void sale" description="Only completed sales without returns can be voided." locked={saving}
      footer={<div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="sale-void" type="submit" variant="danger" loading={saving}>Void sale</Button></div>}
    >
      <form id="sale-void" onSubmit={submit} className="space-y-3">
        <Textarea label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} error={errors.reason} rows={3} />
        {sale.paid_amount > 0 && (
          <Select label="Refund method" value={refundMethod} onChange={(e) => setRefundMethod(e.target.value as RefundMethod)}>
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="upi">UPI</option>
            <option value="bank_transfer">Bank transfer</option>
            <option value="other">Other</option>
          </Select>
        )}
      </form>
    </Modal>
  )
}

function returnBlockedMessage(chequeNumber: string) {
  return `Wait until cheque #${chequeNumber} clears or bounces before returning items`
}
