import { Scale } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { EmptyState } from '@/components/ui/Feedback'
import { useAuth, useSession } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam } from '@/hooks/useListQuery'
import { ApiError, errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { catalogService } from '@/services/catalog.service'
import { inventoryService } from '@/services/inventory.service'
import type { AdjustmentType } from '@/types/inventory'

export function AdjustmentsTab({ onDone }: { onDone: () => void }) {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const branchParam = useBranchParam()
  const canAdjust = can('inventory.create') || can('inventory.update')

  const [branchId, setBranchId] = useState(branchParam.branch_id ?? session.branches[0]?.id ?? '')
  const [productId, setProductId] = useState('')
  const [type, setType] = useState<AdjustmentType>('adjustment')
  const [quantity, setQuantity] = useState('1')
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [productSearch, setProductSearch] = useState('')

  const products = useAsync(
    () =>
      catalogService.listProducts({
        page: 1,
        pageSize: 50,
        search: productSearch.trim() || undefined,
        status: 'active',
        branch_id: branchId || undefined,
      }),
    [productSearch, branchId],
  )

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!canAdjust) return
    setSaving(true)
    setErrors({})
    setFormError(null)
    const qty = Number(quantity)
    try {
      const result = await inventoryService.adjust({
        branch_id: branchId,
        product_id: productId,
        type,
        quantity: qty,
        notes: notes.trim() || null,
      })
      toast.success('Stock updated', `${result.productName}: ${result.before} → ${result.after}`)
      setQuantity('1')
      setNotes('')
      onDone()
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) setErrors(error.fields)
      setFormError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  if (!canAdjust) {
    return (
      <Card>
        <EmptyState icon={<Scale />} title="No permission" description="You need inventory create or update permission to post adjustments." />
      </Card>
    )
  }

  return (
    <Card className="p-5 sm:p-6">
      <h3 className="text-base font-semibold text-zinc-900 dark:text-white">Post stock adjustment</h3>
      <p className="mt-1 text-sm text-zinc-500">
        Enter a positive quantity. Damage and expiry reduce stock; opening and adjustment increase by that amount (adjustment may also be signed via API).
        Negative balances are rejected by the server.
      </p>

      <form onSubmit={submit} className="mt-6 grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 sm:col-span-2 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </div>
        )}
        <Select label="Branch" required value={branchId} onChange={(e) => setBranchId(e.target.value)} error={errors.branch_id}>
          <option value="">Select branch</option>
          {session.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} ({b.code})
            </option>
          ))}
        </Select>
        <Select label="Type" value={type} onChange={(e) => setType(e.target.value as AdjustmentType)} error={errors.type}>
          <option value="adjustment">Adjustment</option>
          <option value="opening">Opening stock</option>
          <option value="damage">Damage</option>
          <option value="expiry">Expiry</option>
        </Select>
        <Input
          label="Find product"
          value={productSearch}
          onChange={(e) => setProductSearch(e.target.value)}
          placeholder="Search to narrow the list"
          wrapperClassName="sm:col-span-2"
        />
        <Select label="Product" required value={productId} onChange={(e) => setProductId(e.target.value)} error={errors.product_id} wrapperClassName="sm:col-span-2">
          <option value="">Select product</option>
          {(products.data?.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.sku}) — stock {formatNumber(p.stock_quantity)}
            </option>
          ))}
        </Select>
        <Input
          label="Quantity"
          type="number"
          required
          min={type === 'adjustment' ? undefined : 1}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          error={errors.quantity}
          hint={type === 'damage' || type === 'expiry' ? 'Positive number; stock will decrease.' : 'Positive number; stock will increase (unless signed adjustment).'}
        />
        <Textarea
          label="Reason"
          required={type !== 'opening'}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          error={errors.notes}
          rows={3}
          wrapperClassName="sm:col-span-2"
        />
        <div className="sm:col-span-2">
          <Button type="submit" loading={saving} disabled={!branchId || !productId}>
            Post adjustment
          </Button>
        </div>
      </form>
    </Card>
  )
}
