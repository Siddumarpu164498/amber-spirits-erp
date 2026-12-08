import { Package, Search } from 'lucide-react'
import { useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ImageUpload } from '@/components/data/ImageUpload'
import { humanize } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox, Input, Select, Switch, Textarea } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useDebounce } from '@/hooks/useDebounce'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/format'
import { catalogService } from '@/services/catalog.service'
import { websiteService } from '@/services/website.service'
import type { BulkProductAction, ProductVisibility, WebsiteProduct } from '@/types/website'

export function CatalogueTab() {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const canUpdate = can('website.update') && session.isCompanyWide
  const canProductImage = can('products.update')

  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [visibility, setVisibility] = useState<ProductVisibility | ''>('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<string[]>([])
  const [editing, setEditing] = useState<WebsiteProduct | null>(null)
  const [editForm, setEditForm] = useState({ public_description: '', sort_order: 0, is_restricted: false, restriction_note: '' })
  const [saving, setSaving] = useState(false)
  const debounced = useDebounce(search.trim())

  const categories = useAsync(() => catalogService.categoryOptions(), [])
  const products = useAsync(
    () =>
      websiteService.listProducts({
        search: debounced || undefined,
        category_id: categoryId || undefined,
        visibility: visibility || undefined,
        page,
        pageSize: 20,
      }),
    [debounced, categoryId, visibility, page],
  )

  const rows = products.data?.data ?? null
  const total = products.data?.pagination.total ?? 0

  const allSelected = !!rows?.length && rows.every((row) => selected.includes(row.id))
  const someSelected = selected.length > 0 && !allSelected

  const toggleAll = (checked: boolean) => {
    if (!rows) return
    setSelected(checked ? rows.map((row) => row.id) : [])
  }

  const toggleOne = (id: string, checked: boolean) => {
    setSelected((current) => (checked ? [...current, id] : current.filter((item) => item !== id)))
  }

  const patchProduct = async (id: string, body: Parameters<typeof websiteService.updateProduct>[1], success: string) => {
    try {
      await websiteService.updateProduct(id, body)
      toast.success(success)
      await products.reload()
    } catch (err) {
      toast.error('Update failed', errorMessage(err))
    }
  }

  const bulk = async (action: BulkProductAction) => {
    if (!selected.length) return
    const labels: Record<BulkProductAction, string> = {
      publish: 'Publish',
      unpublish: 'Unpublish',
      feature: 'Feature',
      unfeature: 'Unfeature',
    }
    const ok = await confirm({
      title: `${labels[action]} ${selected.length} product${selected.length === 1 ? '' : 's'}?`,
      message: action === 'publish' ? 'Restricted or inactive products will fail individually.' : undefined,
      confirmLabel: labels[action],
    })
    if (!ok) return
    try {
      const result = await websiteService.bulkProducts(selected, action)
      if (result.failed.length) {
        toast.warning(`${result.updated} updated, ${result.failed.length} failed`, result.failed.map((f) => f.message).filter(Boolean).slice(0, 3).join(' · ') || 'See failed rows')
      } else {
        toast.success(`${result.updated} product${result.updated === 1 ? '' : 's'} updated`)
      }
      setSelected([])
      await products.reload()
    } catch (err) {
      toast.error('Bulk action failed', errorMessage(err))
    }
  }

  const openEdit = (product: WebsiteProduct) => {
    setEditing(product)
    setEditForm({
      public_description: product.public_description ?? '',
      sort_order: product.sort_order,
      is_restricted: product.is_restricted,
      restriction_note: product.restriction_note ?? '',
    })
  }

  const saveEdit = async () => {
    if (!editing) return
    setSaving(true)
    try {
      await websiteService.updateProduct(editing.id, {
        public_description: editForm.public_description || null,
        sort_order: editForm.sort_order,
        is_restricted: editForm.is_restricted,
        restriction_note: editForm.restriction_note || null,
      })
      toast.success('Product updated')
      setEditing(null)
      await products.reload()
    } catch (err) {
      toast.error('Could not save', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const columns: Column<WebsiteProduct>[] = [
    {
      key: 'select',
      header: <Checkbox checked={allSelected} indeterminate={someSelected} onChange={toggleAll} disabled={!canUpdate || !rows?.length} />,
      render: (row) => <Checkbox checked={selected.includes(row.id)} onChange={(checked) => toggleOne(row.id, checked)} disabled={!canUpdate} />,
    },
    {
      key: 'product',
      header: 'Product',
      render: (row) => (
        <div className="flex items-center gap-3">
          {row.image_url ? (
            <img src={row.image_url} alt="" className="shrink-0 size-10 rounded-lg object-cover" />
          ) : (
            <span className="shrink-0 flex size-10 items-center justify-center rounded-lg bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
              <Package className="size-4" />
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate font-medium text-zinc-900 dark:text-white">{row.name}</p>
            <p className="text-xs text-zinc-500">{row.sku}{row.brand ? ` · ${row.brand}` : ''}</p>
          </div>
        </div>
      ),
    },
    { key: 'category', header: 'Category', hideOnMobile: true, render: (row) => row.category_name ?? '—' },
    { key: 'type', header: 'Type', hideOnMobile: true, render: (row) => humanize(row.product_type) },
    {
      key: 'active',
      header: 'Active',
      render: (row) => (
        <Badge tone={row.is_active ? 'success' : 'warning'} dot>
          {row.is_active ? 'Active' : 'Inactive'}
        </Badge>
      ),
    },
    {
      key: 'flags',
      header: 'Website',
      render: (row) => (
        <div className="flex flex-wrap gap-1">
          {row.is_restricted && <Badge tone="danger">Restricted</Badge>}
          {row.type_hidden && <Badge tone="warning">Hidden type</Badge>}
          {row.is_published && <Badge tone="success">Published</Badge>}
          {row.is_featured && <Badge tone="gold">Featured</Badge>}
          {!row.is_published && !row.is_restricted && <Badge tone="neutral">Unpublished</Badge>}
        </div>
      ),
    },
    {
      key: 'toggles',
      header: 'Publish / feature',
      render: (row) => (
        <div className="flex flex-col gap-2">
          <Switch
            checked={row.is_published}
            disabled={!canUpdate || row.is_restricted || !row.is_active}
            label="Published"
            onChange={(checked) => void patchProduct(row.id, { is_published: checked }, checked ? 'Published' : 'Unpublished')}
          />
          <Switch
            checked={row.is_featured}
            disabled={!canUpdate}
            label="Featured"
            onChange={(checked) => void patchProduct(row.id, { is_featured: checked }, checked ? 'Featured' : 'Unfeatured')}
          />
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      render: (row) =>
        canUpdate ? (
          <Button variant="outline" size="sm" onClick={() => openEdit(row)}>
            Edit
          </Button>
        ) : null,
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row">
        <Input icon={<Search />} placeholder="Search name, SKU or brand" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} wrapperClassName="flex-1" />
        <Select value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1) }} wrapperClassName="lg:w-52" aria-label="Category">
          <option value="">All categories</option>
          {categories.data?.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </Select>
        <Select value={visibility} onChange={(e) => { setVisibility(e.target.value as ProductVisibility | ''); setPage(1) }} wrapperClassName="lg:w-48" aria-label="Visibility">
          <option value="">All visibility</option>
          <option value="published">Published</option>
          <option value="unpublished">Unpublished</option>
          <option value="restricted">Restricted</option>
          <option value="hidden_type">Hidden type</option>
          <option value="inactive">Inactive</option>
        </Select>
      </div>

      {canUpdate && selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 dark:border-zinc-800 dark:bg-white/[0.02]">
          <span className="text-sm font-medium text-zinc-700 dark:text-zinc-200">{selected.length} selected</span>
          <Button size="sm" onClick={() => void bulk('publish')}>Publish</Button>
          <Button size="sm" variant="outline" onClick={() => void bulk('unpublish')}>Unpublish</Button>
          <Button size="sm" variant="outline" onClick={() => void bulk('feature')}>Feature</Button>
          <Button size="sm" variant="outline" onClick={() => void bulk('unfeature')}>Unfeature</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear</Button>
        </div>
      )}

      <Card className={cn('overflow-hidden')}>
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          loading={products.loading}
          error={products.error}
          onRetry={products.reload}
          empty={{ icon: <Package />, title: 'No products match', description: 'Adjust filters or publish products from this catalogue.' }}
          pagination={{ page, pageSize: 20, total, onChange: setPage }}
        />
      </Card>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        locked={saving}
        size="lg"
        title={editing ? editing.name : 'Edit product'}
        description="Public description and restriction settings for the website catalogue. Restricted products can never be published."
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
            <Button loading={saving} onClick={() => void saveEdit()}>Save</Button>
          </>
        }
      >
        {editing && (
          <div className="space-y-4">
            <div>
              <p className="label mb-2">Product image</p>
              <ImageUpload
                value={editing.image_url}
                disabled={!canProductImage}
                aspect="aspect-square"
                className="max-w-[180px]"
                upload={async (file) => {
                  const result = await catalogService.uploadProductImage(editing.id, file)
                  setEditing({ ...editing, image_url: result.image_url })
                  await products.reload()
                  return result.image_url
                }}
                onRemove={async () => {
                  await catalogService.removeProductImage(editing.id)
                  setEditing({ ...editing, image_url: null })
                  await products.reload()
                }}
              />
              {!canProductImage && <p className="mt-1.5 text-xs text-zinc-500">Requires products.update to change the image.</p>}
            </div>
            <Textarea
              label="Public description"
              value={editForm.public_description}
              onChange={(e) => setEditForm((f) => ({ ...f, public_description: e.target.value }))}
            />
            <Input
              label="Sort order"
              type="number"
              min={0}
              max={10000}
              value={editForm.sort_order}
              onChange={(e) => setEditForm((f) => ({ ...f, sort_order: Number(e.target.value) || 0 }))}
            />
            <Switch
              checked={editForm.is_restricted}
              onChange={(checked) => setEditForm((f) => ({ ...f, is_restricted: checked }))}
              label="Restricted"
              description="Restricted products are never shown on the public website and cannot be published."
            />
            {editForm.is_restricted && (
              <Input
                label="Restriction note"
                value={editForm.restriction_note}
                onChange={(e) => setEditForm((f) => ({ ...f, restriction_note: e.target.value }))}
                hint="Internal note explaining why this product is restricted."
              />
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
