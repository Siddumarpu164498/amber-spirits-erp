import { Truck } from 'lucide-react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { Card } from '@/components/ui/Card'
import { useAsync } from '@/hooks/useAsync'
import { useCanSeeCost } from '@/hooks/useCanSeeCost'
import { useBranchParam } from '@/hooks/useListQuery'
import { formatCurrency, formatDateTime, formatNumber } from '@/lib/format'
import { inventoryService } from '@/services/inventory.service'
import type { SupplierStockRow } from '@/types/inventory'

export function SuppliersTab() {
  const seeCost = useCanSeeCost()
  const branch = useBranchParam()
  const query = useAsync(() => inventoryService.bySupplier(branch), [branch.branch_id])

  const columns: Column<SupplierStockRow>[] = [
    {
      key: 'supplier',
      header: 'Supplier',
      render: (r) => <span className="font-medium text-zinc-900 dark:text-white">{r.supplier_name}</span>,
    },
    {
      key: 'product',
      header: 'Product',
      render: (r) => (
        <div>
          <p className="font-medium">{r.product_name}</p>
          <p className="text-xs text-zinc-500">{r.sku}</p>
        </div>
      ),
    },
    { key: 'received', header: 'Received qty', align: 'right', render: (r) => formatNumber(r.received_quantity) },
    { key: 'value', header: 'Received value', align: 'right', hideOnMobile: true, render: (r) => formatCurrency(r.received_value) },
    { key: 'stock', header: 'Current stock', align: 'right', render: (r) => formatNumber(r.current_stock) },
    {
      key: 'last',
      header: 'Last received',
      hideOnMobile: true,
      render: (r) => (r.last_received ? formatDateTime(r.last_received) : '—'),
    },
  ]

  return (
    <Card>
      <DataTable
        columns={seeCost ? columns : columns.filter((c) => c.key !== 'value')}
        rows={query.data ?? []}
        rowKey={(r) => `${r.supplier_id}-${r.product_id}`}
        loading={query.loading}
        error={query.error}
        onRetry={query.reload}
        empty={{ icon: <Truck />, title: 'No supplier stock', description: 'Receipts from purchases will appear here by supplier.' }}
      />
    </Card>
  )
}
