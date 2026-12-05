import { Plus, Search, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useSession } from '@/context/AuthContext'
import { useDebounce } from '@/hooks/useDebounce'
import { ApiError, errorMessage } from '@/lib/api'
import { previewPurchaseTotals, purchaseService } from '@/services/purchase.service'
import { supplierService } from '@/services/supplier.service'
import type { ProductLookup, PurchaseDetail, PurchaseInput } from '@/types/purchases'
import { money, todayIso } from './money'

interface LineDraft {
  key: string
  product_id: string
  product_name: string
  sku: string
  quantity: number
  unit_cost: number
  tax_rate: number
  discount_amount: number
}

interface FormState {
  branch_id: string
  supplier_id: string
  supplier_invoice: string
  purchase_date: string
  expected_date: string
  discount_amount: number
  notes: string
  status: 'draft' | 'ordered'
  items: LineDraft[]
}

const blankLine = (): LineDraft => ({
  key: crypto.randomUUID(),
  product_id: '',
  product_name: '',
  sku: '',
  quantity: 1,
  unit_cost: 0,
  tax_rate: 0,
  discount_amount: 0,
})

function toForm(purchase: PurchaseDetail | null, defaultBranchId: string): FormState {
  if (!purchase) {
    return {
      branch_id: defaultBranchId,
      supplier_id: '',
      supplier_invoice: '',
      purchase_date: todayIso(),
      expected_date: '',
      discount_amount: 0,
      notes: '',
      status: 'ordered',
      items: [blankLine()],
    }
  }
  const lineDiscountSum = purchase.items.reduce((s, i) => s + i.discount_amount, 0)
  const billDiscount = Math.max(0, Math.round((purchase.discount_amount - lineDiscountSum) * 100) / 100)
  return {
    branch_id: purchase.branch_id,
    supplier_id: purchase.supplier_id,
    supplier_invoice: purchase.supplier_invoice ?? '',
    purchase_date: purchase.purchase_date,
    expected_date: purchase.expected_date ?? '',
    discount_amount: billDiscount,
    notes: purchase.notes ?? '',
    status: purchase.status === 'draft' ? 'draft' : 'ordered',
    items: purchase.items.map((item) => ({
      key: item.id,
      product_id: item.product_id,
      product_name: item.product_name,
      sku: item.sku,
      quantity: item.quantity,
      unit_cost: item.unit_cost,
      tax_rate: item.tax_rate,
      discount_amount: item.discount_amount,
    })),
  }
}

export function PurchaseFormModal({
  open,
  purchase,
  onClose,
  onSaved,
}: {
  open: boolean
  purchase: PurchaseDetail | null
  onClose: () => void
  onSaved: (saved: PurchaseDetail) => void
}) {
  const session = useSession()
  const defaultBranch = session.branches.find((b) => b.status === 'active')?.id ?? session.branches[0]?.id ?? ''
  const [form, setForm] = useState<FormState>(() => toForm(purchase, defaultBranch))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [lookupQ, setLookupQ] = useState('')
  const [lookupHits, setLookupHits] = useState<ProductLookup[]>([])
  const [lookupOpen, setLookupOpen] = useState(false)
  const [lookupBusy, setLookupBusy] = useState(false)
  const debouncedQ = useDebounce(lookupQ.trim(), 250)

  const [suppliers, setSuppliers] = useState<{ id: string; name: string }[]>([])

  useEffect(() => {
    if (!open) return
    setForm(toForm(purchase, defaultBranch))
    setErrors({})
    setFormError(null)
    setLookupQ('')
    setLookupHits([])
  }, [open, purchase, defaultBranch])

  useEffect(() => {
    if (!open || !form.branch_id) {
      setSuppliers([])
      return
    }
    let cancelled = false
    void supplierService.options(form.branch_id).then((rows) => {
      if (!cancelled) setSuppliers(rows.map((r) => ({ id: r.id, name: r.name })))
    }).catch(() => {
      if (!cancelled) setSuppliers([])
    })
    return () => {
      cancelled = true
    }
  }, [open, form.branch_id])

  useEffect(() => {
    if (!open || !form.branch_id || !lookupOpen) return
    let cancelled = false
    setLookupBusy(true)
    void purchaseService
      .lookupProducts(form.branch_id, debouncedQ, true)
      .then((rows) => {
        if (!cancelled) setLookupHits(rows)
      })
      .catch(() => {
        if (!cancelled) setLookupHits([])
      })
      .finally(() => {
        if (!cancelled) setLookupBusy(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, form.branch_id, debouncedQ, lookupOpen])

  const totals = useMemo(
    () => previewPurchaseTotals(form.items.filter((i) => i.product_id), form.discount_amount || 0),
    [form.items, form.discount_amount],
  )

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((c) => ({ ...c, [key]: value }))

  const patchLine = (key: string, patch: Partial<LineDraft>) =>
    setForm((c) => ({ ...c, items: c.items.map((line) => (line.key === key ? { ...line, ...patch } : line)) }))

  const addProduct = (product: ProductLookup) => {
    setForm((c) => {
      const existing = c.items.find((line) => line.product_id === product.id)
      if (existing) {
        return {
          ...c,
          items: c.items.map((line) =>
            line.product_id === product.id ? { ...line, quantity: line.quantity + 1 } : line,
          ),
        }
      }
      const empty = c.items.find((line) => !line.product_id)
      const next: LineDraft = {
        key: empty?.key ?? crypto.randomUUID(),
        product_id: product.id,
        product_name: product.name,
        sku: product.sku,
        quantity: 1,
        unit_cost: product.cost_price,
        tax_rate: product.tax_rate,
        discount_amount: 0,
      }
      if (empty) {
        return { ...c, items: c.items.map((line) => (line.key === empty.key ? next : line)) }
      }
      return { ...c, items: [...c.items, next] }
    })
    setLookupQ('')
    setLookupOpen(false)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const found: Record<string, string> = {}
    if (!form.branch_id) found.branch_id = 'Select a branch'
    if (!form.supplier_id) found.supplier_id = 'Select a supplier'
    if (!form.purchase_date) found.purchase_date = 'Enter the purchase date'
    const filled = form.items.filter((i) => i.product_id)
    if (!filled.length) found.items = 'Add at least one product'
    for (const line of filled) {
      if (line.quantity < 1) found[`qty_${line.key}`] = 'Quantity must be at least 1'
      if (line.unit_cost < 0) found[`cost_${line.key}`] = 'Enter the purchase price'
    }
    setErrors(found)
    if (Object.keys(found).length) return

    const body: PurchaseInput = {
      branch_id: form.branch_id,
      supplier_id: form.supplier_id,
      supplier_invoice: form.supplier_invoice.trim() || null,
      purchase_date: form.purchase_date,
      expected_date: form.expected_date || null,
      discount_amount: form.discount_amount || 0,
      notes: form.notes.trim() || null,
      status: form.status,
      items: filled.map((line) => ({
        product_id: line.product_id,
        quantity: line.quantity,
        unit_cost: line.unit_cost,
        tax_rate: line.tax_rate,
        discount_amount: line.discount_amount || 0,
      })),
    }

    setSaving(true)
    setFormError(null)
    try {
      const saved = purchase ? await purchaseService.update(purchase.id, body) : await purchaseService.create(body)
      onSaved(saved)
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const branchLocked = !!purchase

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="xl"
      title={purchase ? `Edit ${purchase.purchase_number}` : 'New purchase order'}
      description="Totals are calculated on the server when you save. The preview below is an estimate."
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="purchase-form" loading={saving}>
            {purchase ? 'Save changes' : form.status === 'draft' ? 'Save draft' : 'Create order'}
          </Button>
        </div>
      }
    >
      <form id="purchase-form" onSubmit={submit} className="space-y-5">
        {formError && (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{formError}</p>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select
            label="Branch"
            required
            value={form.branch_id}
            disabled={branchLocked}
            error={errors.branch_id}
            onChange={(e) => {
              set('branch_id', e.target.value)
              set('supplier_id', '')
            }}
          >
            <option value="">Select branch</option>
            {session.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
          <Select
            label="Supplier"
            required
            value={form.supplier_id}
            error={errors.supplier_id}
            onChange={(e) => set('supplier_id', e.target.value)}
          >
            <option value="">Select supplier</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Input
            label="Purchase date"
            type="date"
            required
            value={form.purchase_date}
            error={errors.purchase_date}
            onChange={(e) => set('purchase_date', e.target.value)}
          />
          <Input
            label="Expected delivery"
            type="date"
            value={form.expected_date}
            onChange={(e) => set('expected_date', e.target.value)}
          />
          <Input
            label="Supplier invoice ref"
            value={form.supplier_invoice}
            maxLength={80}
            onChange={(e) => set('supplier_invoice', e.target.value)}
          />
          <Select label="Status" value={form.status} onChange={(e) => set('status', e.target.value as 'draft' | 'ordered')}>
            <option value="ordered">Ordered</option>
            <option value="draft">Draft</option>
          </Select>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">Line items</p>
            <Button type="button" size="sm" variant="outline" icon={<Plus className="size-3.5" />} onClick={() => set('items', [...form.items, blankLine()])}>
              Blank line
            </Button>
          </div>
          {errors.items && <p className="mb-2 text-xs font-medium text-red-600">{errors.items}</p>}

          <div className="relative mb-3">
            <Input
              icon={<Search />}
              placeholder={form.branch_id ? 'Search products by name, SKU or barcode…' : 'Select a branch first'}
              value={lookupQ}
              disabled={!form.branch_id}
              onFocus={() => setLookupOpen(true)}
              onChange={(e) => {
                setLookupQ(e.target.value)
                setLookupOpen(true)
              }}
              aria-label="Product lookup"
            />
            {lookupOpen && form.branch_id && (
              <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-zinc-200 bg-white shadow-xl dark:border-white/10 dark:bg-zinc-900">
                {lookupBusy ? (
                  <p className="px-3 py-2 text-sm text-zinc-500">Searching…</p>
                ) : !lookupHits.length ? (
                  <p className="px-3 py-2 text-sm text-zinc-500">No products found</p>
                ) : (
                  lookupHits.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="flex w-full items-start justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-zinc-50 dark:hover:bg-white/5"
                      onClick={() => addProduct(p)}
                    >
                      <span>
                        <span className="font-medium text-zinc-900 dark:text-white">{p.name}</span>
                        <span className="mt-0.5 block text-xs text-zinc-500">
                          {p.sku}
                          {p.volume_ml ? ` · ${p.volume_ml} ml` : ''}
                          {p.in_catalogue ? '' : ' · not in catalogue'}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-zinc-500">Cost {money(p.cost_price)}</span>
                    </button>
                  ))
                )}
                <button type="button" className="w-full border-t border-zinc-100 px-3 py-2 text-left text-xs text-zinc-500 dark:border-white/5" onClick={() => setLookupOpen(false)}>
                  Close
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-zinc-100 dark:border-white/5">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50/70 text-left text-xs tracking-wide text-zinc-500 uppercase dark:border-white/5 dark:bg-white/[0.02]">
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2 w-24">Qty</th>
                  <th className="px-3 py-2 w-28">Unit cost</th>
                  <th className="px-3 py-2 w-20">Tax %</th>
                  <th className="px-3 py-2 w-28">Discount</th>
                  <th className="px-3 py-2 w-28 text-right">Line</th>
                  <th className="px-3 py-2 w-10" />
                </tr>
              </thead>
              <tbody>
                {form.items.map((line, index) => {
                  const preview = line.product_id
                    ? previewPurchaseTotals([line], 0).lines[0]
                    : null
                  return (
                    <tr key={line.key} className="border-b border-zinc-50 dark:border-white/5">
                      <td className="px-3 py-2">
                        {line.product_id ? (
                          <div>
                            <p className="font-medium text-zinc-900 dark:text-white">{line.product_name}</p>
                            <p className="text-xs text-zinc-500">{line.sku}</p>
                          </div>
                        ) : (
                          <span className="text-zinc-400 italic">Use search above</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min={1}
                          value={line.quantity}
                          error={errors[`qty_${line.key}`]}
                          onChange={(e) => patchLine(line.key, { quantity: Number(e.target.value) || 0 })}
                          aria-label={`Quantity line ${index + 1}`}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={line.unit_cost}
                          error={errors[`cost_${line.key}`]}
                          onChange={(e) => patchLine(line.key, { unit_cost: Number(e.target.value) || 0 })}
                          aria-label={`Unit cost line ${index + 1}`}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          step="0.01"
                          value={line.tax_rate}
                          onChange={(e) => patchLine(line.key, { tax_rate: Number(e.target.value) || 0 })}
                          aria-label={`Tax rate line ${index + 1}`}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={line.discount_amount}
                          onChange={(e) => patchLine(line.key, { discount_amount: Number(e.target.value) || 0 })}
                          aria-label={`Discount line ${index + 1}`}
                        />
                      </td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">
                        {preview ? money(preview.line_total) : '—'}
                      </td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                          aria-label="Remove line"
                          onClick={() =>
                            set(
                              'items',
                              form.items.length === 1 ? [blankLine()] : form.items.filter((l) => l.key !== line.key),
                            )
                          }
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Textarea label="Notes" rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} maxLength={1000} />
          <div className="space-y-3 rounded-2xl bg-zinc-50 p-4 dark:bg-white/[0.03]">
            <Input
              label="Bill discount"
              type="number"
              min={0}
              step="0.01"
              value={form.discount_amount}
              onChange={(e) => set('discount_amount', Number(e.target.value) || 0)}
            />
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-zinc-500">Subtotal</dt><dd className="tabular-nums">{money(totals.subtotal)}</dd></div>
              <div className="flex justify-between"><dt className="text-zinc-500">Discount</dt><dd className="tabular-nums">{money(totals.discount)}</dd></div>
              <div className="flex justify-between"><dt className="text-zinc-500">Tax</dt><dd className="tabular-nums">{money(totals.tax)}</dd></div>
              <div className="flex justify-between border-t border-zinc-200 pt-2 font-semibold dark:border-white/10">
                <dt>Total (preview)</dt>
                <dd className="tabular-nums text-wine-700 dark:text-wine-300">{money(totals.total)}</dd>
              </div>
            </dl>
          </div>
        </div>
      </form>
    </Modal>
  )
}
