import {
  AlertTriangle,
  LayoutGrid,
  List,
  MoreVertical,
  Package,
  PackageX,
  Pencil,
  Plus,
  Power,
  Tags,
  Trash2,
  Warehouse,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { DataTable, type Column, type SortState } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { FilterBar, SearchInput } from '@/components/data/Filters'
import { humanize, MiniStat, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton, statusTone } from '@/components/ui/Feedback'
import { Dropdown, MenuItem, Pagination } from '@/components/ui/Misc'
import { useAuth } from '@/context/AuthContext'
import { useCanSeeCost } from '@/hooks/useCanSeeCost'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { cn, formatCurrency, formatNumber } from '@/lib/format'
import {
  BOTTLE_SIZES_ML,
  formatBottleSize,
  PRODUCT_BRANDS,
  stockStatusLabel,
} from '@/lib/productCatalog'
import { catalogService } from '@/services/catalog.service'
import type { Product, ProductDetail, ProductSortKey, ProductStatus, ProductStockStatus, ProductType } from '@/types/catalog'
import { PRODUCT_TYPES } from '@/types/catalog'
import { ProductDetailDrawer } from './ProductDetailDrawer'
import { ProductFormModal } from './ProductFormModal'

type ViewMode = 'table' | 'grid'

export function ProductsPage() {
  const { can } = useAuth()
  const seeCost = useCanSeeCost()
  const toast = useToast()
  const confirm = useConfirm()

  const [view, setView] = useState<ViewMode>('table')
  const [categoryId, setCategoryId] = useState('')
  const [productType, setProductType] = useState<ProductType | ''>('')
  const [status, setStatus] = useState<ProductStatus | ''>('')
  const [brand, setBrand] = useState('')
  const [volumeMl, setVolumeMl] = useState('')
  const [stockStatus, setStockStatus] = useState<ProductStockStatus | ''>('')
  const [mrpMin, setMrpMin] = useState('')
  const [mrpMax, setMrpMax] = useState('')
  const [sort, setSort] = useState<SortState>({ key: 'brand', dir: 'asc' })
  const list = useListQuery([categoryId, productType, status, brand, volumeMl, stockStatus, mrpMin, mrpMax, sort.key, sort.dir])

  const categories = useAsync(() => catalogService.categoryOptions(), [])
  const summary = useAsync(
    () =>
      catalogService.productSummary({
        ...list.branch,
        brand: brand || undefined,
      }),
    [list.params.branch_id, brand],
  )
  const products = useAsync(
    () =>
      catalogService.listProducts({
        ...list.params,
        category_id: categoryId || undefined,
        product_type: productType || undefined,
        status: status || undefined,
        brand: brand || undefined,
        volume_ml: volumeMl ? Number(volumeMl) : undefined,
        stock_status: stockStatus || undefined,
        mrp_min: mrpMin ? Number(mrpMin) : undefined,
        mrp_max: mrpMax ? Number(mrpMax) : undefined,
        sort: (sort.key as ProductSortKey) || 'brand',
        dir: sort.dir,
      }),
    [
      list.params.page,
      list.params.pageSize,
      list.params.search,
      list.params.branch_id,
      categoryId,
      productType,
      status,
      brand,
      volumeMl,
      stockStatus,
      mrpMin,
      mrpMax,
      sort.key,
      sort.dir,
    ],
  )

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Product | ProductDetail | null>(null)
  const [variantParentId, setVariantParentId] = useState<string | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)

  const canCreate = can('products.create')
  const canUpdate = can('products.update')
  const canDelete = can('products.delete')

  const rows = products.data?.data ?? null
  const pagination = products.data?.pagination
  const totals = summary.data

  const hasFilters = !!(list.debouncedSearch || categoryId || productType || status || brand || volumeMl || stockStatus || mrpMin || mrpMax)

  const clearFilters = () => {
    list.setSearch('')
    setCategoryId('')
    setProductType('')
    setStatus('')
    setBrand('')
    setVolumeMl('')
    setStockStatus('')
    setMrpMin('')
    setMrpMax('')
  }

  const openCreate = (parentId?: string | null) => {
    setEditing(null)
    setVariantParentId(parentId ?? null)
    setFormOpen(true)
  }

  const openEdit = (product: Product | ProductDetail) => {
    setEditing(product)
    setVariantParentId(null)
    setFormOpen(true)
  }

  const afterChange = async () => {
    await Promise.all([products.reload(), summary.reload()])
  }

  const setActive = async (product: Product, is_active: boolean) => {
    const ok = await confirm({
      title: `${is_active ? 'Activate' : 'Deactivate'} ${product.name}?`,
      message: is_active
        ? 'This product will appear in catalogues and POS lookups again.'
        : 'Historical sales and stock are kept. The product will be hidden from new sales until reactivated.',
      confirmLabel: is_active ? 'Activate' : 'Deactivate',
      danger: !is_active,
    })
    if (!ok) return
    try {
      await catalogService.setProductStatus(product.id, is_active)
      toast.success(`${product.name} is now ${is_active ? 'active' : 'inactive'}`)
      await afterChange()
    } catch (err) {
      toast.error('Could not update status', errorMessage(err))
    }
  }

  const remove = async (product: Product) => {
    const ok = await confirm({
      title: `Delete ${product.name}?`,
      message: 'Products with sales, purchase or stock history cannot be deleted — deactivate them instead.',
      confirmLabel: 'Delete product',
      danger: true,
    })
    if (!ok) return
    try {
      await catalogService.deleteProduct(product.id)
      toast.success('Product deleted')
      if (detailId === product.id) setDetailId(null)
      await afterChange()
    } catch (err) {
      toast.error('Could not delete product', errorMessage(err))
    }
  }

  const columns: Column<Product>[] = useMemo(
    () => [
      {
        key: 'name',
        header: 'Product',
        sortKey: 'name',
        render: (p) => (
          <div className="flex min-w-0 items-center gap-3">
            {p.image_url ? (
              <img src={p.image_url} alt="" className="shrink-0 size-10 rounded-xl object-cover" />
            ) : (
              <span className="shrink-0 flex size-10 items-center justify-center rounded-xl bg-wine-50 text-wine-700 dark:bg-wine-500/10">
                <Package className="size-4" />
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate font-medium text-zinc-900 dark:text-white">{p.name}</p>
              <p className="truncate text-xs text-zinc-500">{p.sku}</p>
            </div>
          </div>
        ),
      },
      {
        key: 'brand',
        header: 'Brand',
        sortKey: 'brand',
        render: (p) =>
          p.brand ? (
            <Badge tone="wine">{p.brand}</Badge>
          ) : (
            <span className="text-zinc-400">—</span>
          ),
      },
      {
        key: 'volume',
        header: 'Bottle size',
        sortKey: 'volume_ml',
        render: (p) => formatBottleSize(p.volume_ml),
      },
      {
        key: 'opening',
        header: 'Opening',
        align: 'right',
        hideOnMobile: true,
        render: (p) => formatNumber(p.opening_stock ?? 0),
      },
      {
        key: 'received',
        header: 'Received',
        align: 'right',
        hideOnMobile: true,
        render: (p) => formatNumber(p.received_stock ?? 0),
      },
      {
        key: 'sold',
        header: 'Sold',
        align: 'right',
        hideOnMobile: true,
        render: (p) => formatNumber(p.sold_stock ?? 0),
      },
      {
        key: 'damaged',
        header: 'Damaged',
        align: 'right',
        hideOnMobile: true,
        render: (p) => formatNumber(p.damaged_stock ?? 0),
      },
      {
        key: 'stock',
        header: 'Current',
        sortKey: 'stock',
        align: 'right',
        render: (p) => <span className="font-semibold tabular-nums">{formatNumber(p.stock_quantity)}</span>,
      },
      {
        key: 'min',
        header: 'Min',
        align: 'right',
        hideOnMobile: true,
        render: (p) => formatNumber(p.reorder_level ?? 0),
      },
      {
        key: 'price',
        header: 'Selling',
        sortKey: 'selling_price',
        align: 'right',
        render: (p) => formatCurrency(p.selling_price),
      },
      {
        key: 'stock_status',
        header: 'Stock status',
        sortKey: 'stock_status',
        render: (p) => (
          <Badge tone={toneFor(p.stock_status === 'out' ? 'out_of_stock' : p.stock_status ?? 'out')} dot>
            {stockStatusLabel(p.stock_status ?? 'out')}
          </Badge>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        hideOnMobile: true,
        render: (p) => (
          <Badge tone={statusTone(p.is_active ? 'active' : 'inactive')} dot>
            {p.is_active ? 'Active' : 'Inactive'}
          </Badge>
        ),
      },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (p) =>
          (canUpdate || canDelete) && (
            <Dropdown
              className="w-48"
              trigger={({ toggle }) => (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    toggle()
                  }}
                  className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/5"
                  aria-label="Product actions"
                >
                  <MoreVertical className="size-4" />
                </button>
              )}
            >
              {(close) => (
                <div className="py-1.5">
                  {canUpdate && (
                    <MenuItem
                      icon={<Pencil />}
                      onClick={() => {
                        close()
                        openEdit(p)
                      }}
                    >
                      Edit
                    </MenuItem>
                  )}
                  {canUpdate && p.is_active && (
                    <MenuItem
                      icon={<Power />}
                      onClick={() => {
                        close()
                        void setActive(p, false)
                      }}
                    >
                      Deactivate
                    </MenuItem>
                  )}
                  {canUpdate && !p.is_active && (
                    <MenuItem
                      icon={<Power />}
                      onClick={() => {
                        close()
                        void setActive(p, true)
                      }}
                    >
                      Activate
                    </MenuItem>
                  )}
                  {canDelete && (
                    <>
                      <div className="my-1 h-px bg-zinc-100 dark:bg-white/5" />
                      <MenuItem
                        icon={<Trash2 />}
                        danger
                        onClick={() => {
                          close()
                          void remove(p)
                        }}
                      >
                        Delete
                      </MenuItem>
                    </>
                  )}
                </div>
              )}
            </Dropdown>
          ),
      },
    ],
    [canUpdate, canDelete],
  )

  return (
    <>
      <PageHeader
        title="Product Management"
        description="Manage Amber Spirits brands, bottle sizes, pricing and live stock across branches."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ImportButton type="products" title="products" />
            <ExportMenu
              meta={{ title: 'Products', filename: 'products' }}
              columns={[
                { key: 'sku', header: 'SKU', value: (r) => r.sku },
                { key: 'name', header: 'Name', value: (r) => r.name },
                { key: 'brand', header: 'Brand', value: (r) => r.brand ?? '' },
                { key: 'volume', header: 'Bottle size ML', value: (r) => r.volume_ml ?? '' },
                { key: 'opening', header: 'Opening', value: (r) => r.opening_stock ?? 0 },
                { key: 'received', header: 'Received', value: (r) => r.received_stock ?? 0 },
                { key: 'sold', header: 'Sold', value: (r) => r.sold_stock ?? 0 },
                { key: 'damaged', header: 'Damaged', value: (r) => r.damaged_stock ?? 0 },
                { key: 'stock', header: 'Current', value: (r) => r.stock_quantity },
                { key: 'min', header: 'Min level', value: (r) => r.reorder_level ?? 0 },
                { key: 'stock_status', header: 'Stock status', value: (r) => r.stock_status },
                ...(seeCost ? [{ key: 'cost', header: 'Purchase', value: (r: Product) => r.cost_price ?? '' }] : []),
                { key: 'selling', header: 'Selling', value: (r) => r.selling_price },
                { key: 'status', header: 'Status', value: (r) => (r.is_active ? 'active' : 'inactive') },
              ]}
              load={async () => {
                const all = await catalogService.listProducts({
                  page: 1,
                  pageSize: 5000,
                  search: list.debouncedSearch || undefined,
                  category_id: categoryId || undefined,
                  product_type: productType || undefined,
                  status: status || undefined,
                  brand: brand || undefined,
                  volume_ml: volumeMl ? Number(volumeMl) : undefined,
                  stock_status: stockStatus || undefined,
                  mrp_min: mrpMin ? Number(mrpMin) : undefined,
                  mrp_max: mrpMax ? Number(mrpMax) : undefined,
                  sort: (sort.key as ProductSortKey) || 'brand',
                  dir: sort.dir,
                  ...list.branch,
                })
                return all.data
              }}
            />
            {canCreate && (
              <Button icon={<Plus className="size-4" />} onClick={() => openCreate()}>
                Add product
              </Button>
            )}
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {PRODUCT_BRANDS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setBrand((current) => (current === item ? '' : item))}
            className={cn(
              'rounded-full border px-3 py-1.5 text-xs font-semibold tracking-wide transition',
              brand === item
                ? 'border-wine-700 bg-wine-700 text-zinc-950'
                : 'border-zinc-200 bg-white text-zinc-700 hover:border-wine-300 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-200',
            )}
          >
            {item}
          </button>
        ))}
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <MiniStat
          label="Total products"
          value={formatNumber(totals?.total_products)}
          icon={<Package />}
          loading={summary.loading && !totals}
        />
        <MiniStat
          label="Total brands"
          value={formatNumber(totals?.total_brands)}
          icon={<Tags />}
          tone="violet"
          loading={summary.loading && !totals}
        />
        <MiniStat
          label="Total stock"
          value={formatNumber(totals?.total_stock)}
          icon={<Warehouse />}
          tone="sky"
          loading={summary.loading && !totals}
        />
        <MiniStat
          label="Low stock"
          value={formatNumber(totals?.low_stock_products)}
          icon={<AlertTriangle />}
          tone="amber"
          loading={summary.loading && !totals}
        />
        <MiniStat
          label="Out of stock"
          value={formatNumber(totals?.out_of_stock_products)}
          icon={<PackageX />}
          tone="red"
          loading={summary.loading && !totals}
        />
      </div>

      <Card>
        <FilterBar
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {hasFilters && (
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  View all
                </Button>
              )}
              <div className="flex items-center gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
                <button
                  type="button"
                  aria-label="Table view"
                  onClick={() => setView('table')}
                  className={cn('rounded-lg p-2', view === 'table' ? 'bg-white shadow-sm dark:bg-zinc-700' : 'text-zinc-500')}
                >
                  <List className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label="Grid view"
                  onClick={() => setView('grid')}
                  className={cn('rounded-lg p-2', view === 'grid' ? 'bg-white shadow-sm dark:bg-zinc-700' : 'text-zinc-500')}
                >
                  <LayoutGrid className="size-4" />
                </button>
              </div>
            </div>
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search name, SKU, barcode or brand" />
          <Select aria-label="Filter by brand" value={brand} onChange={(e) => setBrand(e.target.value)} wrapperClassName="sm:w-40">
            <option value="">All brands</option>
            {PRODUCT_BRANDS.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by bottle size"
            value={volumeMl}
            onChange={(e) => setVolumeMl(e.target.value)}
            wrapperClassName="sm:w-36"
          >
            <option value="">All sizes</option>
            {BOTTLE_SIZES_ML.map((size) => (
              <option key={size} value={size}>
                {formatBottleSize(size)}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by stock status"
            value={stockStatus}
            onChange={(e) => setStockStatus(e.target.value as ProductStockStatus | '')}
            wrapperClassName="sm:w-40"
          >
            <option value="">All stock</option>
            <option value="in_stock">In Stock</option>
            <option value="low">Low Stock</option>
            <option value="out">Out of Stock</option>
          </Select>
          <Input
            aria-label="MRP min"
            type="number"
            min={0}
            placeholder="MRP min"
            value={mrpMin}
            onChange={(e) => setMrpMin(e.target.value)}
            wrapperClassName="sm:w-28"
          />
          <Input
            aria-label="MRP max"
            type="number"
            min={0}
            placeholder="MRP max"
            value={mrpMax}
            onChange={(e) => setMrpMax(e.target.value)}
            wrapperClassName="sm:w-28"
          />
          <Select
            aria-label="Filter by category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            wrapperClassName="sm:w-44"
          >
            <option value="">All categories</option>
            {(categories.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by type"
            value={productType}
            onChange={(e) => setProductType(e.target.value as ProductType | '')}
            wrapperClassName="sm:w-40"
          >
            <option value="">All types</option>
            {PRODUCT_TYPES.map((type) => (
              <option key={type} value={type}>
                {humanize(type)}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => setStatus(e.target.value as ProductStatus | '')}
            wrapperClassName="sm:w-36"
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </Select>
        </FilterBar>

        {products.error && !rows ? (
          <ErrorState message={errorMessage(products.error)} onRetry={products.reload} />
        ) : view === 'table' ? (
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => r.id}
            loading={products.loading}
            error={products.error}
            onRetry={products.reload}
            sort={sort}
            onSort={setSort}
            onRowClick={(r) => setDetailId(r.id)}
            empty={{
              icon: <Package />,
              title: hasFilters ? 'No products match' : 'No products yet',
              description: canCreate
                ? 'Add a brand bottle size to start managing stock.'
                : 'Ask an admin to add products.',
              action: canCreate && !hasFilters && (
                <Button icon={<Plus className="size-4" />} onClick={() => openCreate()}>
                  Add product
                </Button>
              ),
            }}
            pagination={
              pagination
                ? { page: pagination.page, pageSize: pagination.pageSize, total: pagination.total, onChange: list.setPage }
                : undefined
            }
          />
        ) : products.loading && !rows ? (
          <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-48 w-full rounded-2xl" />
            ))}
          </div>
        ) : !rows?.length ? (
          <EmptyState
            icon={<Package />}
            title="No products match"
            description="Try clearing filters or add a new product."
            action={canCreate && <Button icon={<Plus className="size-4" />} onClick={() => openCreate()}>Add product</Button>}
          />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3">
              {rows.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setDetailId(p.id)}
                  className={cn(
                    'surface flex flex-col overflow-hidden text-left transition hover:-translate-y-0.5 hover:shadow-lg',
                    !p.is_active && 'opacity-80',
                  )}
                >
                  <div className="relative aspect-[16/10] bg-zinc-100 dark:bg-zinc-800">
                    {p.image_url ? (
                      <img src={p.image_url} alt="" className="size-full object-cover" />
                    ) : (
                      <div className="flex size-full items-center justify-center text-zinc-400">
                        <Package className="size-10" />
                      </div>
                    )}
                    <Badge
                      tone={toneFor(p.stock_status === 'out' ? 'out_of_stock' : p.stock_status ?? 'out')}
                      className="absolute top-3 left-3"
                      dot
                    >
                      {stockStatusLabel(p.stock_status ?? 'out')}
                    </Badge>
                  </div>
                  <div className="flex flex-1 flex-col gap-1 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      {p.brand && <Badge tone="wine">{p.brand}</Badge>}
                      {p.volume_ml != null && <Badge tone="neutral">{formatBottleSize(p.volume_ml)}</Badge>}
                    </div>
                    <h3 className="truncate font-semibold text-zinc-900 dark:text-white">{p.name}</h3>
                    <p className="text-xs text-zinc-500">{p.sku}</p>
                    <div className="mt-auto flex items-end justify-between pt-3">
                      <p className="text-lg font-bold text-zinc-900 dark:text-white">{formatCurrency(p.selling_price)}</p>
                      <p className="text-xs text-zinc-500">{formatNumber(p.stock_quantity)} current</p>
                    </div>
                  </div>
                </button>
              ))}
            </div>
            {pagination && (
              <Pagination
                page={pagination.page}
                pageSize={pagination.pageSize}
                total={pagination.total}
                onChange={list.setPage}
              />
            )}
          </>
        )}
      </Card>

      <ProductFormModal
        open={formOpen}
        product={editing}
        defaultParentId={variantParentId}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved, pendingImage) => {
          setFormOpen(false)
          if (pendingImage) {
            try {
              await catalogService.uploadProductImage(saved.id, pendingImage)
            } catch (err) {
              toast.error('Product saved, but image upload failed', errorMessage(err))
            }
          }
          toast.success(editing ? 'Product updated' : 'Product created', saved.name)
          setDetailId(saved.id)
          await afterChange()
        }}
      />

      <ProductDetailDrawer
        productId={detailId}
        onClose={() => setDetailId(null)}
        onEdit={(p) => {
          openEdit(p)
        }}
        onAddVariant={(p) => openCreate(p.id)}
        onChanged={() => void afterChange()}
      />
    </>
  )
}
