import { Check, Pencil, ScanBarcode, X } from 'lucide-react'
import { useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { FilterBar, SearchInput } from '@/components/data/Filters'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { inventoryService } from '@/services/inventory.service'
import type { BarcodeRow } from '@/types/inventory'

export function BarcodesTab() {
  const { can } = useAuth()
  const toast = useToast()
  const list = useListQuery()
  const canEdit = can('inventory.update') || can('products.update')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)

  const barcodes = useAsync(
    () => inventoryService.listBarcodes(list.params),
    [list.params.page, list.params.pageSize, list.params.search, list.params.branch_id],
  )

  const startEdit = (row: BarcodeRow) => {
    setEditingId(row.product_id)
    setDraft(row.barcode ?? '')
  }

  const save = async (row: BarcodeRow) => {
    setSaving(true)
    try {
      await inventoryService.updateBarcode(row.product_id, draft.trim() || null)
      toast.success('Barcode updated')
      setEditingId(null)
      await barcodes.reload()
    } catch (err) {
      toast.error('Could not update barcode', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const columns: Column<BarcodeRow>[] = [
    {
      key: 'product',
      header: 'Product',
      render: (r) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{r.product_name}</p>
          <p className="text-xs text-zinc-500">
            {r.sku}
            {r.brand ? ` · ${r.brand}` : ''}
            {r.volume_ml != null ? ` · ${r.volume_ml} ml` : ''}
          </p>
        </div>
      ),
    },
    { key: 'branch', header: 'Branch', hideOnMobile: true, render: (r) => `${r.branch_name} (${r.branch_code})` },
    { key: 'qty', header: 'Qty', align: 'right', hideOnMobile: true, render: (r) => formatNumber(r.quantity) },
    {
      key: 'barcode',
      header: 'Barcode',
      render: (r) =>
        editingId === r.product_id ? (
          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="min-w-[10rem]"
              aria-label={`Barcode for ${r.product_name}`}
            />
            <Button size="sm" variant="ghost" icon={<Check className="size-3.5" />} loading={saving} onClick={() => void save(r)} aria-label="Save" />
            <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => setEditingId(null)} aria-label="Cancel" />
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm">{r.barcode || '—'}</span>
            {canEdit && (
              <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => startEdit(r)} aria-label="Edit barcode" />
            )}
          </div>
        ),
    },
  ]

  return (
    <Card>
      <FilterBar>
        <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search barcode, product, SKU or brand" />
      </FilterBar>
      <DataTable
        columns={columns}
        rows={barcodes.data?.data}
        rowKey={(r) => `${r.product_id}-${r.branch_id}`}
        loading={barcodes.loading}
        error={barcodes.error}
        onRetry={barcodes.reload}
        empty={{ icon: <ScanBarcode />, title: 'No barcodes', description: 'Products with barcodes assigned appear here.' }}
        pagination={
          barcodes.data
            ? {
                page: barcodes.data.pagination.page,
                pageSize: barcodes.data.pagination.pageSize,
                total: barcodes.data.pagination.total,
                onChange: list.setPage,
              }
            : undefined
        }
      />
    </Card>
  )
}
