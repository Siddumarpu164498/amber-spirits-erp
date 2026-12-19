import { Building2 } from 'lucide-react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { Card } from '@/components/ui/Card'
import { useCanSeeCost } from '@/hooks/useCanSeeCost'
import { formatCurrency, formatNumber } from '@/lib/format'
import type { InventorySummaryBranch } from '@/types/inventory'

export function BranchesTab({
  branches,
  loading,
  error,
  onRetry,
}: {
  branches: InventorySummaryBranch[]
  loading: boolean
  error: unknown
  onRetry: () => void
}) {
  const seeCost = useCanSeeCost()
  const columns: Column<InventorySummaryBranch>[] = [
    {
      key: 'branch',
      header: 'Branch',
      render: (r) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{r.name}</p>
          <p className="text-xs text-zinc-500">{r.code}</p>
        </div>
      ),
    },
    { key: 'units', header: 'Units', align: 'right', render: (r) => formatNumber(r.units) },
    { key: 'cost', header: 'Cost value', align: 'right', hideOnMobile: true, render: (r) => formatCurrency(r.cost_value) },
    { key: 'retail', header: 'Retail value', align: 'right', hideOnMobile: true, render: (r) => formatCurrency(r.retail_value) },
    { key: 'low', header: 'Low / out', align: 'right', render: (r) => formatNumber(r.low_or_out) },
  ]

  return (
    <Card>
      <DataTable
        columns={seeCost ? columns : columns.filter((c) => c.key !== 'cost')}
        rows={branches}
        rowKey={(r) => r.id}
        loading={loading}
        error={error}
        onRetry={onRetry}
        empty={{ icon: <Building2 />, title: 'No branch stock', description: 'Branch summaries appear once inventory exists.' }}
      />
    </Card>
  )
}
