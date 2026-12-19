import { AlertTriangle, Check, Pencil, Warehouse, X } from 'lucide-react'
import { useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { FilterBar, SearchInput } from '@/components/data/Filters'
import { toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useCanSeeCost } from '@/hooks/useCanSeeCost'
import { useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatCurrency, formatNumber } from '@/lib/format'
import { BOTTLE_SIZES_ML, formatBottleSize, PRODUCT_BRANDS, stockStatusLabel } from '@/lib/productCatalog'
import { catalogService } from '@/services/catalog.service'
import { inventoryService } from '@/services/inventory.service'
import type { InventoryItem, StockStatus } from '@/types/inventory'

export function StockTab({ forcedStatus, onUpdated }: { forcedStatus?: StockStatus; onUpdated?: () => void }) {
  const { can } = useAuth()
  const seeCost = useCanSeeCost()
  const toast = useToast()
  const [status, setStatus] = useState<StockStatus | ''>(forcedStatus ?? '')
  const [categoryId, setCategoryId] = useState('')
  const [brand, setBrand] = useState('')
  const [volumeMl, setVolumeMl] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [reorderDraft, setReorderDraft] = useState('')
  const [savingId, setSavingId] = useState<string | null>(null)
  const list = useListQuery([status, categoryId, brand, volumeMl, forcedStatus])
  const categories = useAsync(() => catalogService.categoryOptions(), [])
  const effectiveStatus = forcedStatus ?? (status || undefined)
  const canUpdate = can('inventory.update')

  const stock = useAsync(
    () =>
      inventoryService.list({
        ...list.params,
        status: effectiveStatus,
        category_id: categoryId || undefined,
        brand: brand || undefined,
        volume_ml: volumeMl ? Number(volumeMl) : undefined,
      }),
    [
      list.params.page,
      list.params.pageSize,
      list.params.search,
      list.params.branch_id,
      effectiveStatus,
      categoryId,
      brand,
      volumeMl,
    ],
  )

  const startEdit = (row: InventoryItem) => {
    setEditingId(row.id)
    setReorderDraft(String(row.reorder_level))
  }

  const saveReorder = async (row: InventoryItem) => {
    const value = Number(reorderDraft)
    if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) {
      toast.error('Invalid reorder level', 'Enter a whole number of 0 or more.')
      return
    }
    setSavingId(row.id)
    try {
      await inventoryService.updateSettings(row.id, {
        reorder_level: value,
        shelf_location: row.shelf_location,
      })
      toast.success('Minimum stock level updated')
      setEditingId(null)
      await stock.reload()
      onUpdated?.()
    } catch (err) {
      toast.error('Could not update', errorMessage(err))
    } finally {
      setSavingId(null)
    }
  }

  const columns: Column<InventoryItem>[] = [
    {
      key: 'product',
      header: 'Product',
      render: (r) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{r.product_name}</p>
          <p className="text-xs text-zinc-500">
            {r.sku}
            {r.brand ? ` · ${r.brand}` : ''}
            {r.volume_ml != null ? ` · ${formatBottleSize(r.volume_ml)}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'brand',
      header: 'Brand',
      hideOnMobile: true,
      render: (r) => (r.brand ? <Badge tone="wine">{r.brand}</Badge> : <span className="text-zinc-400">—</span>),
    },
    {
      key: 'size',
      header: 'Size',
      hideOnMobile: true,
      render: (r) => formatBottleSize(r.volume_ml),
    },
    { key: 'branch', header: 'Branch', hideOnMobile: true, render: (r) => `${r.branch_name} (${r.branch_code})` },
    { key: 'opening', header: 'Opening', align: 'right', hideOnMobile: true, render: (r) => formatNumber(r.opening) },
    { key: 'received', header: 'Received', align: 'right', hideOnMobile: true, render: (r) => formatNumber(r.received) },
    { key: 'sold', header: 'Sold', align: 'right', hideOnMobile: true, render: (r) => formatNumber(r.sold) },
    { key: 'damaged', header: 'Damaged', align: 'right', hideOnMobile: true, render: (r) => formatNumber(r.damaged) },
    {
      key: 'qty',
      header: 'Current',
      align: 'right',
      render: (r) => <span className="font-semibold tabular-nums">{formatNumber(r.quantity)}</span>,
    },
    {
      key: 'reorder',
      header: 'Min level',
      align: 'right',
      hideOnMobile: true,
      render: (r) =>
        editingId === r.id ? (
          <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            <Input
              type="number"
              min={0}
              className="w-20 text-right"
              value={reorderDraft}
              onChange={(e) => setReorderDraft(e.target.value)}
              aria-label={`Minimum stock for ${r.product_name}`}
            />
            <Button size="sm" variant="ghost" icon={<Check className="size-3.5" />} loading={savingId === r.id} onClick={() => void saveReorder(r)} aria-label="Save" />
            <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => setEditingId(null)} aria-label="Cancel" />
          </div>
        ) : (
          <div className="flex items-center justify-end gap-1">
            <span>{formatNumber(r.reorder_level)}</span>
            {canUpdate && (
              <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => startEdit(r)} aria-label="Edit minimum stock" />
            )}
          </div>
        ),
    },
    { key: 'cost', header: 'Cost value', align: 'right', hideOnMobile: true, render: (r) => formatCurrency(r.cost_value) },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <Badge tone={toneFor(r.stock_status === 'out' ? 'out_of_stock' : r.stock_status)} dot>
          {stockStatusLabel(r.stock_status)}
        </Badge>
      ),
    },
  ]

  return (
    <Card>
      <FilterBar
        actions={
          <>
          <ImportButton type="stock" title="stock" />
          <ExportMenu
            meta={{
              title: forcedStatus === 'low' ? 'Low stock' : forcedStatus === 'out' ? 'Out of stock' : 'Stock levels',
              filename: forcedStatus ? `${forcedStatus}-stock` : 'stock-levels',
            }}
            columns={[
              { key: 'sku', header: 'SKU', value: (r) => r.sku },
              { key: 'name', header: 'Product', value: (r) => r.product_name },
              { key: 'brand', header: 'Brand', value: (r) => r.brand ?? '' },
              { key: 'size', header: 'Bottle size', value: (r) => r.volume_ml ?? '' },
              { key: 'branch', header: 'Branch', value: (r) => r.branch_name },
              { key: 'opening', header: 'Opening', value: (r) => r.opening },
              { key: 'received', header: 'Received', value: (r) => r.received },
              { key: 'sold', header: 'Sold', value: (r) => r.sold },
              { key: 'damaged', header: 'Damaged', value: (r) => r.damaged },
              { key: 'qty', header: 'Current', value: (r) => r.quantity },
              { key: 'reorder', header: 'Min level', value: (r) => r.reorder_level },
              ...(seeCost ? [{ key: 'cost', header: 'Cost value', value: (r: InventoryItem) => r.cost_value ?? '' }] : []),
              { key: 'status', header: 'Status', value: (r) => r.stock_status },
            ]}
            load={async () => {
              const all = await inventoryService.list({
                page: 1,
                pageSize: 5000,
                search: list.debouncedSearch || undefined,
                status: effectiveStatus,
                category_id: categoryId || undefined,
                brand: brand || undefined,
                volume_ml: volumeMl ? Number(volumeMl) : undefined,
                ...list.branch,
              })
              return all.data
            }}
          />
          </>
        }
      >
        <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search product, SKU or barcode" />
        {!forcedStatus && (
          <Select aria-label="Stock status" value={status} onChange={(e) => setStatus(e.target.value as StockStatus | '')} wrapperClassName="sm:w-40">
            <option value="">All statuses</option>
            <option value="in_stock">In Stock</option>
            <option value="low">Low Stock</option>
            <option value="out">Out of Stock</option>
          </Select>
        )}
        <Select aria-label="Brand" value={brand} onChange={(e) => setBrand(e.target.value)} wrapperClassName="sm:w-40">
          <option value="">All brands</option>
          {PRODUCT_BRANDS.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </Select>
        <Select aria-label="Bottle size" value={volumeMl} onChange={(e) => setVolumeMl(e.target.value)} wrapperClassName="sm:w-36">
          <option value="">All sizes</option>
          {BOTTLE_SIZES_ML.map((size) => (
            <option key={size} value={size}>
              {formatBottleSize(size)}
            </option>
          ))}
        </Select>
        <Select aria-label="Category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} wrapperClassName="sm:w-48">
          <option value="">All categories</option>
          {(categories.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </FilterBar>

      {forcedStatus && (
        <p className="border-b border-zinc-100 px-4 py-3 text-sm text-amber-700 dark:border-white/5 dark:text-amber-300">
          {forcedStatus === 'out'
            ? 'Showing out-of-stock lines. Restock via purchases, transfers or adjustments.'
            : 'Showing items at or below minimum stock level (quantity still above zero).'}
        </p>
      )}

      <DataTable
        columns={seeCost ? columns : columns.filter((c) => c.key !== 'cost')}
        rows={stock.data?.data}
        rowKey={(r) => r.id}
        loading={stock.loading}
        error={stock.error}
        onRetry={stock.reload}
        empty={{
          icon: forcedStatus ? <AlertTriangle /> : <Warehouse />,
          title: forcedStatus === 'out' ? 'Nothing out of stock' : forcedStatus === 'low' ? 'No low-stock items' : 'No stock rows',
          description: forcedStatus
            ? 'Everything looks healthy for the current filters.'
            : 'Assign products to branches to see stock here.',
        }}
        pagination={
          stock.data
            ? {
                page: stock.data.pagination.page,
                pageSize: stock.data.pagination.pageSize,
                total: stock.data.pagination.total,
                onChange: list.setPage,
              }
            : undefined
        }
      />
    </Card>
  )
}
