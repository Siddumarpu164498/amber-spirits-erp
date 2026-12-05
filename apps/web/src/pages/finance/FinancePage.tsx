import {
  ArrowDownLeft,
  ArrowUpRight,
  BadgeIndianRupee,
  Banknote,
  Coins,
  MoreVertical,
  Plus,
  MapPinned,
  Receipt,
  Scale,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { DataTable, type Column } from '@/components/data/DataTable'
import { DateRangeFilter, describeRange, FilterBar, rangeParams, SearchInput, type DateRangeValue } from '@/components/data/Filters'
import { humanize, MiniStat, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader, PageHeader, StatCard } from '@/components/ui/Card'
import { Select, Textarea } from '@/components/ui/Field'
import { Badge, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Dropdown, MenuItem, Tabs } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam, useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatCompactCurrency, formatCurrency, formatDate, formatNumber, percentChange } from '@/lib/format'
import { financeService } from '@/services/finance.service'
import type { BranchPerformance, IncomeStatus, OtherIncome, SupplierBalance } from '@/types/finance'
import { ChecksPanel } from '@/pages/cheques/ChequesPage'
import { CostSheetsPanel } from './CostSheetsPanel'
import { MaterialsPanel } from './MaterialsPanel'
import { VehiclesPanel } from '@/pages/vehicles/VehiclesPage'
import { ChartEmpty, PIE_COLORS, useChartColors } from './financeShared'
import { IncomeFormModal } from './IncomeFormModal'

export function FinancePage() {
  const { can } = useAuth()
  const { selectedBranchId, selectedBranch, allLabel } = useBranch()
  const branch = useBranchParam()
  const [tab, setTab] = useState('overview')
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_month' })
  const canViewChecks = can('cheques.view')
  const canViewVehicles = can('vehicles.view')
  const canViewMaterials = can('materials.view') || can('finance.view')
  const canViewCostSheets = can('cost_sheets.view') || can('finance.view')

  const scopeLabel = selectedBranchId === ALL_BRANCHES ? allLabel : (selectedBranch?.name ?? 'Branch')
  const rangeQuery = rangeParams(range)

  const summary = useAsync(
    () => financeService.summary({ ...branch, ...rangeQuery }),
    [branch.branch_id, range.range, range.from, range.to],
  )

  const financeTabs = [
    { id: 'overview', label: 'Overview' },
    ...(canViewMaterials ? [{ id: 'materials', label: 'Materials', icon: <Scale /> }] : []),
    ...(canViewCostSheets ? [{ id: 'cost-sheets', label: 'Cost Sheet', icon: <BadgeIndianRupee /> }] : []),
    { id: 'income', label: 'Other income' },
    ...(canViewChecks ? [{ id: 'checks', label: 'Checks', icon: <Receipt /> }] : []),
    ...(canViewVehicles ? [{ id: 'vehicles', label: 'Vehicle Tracking', icon: <MapPinned /> }] : []),
  ]

  const hideRange = tab === 'checks' || tab === 'vehicles' || tab === 'materials' || tab === 'cost-sheets'

  return (
    <>
      <PageHeader
        eyebrow={<Badge tone="wine" dot>{scopeLabel}</Badge>}
        title="Finance"
        description={`Net sales, profit, cash movement and other income for ${describeRange(range)}. Revenue excludes tax; checks count only after they clear.`}
        actions={!hideRange ? <DateRangeFilter value={range} onChange={setRange} /> : undefined}
      />

      <div className="mb-5">
        <Tabs tabs={financeTabs} active={tab} onChange={setTab} />
      </div>

      {tab === 'overview' ? (
        summary.error && !summary.data ? (
          <Card><ErrorState message={errorMessage(summary.error)} onRetry={summary.reload} /></Card>
        ) : (
          <Overview
            loading={summary.loading && !summary.data}
            data={summary.data}
            onReload={summary.reload}
          />
        )
      ) : tab === 'materials' ? (
        <MaterialsPanel />
      ) : tab === 'cost-sheets' ? (
        <CostSheetsPanel />
      ) : tab === 'checks' ? (
        <ChecksPanel />
      ) : tab === 'vehicles' ? (
        <VehiclesPanel defaultTab="live" />
      ) : (
        <OtherIncomeTab range={range} canCreate={can('finance.create')} canUpdate={can('finance.update')} canVoid={can('finance.delete')} />
      )}
    </>
  )
}

function Overview({
  data,
  loading,
  onReload,
}: {
  data: Awaited<ReturnType<typeof financeService.summary>> | null
  loading: boolean
  onReload: () => void
}) {
  const totals = data?.totals
  const prior = data?.previous.totals
  const outstanding = data?.outstanding
  const colors = useChartColors()

  const kpis = [
    { label: 'Net sales', value: totals?.sales.net_sales, prior: prior?.sales.net_sales, icon: <Receipt />, accent: 'wine' as const, hint: `${formatNumber(totals?.sales.bills)} bills` },
    { label: 'Revenue (ex-tax)', value: totals?.sales.net_revenue, prior: prior?.sales.net_revenue, icon: <BadgeIndianRupee />, accent: 'gold' as const },
    { label: 'Gross profit', value: totals?.gross_profit, prior: prior?.gross_profit, icon: <TrendingUp />, accent: 'emerald' as const },
    { label: 'Expenses', value: totals?.total_expenses, prior: prior?.total_expenses, icon: <Wallet />, accent: 'amber' as const, hint: totals ? `${formatCurrency(totals.pending_expenses)} pending` : undefined },
    { label: 'Other income', value: totals?.other_income, prior: prior?.other_income, icon: <Coins />, accent: 'sky' as const },
    { label: 'Net profit', value: totals?.net_profit, prior: prior?.net_profit, icon: <Scale />, accent: 'violet' as const },
    { label: 'Cash in', value: totals?.cash_in, prior: prior?.cash_in, icon: <ArrowDownLeft />, accent: 'emerald' as const },
    { label: 'Cash out', value: totals?.cash_out, prior: prior?.cash_out, icon: <ArrowUpRight />, accent: 'wine' as const },
  ]

  const series = useMemo(
    () =>
      (data?.series ?? []).map((point) => ({
        ...point,
        income: point.revenue + point.other_income,
      })),
    [data?.series],
  )

  const branchColumns: Column<BranchPerformance>[] = [
    { key: 'name', header: 'Branch', render: (row) => (
      <div>
        <p className="font-medium text-zinc-900 dark:text-white">{row.name}</p>
        <p className="text-xs text-zinc-500">{row.code}</p>
      </div>
    ) },
    { key: 'net_sales', header: 'Net sales', align: 'right', render: (row) => formatCurrency(row.net_sales) },
    { key: 'gross_profit', header: 'Gross profit', align: 'right', hideOnMobile: true, render: (row) => formatCurrency(row.gross_profit) },
    { key: 'expenses', header: 'Expenses', align: 'right', hideOnMobile: true, render: (row) => formatCurrency(row.expenses) },
    { key: 'net_profit', header: 'Net profit', align: 'right', render: (row) => (
      <span className={row.net_profit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
        {formatCurrency(row.net_profit)}
      </span>
    ) },
  ]

  const supplierColumns: Column<SupplierBalance>[] = [
    { key: 'name', header: 'Supplier', render: (row) => (
      <div>
        <p className="font-medium text-zinc-900 dark:text-white">{row.name}</p>
        <p className="text-xs text-zinc-500">{row.branch_name ?? 'Company-wide'}{row.phone ? ` · ${row.phone}` : ''}</p>
      </div>
    ) },
    { key: 'balance', header: 'Payable', align: 'right', render: (row) => formatCurrency(row.balance) },
  ]

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((kpi) => (
          <StatCard
            key={kpi.label}
            label={kpi.label}
            value={formatCurrency(kpi.value)}
            icon={kpi.icon}
            accent={kpi.accent}
            loading={loading}
            change={kpi.prior !== undefined && kpi.value !== undefined ? percentChange(kpi.value, kpi.prior) : null}
            hint={kpi.hint ?? 'vs previous period'}
          />
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniStat label="Receivables" value={formatCurrency(outstanding?.receivables)} icon={<ArrowDownLeft />} tone="sky" loading={loading} hint={`${formatNumber(outstanding?.receivable_bills)} open invoices`} />
        <MiniStat label="Payables" value={formatCurrency(outstanding?.payables)} icon={<ArrowUpRight />} tone="amber" loading={loading} hint={`${formatNumber(outstanding?.payable_bills)} open bills`} />
        <MiniStat label="Cheques in (pending)" value={formatCurrency(outstanding?.cheques_received_pending)} icon={<Banknote />} tone="gold" loading={loading} hint={`${formatNumber(outstanding?.cheques_received_count)} not yet cleared`} />
        <MiniStat label="Cheques out (pending)" value={formatCurrency(outstanding?.cheques_issued_pending)} icon={<Banknote />} tone="violet" loading={loading} hint={`${formatNumber(outstanding?.cheques_issued_count)} not yet cleared`} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Income vs expenses" description="Revenue + other income against approved/paid expenses" action={<Button variant="ghost" size="sm" onClick={onReload}>Refresh</Button>} />
          <div className="h-72 p-4 pt-2">
            {loading && !data ? (
              <Skeleton className="h-full w-full" />
            ) : !series.some((p) => p.income || p.expenses) ? (
              <ChartEmpty icon={<TrendingDown />} title="No activity in this period" description="Sales, other income and expenses will chart here." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="finIncome" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="finExpense" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#b52f56" stopOpacity={0.3} />
                      <stop offset="100%" stopColor="#b52f56" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
                  <XAxis dataKey="period" tick={{ fill: colors.axis, fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={28} />
                  <YAxis tickFormatter={(v: number) => formatCompactCurrency(v)} tick={{ fill: colors.axis, fontSize: 11 }} axisLine={false} tickLine={false} width={64} />
                  <Tooltip
                    contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
                    formatter={(value, name) => [formatCurrency(Number(value)), name === 'income' ? 'Income' : name === 'expenses' ? 'Expenses' : String(name)]}
                  />
                  <Legend />
                  <Area type="monotone" dataKey="income" name="Income" stroke="#10b981" strokeWidth={2} fill="url(#finIncome)" />
                  <Area type="monotone" dataKey="expenses" name="Expenses" stroke="#b52f56" strokeWidth={2} fill="url(#finExpense)" />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Expenses by category" description="Approved and paid only" />
          <div className="h-72 p-4 pt-2">
            {loading && !data ? (
              <Skeleton className="h-full w-full" />
            ) : !(data?.expenses_by_category.length) ? (
              <ChartEmpty icon={<Wallet />} title="No expenses" description="Approved expenses will appear here." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={data.expenses_by_category} dataKey="amount" nameKey="category" innerRadius="58%" outerRadius="86%" paddingAngle={3} stroke="none">
                    {data.expenses_by_category.map((row, index) => (
                      <Cell key={row.category} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
                    formatter={(value, name) => [formatCurrency(Number(value)), humanize(String(name))]}
                  />
                  <Legend formatter={(value) => humanize(String(value))} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <Card className="overflow-hidden xl:col-span-3">
          <CardHeader title="Branch performance" description="Net sales and profit for the selected range" />
          <DataTable
            columns={branchColumns}
            rows={data?.branches ?? []}
            rowKey={(row) => row.id}
            loading={loading}
            empty={{ icon: <Scale />, title: 'No branch data', description: 'Branches will appear once sales or expenses are recorded.' }}
            dense
          />
        </Card>
        <Card className="overflow-hidden xl:col-span-2">
          <CardHeader title="Outstanding payables" description="Top supplier balances" />
          <DataTable
            columns={supplierColumns}
            rows={data?.supplier_balances ?? []}
            rowKey={(row) => row.id}
            loading={loading}
            empty={{ icon: <ArrowUpRight />, title: 'No payables', description: 'Supplier balances with amounts due will list here.' }}
            dense
          />
        </Card>
      </div>

      {(outstanding?.receivables || outstanding?.payables) ? (
        <Card className="p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Receivables</p>
              <p className="mt-1 text-2xl font-bold text-zinc-900 dark:text-white">{formatCurrency(outstanding?.receivables)}</p>
              <p className="text-sm text-zinc-500">{formatNumber(outstanding?.receivable_bills)} open customer invoices</p>
            </div>
            <div>
              <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Payables</p>
              <p className="mt-1 text-2xl font-bold text-zinc-900 dark:text-white">{formatCurrency(outstanding?.payables)}</p>
              <p className="text-sm text-zinc-500">{formatNumber(outstanding?.payable_bills)} open supplier bills</p>
            </div>
          </div>
          {(data?.expenses_by_category.length ?? 0) > 0 && (
            <div className="mt-5 h-40">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data!.expenses_by_category} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <XAxis dataKey="category" tickFormatter={(v) => humanize(String(v))} tick={{ fill: colors.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis hide />
                  <Tooltip formatter={(value) => [formatCurrency(Number(value)), 'Amount']} contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }} />
                  <Bar dataKey="amount" fill="#b52f56" radius={[6, 6, 0, 0]} maxBarSize={48} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      ) : null}
    </div>
  )
}

function OtherIncomeTab({
  range,
  canCreate,
  canUpdate,
  canVoid,
}: {
  range: DateRangeValue
  canCreate: boolean
  canUpdate: boolean
  canVoid: boolean
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const { branches, selectedBranchId } = useBranch()
  const [status, setStatus] = useState<IncomeStatus | ''>('')
  const list = useListQuery([range.range, range.from, range.to, status])
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<OtherIncome | null>(null)
  const [voidTarget, setVoidTarget] = useState<OtherIncome | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [voiding, setVoiding] = useState(false)

  const query = useAsync(
    () =>
      financeService.listIncome({
        ...list.params,
        ...rangeParams(range),
        status: status || undefined,
      }),
    [list.params.page, list.params.search, list.params.branch_id, range.range, range.from, range.to, status],
  )

  const columns: Column<OtherIncome>[] = [
    {
      key: 'income_date',
      header: 'Date',
      render: (row) => formatDate(row.income_date),
    },
    {
      key: 'category',
      header: 'Category / description',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.category}</p>
          <p className="text-xs text-zinc-500 line-clamp-1">{row.description}</p>
        </div>
      ),
    },
    { key: 'branch_name', header: 'Branch', hideOnMobile: true, render: (row) => row.branch_name },
    {
      key: 'payment_method',
      header: 'Method',
      hideOnMobile: true,
      render: (row) => <span className="capitalize">{row.payment_method.replace(/_/g, ' ')}</span>,
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (row) => formatCurrency(row.amount),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <Badge tone={toneFor(row.status)} dot>{humanize(row.status)}</Badge>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) =>
        (canUpdate || canVoid) && row.status === 'recorded' ? (
          <Dropdown
            className="w-44"
            trigger={({ toggle }) => (
              <button type="button" onClick={toggle} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5" aria-label="Income actions">
                <MoreVertical className="size-4" />
              </button>
            )}
          >
            {(close) => (
              <div className="py-1.5">
                {canUpdate && (
                  <MenuItem onClick={() => { close(); setEditing(row); setFormOpen(true) }}>Edit</MenuItem>
                )}
                {canVoid && (
                  <MenuItem
                    danger
                    onClick={() => {
                      close()
                      setVoidTarget(row)
                      setVoidReason('')
                    }}
                  >
                    Void
                  </MenuItem>
                )}
              </div>
            )}
          </Dropdown>
        ) : null,
    },
  ]

  const voidIncome = async () => {
    if (!voidTarget) return
    if (voidReason.trim().length < 5) {
      toast.error('Reason required', 'Enter at least 5 characters.')
      return
    }
    const ok = await confirm({
      title: `Void ${formatCurrency(voidTarget.amount)}?`,
      message: `${voidTarget.category} — ${voidTarget.description}`,
      confirmLabel: 'Void income',
      danger: true,
    })
    if (!ok) return
    setVoiding(true)
    try {
      await financeService.voidIncome(voidTarget.id, voidReason.trim())
      toast.success('Income voided')
      setVoidTarget(null)
      await query.reload()
    } catch (err) {
      toast.error('Could not void income', errorMessage(err))
    } finally {
      setVoiding(false)
    }
  }

  return (
    <>
      <Card className="overflow-hidden">
        <FilterBar
          actions={
            canCreate && (
              <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>
                Add income
              </Button>
            )
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search category, description, reference" />
          <Select value={status} onChange={(e) => setStatus(e.target.value as IncomeStatus | '')} wrapperClassName="sm:w-40" aria-label="Status">
            <option value="">All statuses</option>
            <option value="recorded">Recorded</option>
            <option value="void">Void</option>
          </Select>
          <MiniStat
            label="Recorded total"
            value={formatCurrency(query.data?.summary?.total)}
            icon={<Coins />}
            tone="emerald"
            loading={query.loading && !query.data}
          />
        </FilterBar>

        <DataTable
          columns={columns}
          rows={query.data?.data}
          rowKey={(row) => row.id}
          loading={query.loading}
          error={query.error}
          onRetry={query.reload}
          pagination={
            query.data
              ? { page: query.data.pagination.page, pageSize: query.data.pagination.pageSize, total: query.data.pagination.total, onChange: list.setPage }
              : undefined
          }
          empty={{
            icon: <Coins />,
            title: list.debouncedSearch || status ? 'No income matches' : 'No other income yet',
            description: 'Record commissions, scrap sales and similar authorised income.',
            action: canCreate && !list.debouncedSearch && !status && (
              <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>Add income</Button>
            ),
          }}
        />
      </Card>

      <IncomeFormModal
        open={formOpen}
        income={editing}
        categories={query.data?.categories ?? []}
        defaultBranchId={selectedBranchId === ALL_BRANCHES ? branches[0]?.id : selectedBranchId}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          setFormOpen(false)
          toast.success(editing ? 'Income updated' : 'Income recorded', saved.category)
          await query.reload()
        }}
      />

      <Modal
        open={!!voidTarget}
        onClose={() => !voiding && setVoidTarget(null)}
        title="Void other income"
        description={voidTarget ? `${formatCurrency(voidTarget.amount)} · ${voidTarget.category}` : undefined}
        locked={voiding}
        footer={
          <>
            <Button variant="ghost" onClick={() => setVoidTarget(null)} disabled={voiding}>Cancel</Button>
            <Button variant="danger" loading={voiding} onClick={() => void voidIncome()}>Void income</Button>
          </>
        }
      >
        <Textarea label="Reason" required value={voidReason} onChange={(e) => setVoidReason(e.target.value)} rows={3} />
      </Modal>
    </>
  )
}
