import { Pencil, Plus, Save, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ImageUpload } from '@/components/data/ImageUpload'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Input, Switch } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useCanSeeCost } from '@/hooks/useCanSeeCost'
import { errorMessage } from '@/lib/api'
import { cn, formatCurrency, formatNumber } from '@/lib/format'
import { catalogService } from '@/services/catalog.service'
import type { BranchAssignmentUpdate, ProductDetail } from '@/types/catalog'

interface Props {
  productId: string | null
  onClose: () => void
  onEdit: (product: ProductDetail) => void
  onAddVariant: (product: ProductDetail) => void
  onChanged: () => void
}

export function ProductDetailDrawer({ productId, onClose, onEdit, onAddVariant, onChanged }: Props) {
  const { can } = useAuth()
  const seeCost = useCanSeeCost()
  const toast = useToast()
  const detail = useAsync(() => catalogService.getProduct(productId!), [productId], !!productId)
  const canUpdate = can('products.update') || can('inventory.update')
  const canEditProduct = can('products.update')
  const [assignments, setAssignments] = useState<BranchAssignmentUpdate[]>([])
  const [savingBranches, setSavingBranches] = useState(false)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    if (!detail.data) return
    setAssignments(
      detail.data.branches.map((b) => ({
        branch_id: b.branch_id,
        is_active: b.is_active,
        reorder_level: b.reorder_level,
      })),
    )
    setDirty(false)
  }, [detail.data])

  if (!productId) return null

  const product = detail.data

  const setAssignment = (branchId: string, patch: Partial<BranchAssignmentUpdate>) => {
    setAssignments((rows) => rows.map((row) => (row.branch_id === branchId ? { ...row, ...patch } : row)))
    setDirty(true)
  }

  const saveBranches = async () => {
    if (!product) return
    setSavingBranches(true)
    try {
      const saved = await catalogService.updateProductBranches(product.id, assignments)
      detail.setData(saved)
      setDirty(false)
      toast.success('Branch settings saved')
      onChanged()
    } catch (err) {
      toast.error('Could not save branch settings', errorMessage(err))
    } finally {
      setSavingBranches(false)
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Product details">
      <div className="absolute inset-0 bg-zinc-950/40 backdrop-blur-sm" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-xl animate-slide-up flex-col bg-white shadow-2xl sm:animate-scale-in dark:bg-zinc-900 dark:ring-1 dark:ring-white/10">
        <div className="flex items-start justify-between gap-3 border-b border-zinc-100 px-5 py-4 dark:border-white/5">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-zinc-900 dark:text-white">{product?.name ?? 'Product'}</h2>
            <p className="mt-0.5 text-sm text-zinc-500">{product ? `${product.sku} · ${humanize(product.product_type)}` : 'Loading…'}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {detail.error && !product ? (
            <ErrorState message={errorMessage(detail.error)} onRetry={detail.reload} />
          ) : detail.loading && !product ? (
            <div className="space-y-4">
              <Skeleton className="aspect-video w-full" />
              <Skeleton className="h-6 w-2/3" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : product ? (
            <div className="space-y-8">
              <div className="flex flex-col gap-4 sm:flex-row">
                <ImageUpload
                  value={product.image_url}
                  className="w-full sm:w-40"
                  disabled={!canEditProduct}
                  upload={async (file) => {
                    const { image_url } = await catalogService.uploadProductImage(product.id, file)
                    detail.setData({ ...product, image_url })
                    onChanged()
                    return image_url
                  }}
                  onRemove={
                    canEditProduct
                      ? async () => {
                          await catalogService.removeProductImage(product.id)
                          detail.setData({ ...product, image_url: null })
                          onChanged()
                        }
                      : undefined
                  }
                />
                <div className="min-w-0 flex-1 space-y-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={toneFor(product.is_active ? 'active' : 'inactive')} dot>
                      {product.is_active ? 'Active' : 'Inactive'}
                    </Badge>
                    {product.category_name && <Badge>{product.category_name}</Badge>}
                    {product.volume_ml != null && <Badge tone="wine">{product.volume_ml} ml</Badge>}
                  </div>
                  <p className="text-zinc-600 dark:text-zinc-300">{product.brand || 'No brand'}</p>
                  <dl className="grid grid-cols-2 gap-2 pt-2">
                    {seeCost && <Metric label="Cost" value={formatCurrency(product.cost_price)} />}
                    <Metric label="Selling" value={formatCurrency(product.selling_price)} />
                    <Metric label="MRP" value={product.mrp != null ? formatCurrency(product.mrp) : '—'} />
                    <Metric label="Tax" value={`${product.tax_rate}%${product.tax_inclusive ? ' incl.' : ''}`} />
                    <Metric label="Stock" value={formatNumber(product.stock_quantity)} />
                    <Metric label="Branches" value={formatNumber(product.branch_count)} />
                  </dl>
                  {product.description && <p className="pt-2 text-zinc-500">{product.description}</p>}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {canEditProduct && (
                  <Button variant="outline" size="sm" icon={<Pencil className="size-3.5" />} onClick={() => onEdit(product)}>
                    Edit
                  </Button>
                )}
                {can('products.create') && !product.parent_id && (
                  <Button variant="outline" size="sm" icon={<Plus className="size-3.5" />} onClick={() => onAddVariant(product)}>
                    Add variant
                  </Button>
                )}
              </div>

              <section>
                <h3 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-white">
                  Variants ({product.variants.length})
                </h3>
                {!product.variants.length ? (
                  <EmptyState icon={<Plus />} title="No other bottle sizes" description="Variants share a product family for different volumes." className="py-8" />
                ) : (
                  <ul className="divide-y divide-zinc-100 rounded-2xl border border-zinc-100 dark:divide-white/5 dark:border-white/5">
                    {product.variants.map((v) => (
                      <li key={v.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-zinc-900 dark:text-white">{v.name}</p>
                          <p className="text-xs text-zinc-500">
                            {v.sku}
                            {v.volume_ml != null ? ` · ${v.volume_ml} ml` : ''}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-semibold">{formatCurrency(v.selling_price)}</p>
                          <Badge tone={toneFor(v.is_active ? 'active' : 'inactive')} className="mt-1">
                            {v.is_active ? 'Active' : 'Inactive'}
                          </Badge>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Per-branch stock & catalogue</h3>
                  {canUpdate && dirty && (
                    <Button size="sm" icon={<Save className="size-3.5" />} loading={savingBranches} onClick={() => void saveBranches()}>
                      Save
                    </Button>
                  )}
                </div>
                <div className="overflow-x-auto rounded-2xl border border-zinc-100 dark:border-white/5">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-zinc-100 bg-zinc-50/70 text-left text-xs uppercase tracking-wide text-zinc-500 dark:border-white/5 dark:bg-white/[0.02]">
                        <th className="px-3 py-2">Branch</th>
                        <th className="px-3 py-2 text-right">Qty</th>
                        <th className="px-3 py-2 text-right">Reorder</th>
                        <th className="px-3 py-2 text-center">In catalogue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {product.branches.map((branch) => {
                        const row = assignments.find((a) => a.branch_id === branch.branch_id)
                        return (
                          <tr key={branch.branch_id} className="border-b border-zinc-50 dark:border-white/5">
                            <td className="px-3 py-2">
                              <p className="font-medium text-zinc-900 dark:text-white">{branch.branch_name}</p>
                              <p className="text-xs text-zinc-500">{branch.branch_code}</p>
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">{formatNumber(branch.quantity)}</td>
                            <td className="px-3 py-2 text-right">
                              {canUpdate ? (
                                <Input
                                  type="number"
                                  min={0}
                                  className="w-20 text-right"
                                  value={row?.reorder_level ?? 0}
                                  onChange={(e) => setAssignment(branch.branch_id, { reorder_level: Number(e.target.value) || 0 })}
                                  aria-label={`Reorder level for ${branch.branch_name}`}
                                />
                              ) : (
                                formatNumber(branch.reorder_level)
                              )}
                            </td>
                            <td className="px-3 py-2">
                              <div className="flex justify-center">
                                {canUpdate ? (
                                  <Switch
                                    checked={!!row?.is_active}
                                    onChange={(checked) => setAssignment(branch.branch_id, { is_active: checked })}
                                  />
                                ) : (
                                  <Badge tone={toneFor(branch.is_active ? 'active' : 'inactive')}>
                                    {branch.is_active ? 'Yes' : 'No'}
                                  </Badge>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          ) : null}
        </div>
      </aside>
    </div>,
    document.body,
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className={cn('rounded-xl bg-zinc-50 px-3 py-2 dark:bg-white/[0.03]')}>
      <p className="text-[11px] uppercase tracking-wide text-zinc-500">{label}</p>
      <p className="font-semibold text-zinc-900 dark:text-white">{value}</p>
    </div>
  )
}
