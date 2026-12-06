import { CheckCircle2, PackageCheck, Plus, Truck, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { DateRangeFilter, FilterBar, rangeParams, SearchInput, describeRange, type DateRangeValue } from '@/components/data/Filters'
import { MiniStat } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader, PageHeader } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { formatDate, formatNumber } from '@/lib/format'
import { depotSupplyService } from '@/services/depot-supply.service'
import type { DepotDispatch, DepotDispatchDetail, DispatchStatus } from '@/types/depot-supply'
import { DISPATCH_STATUSES, DISPATCH_STATUS_LABELS } from '@/types/depot-supply'
import { DispatchDetailModal } from './DispatchDetailModal'
import { DispatchFormModal } from './DispatchFormModal'
import { DepotSelect, DispatchStatusBadge } from './shared'

function BreakdownList({ rows, empty }: { rows: { key: string; label: string; sub?: string; cases: number }[]; empty: string }) {
  if (!rows.length) return <p className="px-5 pt-3 pb-5 text-sm text-zinc-500 sm:px-6">{empty}</p>
  const max = Math.max(...rows.map((r) => r.cases), 1)
  return (
    <ul className="space-y-3 px-5 pt-4 pb-5 sm:px-6">
      {rows.slice(0, 8).map((row) => (
        <li key={row.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate font-medium text-zinc-900 dark:text-white">
              {row.label}
              {row.sub && <span className="ml-1.5 text-xs font-normal text-zinc-500">{row.sub}</span>}
            </span>
            <span className="shrink-0 tabular-nums">{formatNumber(row.cases)} cs</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-zinc-100 dark:bg-white/5">
            <div className="h-1.5 rounded-full bg-wine-600" style={{ width: `${(row.cases / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function DepotSupplyPage() {
  const { can } = useAuth()
  const toast = useToast()
  const { selectedBranchId, selectedBranch, allLabel } = useBranch()
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_year' })
  const [status, setStatus] = useState<DispatchStatus | ''>('')
  const [depotId, setDepotId] = useState('')
  const list = useListQuery([range.range, range.from, range.to, status, depotId])
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<DepotDispatchDetail | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)

  const canCreate = can('depot_supply.create')
  const scopeLabel = selectedBranchId === ALL_BRANCHES ? allLabel : (selectedBranch?.name ?? 'Unit')

  const meta = useAsync(() => depotSupplyService.meta(), [])
  const summary = useAsync(() => depotSupplyService.summary(list.branch), [list.branch.branch_id])
  const dispatches = useAsync(
    () =>
      depotSupplyService.list({
        ...list.params,
        ...rangeParams(range),
        status: status || undefined,
        depot_id: depotId || undefined,
      }),
    [list.params.page, list.params.pageSize, list.params.search, list.params.branch_id, range.range, range.from, range.to, status, depotId],
  )

  const refresh = async () => {
    await Promise.all([dispatches.reload(), summary.reload()])
  }

  const openCreate = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const s = summary.data
  const summaryLoading = summary.loading && !s

  const columns: Column<DepotDispatch>[] = [
    {
      key: 'number',
      header: 'Dispatch',
      render: (r) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{r.dispatch_number}</p>
          <p className="text-xs text-zinc-500">
            {r.dispatch_date ? formatDate(r.dispatch_date) : 'Not dispatched'}
            {r.indent_number ? ` · Indent ${r.indent_number}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'depot',
      header: 'Depot',
      render: (r) => (
        <div>
          <p>{r.depot_name}</p>
          <p className="text-xs text-zinc-500">{r.region_name}</p>
        </div>
      ),
    },
    { key: 'unit', header: 'Unit', hideOnMobile: true, render: (r) => r.branch_name },
    {
      key: 'permit',
      header: 'Permit',
      hideOnMobile: true,
      render: (r) =>
        r.transport_permit_number ? (
          <div>
            <p>{r.transport_permit_number}</p>
            {r.permit_valid_until && <p className="text-xs text-zinc-500">till {formatDate(r.permit_valid_until)}</p>}
          </div>
        ) : (
          '—'
        ),
    },
    { key: 'vehicle', header: 'Vehicle', hideOnMobile: true, render: (r) => r.vehicle_number ?? r.fleet_vehicle_number ?? '—' },
    { key: 'cases', header: 'Cases', align: 'right', render: (r) => <span className="font-semibold tabular-nums">{formatNumber(r.total_cases)}</span> },
    { key: 'status', header: 'Status', render: (r) => <DispatchStatusBadge status={r.status} /> },
  ]

  return (
    <>
      <PageHeader
        eyebrow={
          <Badge tone="wine" dot>
            {scopeLabel}
          </Badge>
        }
        title="Depot Supply"
        description="Consignments to corporation depots against indents, moved under excise transport permits."
        actions={
          canCreate && (
            <Button icon={<Plus className="size-4" />} onClick={openCreate} disabled={!meta.data}>
              New dispatch
            </Button>
          )
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniStat
          label="Dispatched this month"
          value={`${formatNumber(s?.dispatched_cases)} cs`}
          hint={`${formatNumber(s?.dispatched_count)} consignments`}
          icon={<Truck />}
          tone="wine"
          loading={summaryLoading}
        />
        <MiniStat
          label="In transit"
          value={formatNumber(s?.in_transit_count)}
          hint={s?.overdue_count ? `${s.overdue_count} past expected date` : `${formatNumber(s?.in_transit_cases)} cases`}
          icon={<PackageCheck />}
          tone={s?.overdue_count ? 'amber' : 'sky'}
          loading={summaryLoading}
          onClick={() => setStatus('dispatched')}
          active={status === 'dispatched'}
        />
        <MiniStat
          label="Delivered this month"
          value={formatNumber(s?.delivered_count)}
          hint={`${formatNumber(s?.delivered_cases)} cases`}
          icon={<CheckCircle2 />}
          tone="emerald"
          loading={summaryLoading}
          onClick={() => setStatus('delivered')}
          active={status === 'delivered'}
        />
        <MiniStat
          label="Rejected this month"
          value={formatNumber(s?.rejected_count)}
          hint={`${formatNumber(s?.rejected_cases)} cases`}
          icon={<Undo2 />}
          tone="red"
          loading={summaryLoading}
          onClick={() => setStatus('rejected')}
          active={status === 'rejected'}
        />
      </div>

      <div className="mb-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="This month by depot" description="Cases dispatched" />
          <BreakdownList
            rows={(s?.by_depot ?? []).map((r) => ({ key: r.depot_id, label: r.depot_name, sub: r.region_name, cases: r.cases }))}
            empty="No consignments dispatched this month."
          />
        </Card>
        <Card>
          <CardHeader title="This month by brand" description="Cases dispatched" />
          <BreakdownList
            rows={(s?.by_brand ?? []).map((r) => ({ key: r.brand_id, label: r.brand_name, cases: r.cases }))}
            empty="No consignments dispatched this month."
          />
        </Card>
      </div>

      <Card className="overflow-hidden">
        <FilterBar actions={<DateRangeFilter value={range} onChange={setRange} />}>
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Dispatch, indent, permit or vehicle no." />
          <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as DispatchStatus | '')} wrapperClassName="sm:w-40">
            <option value="">All statuses</option>
            {DISPATCH_STATUSES.map((item) => (
              <option key={item} value={item}>
                {DISPATCH_STATUS_LABELS[item]}
                {s ? ` (${s.status_counts[item] ?? 0})` : ''}
              </option>
            ))}
          </Select>
          <DepotSelect regions={meta.data?.regions ?? []} value={depotId} onChange={setDepotId} allLabel="All depots" wrapperClassName="sm:w-48" />
        </FilterBar>

        <DataTable
          columns={columns}
          rows={dispatches.data?.data}
          rowKey={(r) => r.id}
          loading={dispatches.loading}
          error={dispatches.error}
          onRetry={dispatches.reload}
          onRowClick={(r) => setDetailId(r.id)}
          empty={{
            icon: <Truck />,
            title: 'No dispatches found',
            description: `Nothing matches these filters for ${describeRange(range).toLowerCase()}.`,
            action: canCreate && (
              <Button icon={<Plus className="size-4" />} onClick={openCreate} disabled={!meta.data}>
                New dispatch
              </Button>
            ),
          }}
          pagination={
            dispatches.data
              ? {
                  page: dispatches.data.pagination.page,
                  pageSize: dispatches.data.pagination.pageSize,
                  total: dispatches.data.pagination.total,
                  onChange: list.setPage,
                }
              : undefined
          }
        />
      </Card>

      <DispatchFormModal
        open={formOpen}
        meta={meta.data}
        dispatch={editing}
        defaultBranchId={selectedBranchId === ALL_BRANCHES ? undefined : selectedBranchId}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          setFormOpen(false)
          toast.success(editing ? 'Draft updated' : 'Draft dispatch created', saved.dispatch_number)
          setEditing(null)
          await refresh()
          setDetailId(saved.id)
        }}
      />

      <DispatchDetailModal
        id={formOpen ? null : detailId}
        meta={meta.data}
        onClose={() => setDetailId(null)}
        onEdit={(dispatch) => {
          setEditing(dispatch)
          setFormOpen(true)
        }}
        onChanged={refresh}
      />
    </>
  )
}
