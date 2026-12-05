import { AlertTriangle, Bell } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DataTable, type Column } from '@/components/data/DataTable'
import { FilterBar } from '@/components/data/Filters'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatDateTime, formatNumber } from '@/lib/format'
import { inventoryService } from '@/services/inventory.service'
import type { AlertStatus, StockAlert, StockStatus } from '@/types/inventory'
import { StockTab } from './StockTab'

export function AlertsTab({ onDone }: { onDone: () => void }) {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [status, setStatus] = useState<AlertStatus | ''>('')
  const list = useListQuery([status])
  const [searchParams] = useSearchParams()
  const [lowView, setLowView] = useState<StockStatus>(searchParams.get('stockStatus') === 'out' ? 'out' : 'low')

  const alerts = useAsync(
    () => inventoryService.listAlerts({ ...list.params, status: status || undefined }),
    [list.params.page, list.params.pageSize, list.params.branch_id, status],
  )

  const acknowledge = async (alert: StockAlert) => {
    const ok = await confirm({
      title: 'Acknowledge alert?',
      message: `${alert.product_name} at ${alert.branch_name} will be marked acknowledged.`,
      confirmLabel: 'Acknowledge',
    })
    if (!ok) return
    try {
      await inventoryService.acknowledgeAlert(alert.id)
      toast.success('Alert acknowledged')
      await alerts.reload()
      onDone()
    } catch (err) {
      toast.error('Could not acknowledge', errorMessage(err))
    }
  }

  const resolve = async (alert: StockAlert) => {
    const ok = await confirm({
      title: 'Resolve alert?',
      message: `${alert.product_name} will be marked resolved and leave the active list.`,
      confirmLabel: 'Resolve',
    })
    if (!ok) return
    try {
      await inventoryService.resolveAlert(alert.id)
      toast.success('Alert resolved')
      await alerts.reload()
      onDone()
    } catch (err) {
      toast.error('Could not resolve', errorMessage(err))
    }
  }

  const columns: Column<StockAlert>[] = [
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
    { key: 'branch', header: 'Branch', hideOnMobile: true, render: (r) => `${r.branch_name} (${r.branch_code})` },
    {
      key: 'type',
      header: 'Alert',
      render: (r) => (
        <Badge tone={toneFor(r.alert_type === 'out_of_stock' ? 'out_of_stock' : 'low')} dot>
          {humanize(r.alert_type)}
        </Badge>
      ),
    },
    { key: 'qty', header: 'Qty', align: 'right', render: (r) => formatNumber(r.quantity) },
    { key: 'reorder', header: 'Reorder', align: 'right', hideOnMobile: true, render: (r) => formatNumber(r.reorder_level) },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <Badge tone={toneFor(r.status)} dot>
          {humanize(r.status)}
        </Badge>
      ),
    },
    {
      key: 'when',
      header: 'Created',
      hideOnMobile: true,
      render: (r) => formatDateTime(r.created_at),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) =>
        can('inventory.update') && r.status !== 'resolved' ? (
          <div className="flex justify-end gap-1">
            {r.status === 'open' && (
              <Button size="sm" variant="outline" onClick={() => void acknowledge(r)}>
                Ack
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => void resolve(r)}>
              Resolve
            </Button>
          </div>
        ) : (
          <span className="text-xs text-zinc-400">{r.acknowledged_by_name ?? '—'}</span>
        ),
    },
  ]

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Stock alerts" description="Open and acknowledged low / out-of-stock alerts from the inventory scanner." />
        <FilterBar>
          <Select aria-label="Alert status" value={status} onChange={(e) => setStatus(e.target.value as AlertStatus | '')} wrapperClassName="sm:w-44">
            <option value="">Open + acknowledged</option>
            <option value="open">Open</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="resolved">Resolved</option>
          </Select>
        </FilterBar>
        <DataTable
          columns={columns}
          rows={alerts.data?.data}
          rowKey={(r) => r.id}
          loading={alerts.loading}
          error={alerts.error}
          onRetry={alerts.reload}
          empty={{ icon: <Bell />, title: 'No alerts', description: 'Low and out-of-stock alerts will appear here automatically.' }}
          pagination={
            alerts.data
              ? {
                  page: alerts.data.pagination.page,
                  pageSize: alerts.data.pagination.pageSize,
                  total: alerts.data.pagination.total,
                  onChange: list.setPage,
                }
              : undefined
          }
        />
      </Card>

      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Live low / out stock</h3>
          <Button size="sm" variant={lowView === 'low' ? 'primary' : 'outline'} icon={<AlertTriangle className="size-3.5" />} onClick={() => setLowView('low')}>
            Low
          </Button>
          <Button size="sm" variant={lowView === 'out' ? 'primary' : 'outline'} onClick={() => setLowView('out')}>
            Out
          </Button>
        </div>
        <StockTab forcedStatus={lowView} onUpdated={onDone} />
      </div>
    </div>
  )
}
