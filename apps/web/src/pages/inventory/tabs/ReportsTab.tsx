import { ChartColumn, FileSpreadsheet } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { DataTable, type Column } from '@/components/data/DataTable'
import { DateRangeFilter, FilterBar, rangeParams, type DateRangeValue } from '@/components/data/Filters'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { EmptyState, ErrorState } from '@/components/ui/Feedback'
import { useSession } from '@/context/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { inventoryService } from '@/services/inventory.service'
import type { OpeningClosingRow } from '@/types/inventory'

export function ReportsTab() {
  const session = useSession()
  const branchParam = useBranchParam()
  const [branchId, setBranchId] = useState(branchParam.branch_id ?? session.branches[0]?.id ?? '')
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_month' })
  const [runKey, setRunKey] = useState(0)

  const report = useAsync(
    () => {
      if (!branchId) return Promise.resolve(null)
      return inventoryService.openingClosing({
        branch_id: branchId,
        ...rangeParams(range),
      })
    },
    [branchId, range.range, range.from, range.to, runKey],
    !!branchId,
  )

  const columns: Column<OpeningClosingRow>[] = [
    {
      key: 'product',
      header: 'Product',
      render: (r) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{r.product_name}</p>
          <p className="text-xs text-zinc-500">
            {r.sku}
            {r.barcode ? ` · ${r.barcode}` : ''}
          </p>
        </div>
      ),
    },
    { key: 'opening', header: 'Opening', align: 'right', render: (r) => formatNumber(r.opening) },
    { key: 'inward', header: 'Inward', align: 'right', render: (r) => formatNumber(r.inward) },
    { key: 'outward', header: 'Outward', align: 'right', render: (r) => formatNumber(r.outward) },
    { key: 'closing', header: 'Closing', align: 'right', render: (r) => formatNumber(r.closing) },
  ]

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Link to="/reports" className="inline-flex items-center gap-1.5 font-medium text-wine-700 hover:underline dark:text-wine-300">
            <ChartColumn className="size-4" />
            Open Reports module
          </Link>
          <span className="text-zinc-300 dark:text-zinc-600">·</span>
          <Link to="/excel" className="inline-flex items-center gap-1.5 font-medium text-wine-700 hover:underline dark:text-wine-300">
            <FileSpreadsheet className="size-4" />
            Excel import / reconciliation
          </Link>
        </div>
      </Card>

      <Card>
        <CardHeader title="Opening / closing stock" description="Period stock bridge for a branch. Requires a specific branch." />
        <FilterBar
          actions={
            <Button onClick={() => setRunKey((k) => k + 1)} disabled={!branchId}>
              Refresh
            </Button>
          }
        >
          <Select aria-label="Branch" value={branchId} onChange={(e) => setBranchId(e.target.value)} wrapperClassName="sm:w-56">
            <option value="">Select branch</option>
            {session.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.code})
              </option>
            ))}
          </Select>
          <DateRangeFilter value={range} onChange={setRange} />
        </FilterBar>

        {!branchId ? (
          <EmptyState icon={<ChartColumn />} title="Choose a branch" description="Opening/closing requires a single branch." />
        ) : report.error && !report.data ? (
          <ErrorState message={errorMessage(report.error)} onRetry={report.reload} />
        ) : (
          <>
            {report.data?.meta && (
              <p className="border-b border-zinc-100 px-4 py-2 text-xs text-zinc-500 dark:border-white/5">
                {report.data.meta.from} → {report.data.meta.to}
              </p>
            )}
            <DataTable
              columns={columns}
              rows={report.data?.data}
              rowKey={(r) => r.product_id}
              loading={report.loading}
              empty={{ icon: <ChartColumn />, title: 'No movement in range', description: 'No opening, inward or outward activity for this period.' }}
            />
          </>
        )}
      </Card>
    </div>
  )
}
