import {
  AlertTriangle,
  Boxes,
  Building2,
  CalendarDays,
  Car,
  Coins,
  PiggyBank,
  Receipt,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  Wine,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { DateRangeFilter, describeRange, rangeParams, type DateRangeValue } from '@/components/data/Filters'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader, PageHeader, StatCard } from '@/components/ui/Card'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { useSession } from '@/context/AuthContext'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { useTheme } from '@/context/ThemeContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import {
  cn,
  formatCompactCurrency,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
  percentChange,
  timeAgo,
} from '@/lib/format'
import { dashboardService } from '@/services/dashboard.service'
import type {
  BranchComparisonRow,
  DashboardActivity,
  DashboardSeriesPoint,
  DashboardSummary,
  LowStockItem,
  PaymentMethodRow,
  RecentPayment,
  RecentSale,
  TopProduct,
} from '@/types/dashboard'

const PIE_COLORS = ['#d4af37', '#d4af37', '#0ea5e9', '#10b981', '#8b5cf6', '#f97316', '#64748b']

function greeting() {
  const hour = new Date().getHours()
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
}

export function DashboardPage() {
  const session = useSession()
  const { selectedBranchId, selectedBranch, allLabel } = useBranch()
  const branch = useBranchParam()
  const [dateRange, setDateRange] = useState<DateRangeValue>({ range: 'this_month' })

  const { data, loading, error, reload } = useAsync(
    () => dashboardService.summary({ ...rangeParams(dateRange), ...branch }),
    [selectedBranchId, dateRange.range, dateRange.from, dateRange.to],
  )

  const scopeLabel = selectedBranchId === ALL_BRANCHES ? allLabel : (selectedBranch?.name ?? 'Branch')

  return (
    <>
      <PageHeader
        eyebrow={
          <Badge tone="wine" dot>
            {scopeLabel}
          </Badge>
        }
        title={`${greeting()}, ${session.user.fullName.split(' ')[0]}`}
        description={`Performance for ${describeRange(dateRange)}${data ? ` · ${formatDate(data.range.from)} – ${formatDate(data.range.to)}` : ''}.`}
        actions={
          <>
            <DateRangeFilter value={dateRange} onChange={setDateRange} />
            {data && <span className="hidden text-xs text-zinc-400 sm:inline">Updated {timeAgo(data.generated_at)}</span>}
            <Button variant="outline" icon={<RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} />} onClick={reload} disabled={loading}>
              Refresh
            </Button>
          </>
        }
      />

      {error ? (
        <Card>
          <ErrorState message={errorMessage(error)} onRetry={reload} />
        </Card>
      ) : (
        <DashboardContent
          data={data}
          loading={loading && !data}
          showBranchComparison={selectedBranchId === ALL_BRANCHES}
          rangeLabel={describeRange(dateRange)}
        />
      )}
    </>
  )
}

function DashboardContent({
  data,
  loading,
  showBranchComparison,
  rangeLabel,
}: {
  data: DashboardSummary | null
  loading: boolean
  showBranchComparison: boolean
  rangeLabel: string
}) {
  const nothingPermitted =
    data &&
    !data.sales &&
    !data.finance &&
    !data.inventory &&
    !data.employees &&
    !data.purchases &&
    !data.outstanding &&
    !data.vehicles

  if (nothingPermitted) {
    return (
      <Card>
        <EmptyState
          icon={<Wine />}
          title="Your workspace is ready"
          description="Your role doesn't include sales or stock analytics. Use the sidebar to open the modules assigned to you."
          action={
            <Link to="/notifications">
              <Button variant="outline">View notifications</Button>
            </Link>
          }
        />
      </Card>
    )
  }

  const sales = data?.sales
  const finance = data?.finance
  const salesChange = sales?.previous_net_sales != null ? percentChange(sales.net_sales, sales.previous_net_sales) : null
  const profitChange =
    finance?.previous?.net_profit != null ? percentChange(finance.net_profit, finance.previous.net_profit) : null
  const grossChange =
    finance?.previous?.gross_profit != null ? percentChange(finance.gross_profit, finance.previous.gross_profit) : null
  const expenseChange =
    finance?.previous?.total_expenses != null
      ? percentChange(finance.total_expenses, finance.previous.total_expenses)
      : null

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {(loading || sales) && (
          <KpiLink to="/sales">
            <StatCard
              label="Net sales"
              value={formatCurrency(sales?.net_sales)}
              change={salesChange}
              hint={`${formatNumber(sales?.bills)} bills · avg ${formatCurrency(sales?.avg_bill)}`}
              icon={<ShoppingBag />}
              accent="wine"
              loading={loading}
            />
          </KpiLink>
        )}
        {(loading || sales?.revenue) && (
          <KpiLink to="/sales">
            <StatCard
              label="Revenue today"
              value={formatCurrency(sales?.revenue?.today)}
              hint={`Week ${formatCompactCurrency(sales?.revenue?.week)} · Month ${formatCompactCurrency(sales?.revenue?.month)}`}
              icon={<TrendingUp />}
              accent="gold"
              loading={loading}
            />
          </KpiLink>
        )}
        {(loading || finance) && (
          <KpiLink to="/finance">
            <StatCard
              label="Gross profit"
              value={formatCurrency(finance?.gross_profit)}
              change={grossChange}
              hint="vs previous period"
              icon={<PiggyBank />}
              accent="emerald"
              loading={loading}
            />
          </KpiLink>
        )}
        {(loading || finance) && (
          <KpiLink to="/finance">
            <StatCard
              label="Net profit"
              value={formatCurrency(finance?.net_profit)}
              change={profitChange}
              hint="vs previous period"
              icon={<Coins />}
              accent="violet"
              loading={loading}
            />
          </KpiLink>
        )}
        {(loading || finance) && (
          <KpiLink to="/expenses">
            <StatCard
              label="Expenses"
              value={formatCurrency(finance?.total_expenses)}
              change={expenseChange}
              hint={`${formatCurrency(finance?.pending_expenses)} pending approval`}
              icon={<Wallet />}
              accent="amber"
              loading={loading}
            />
          </KpiLink>
        )}
        {(loading || sales) && (
          <KpiLink to="/sales">
            <StatCard
              label="Average bill"
              value={formatCurrency(sales?.avg_bill)}
              hint={`${formatNumber(sales?.items_sold)} units sold`}
              icon={<Receipt />}
              accent="sky"
              loading={loading}
            />
          </KpiLink>
        )}
        {(loading || data?.outstanding) && (
          <KpiLink to="/payments">
            <StatCard
              label="Receivables"
              value={formatCurrency(data?.outstanding?.receivables)}
              hint={`${formatNumber(data?.outstanding?.receivable_bills)} open bills`}
              icon={<TrendingUp />}
              accent="emerald"
              loading={loading}
            />
          </KpiLink>
        )}
        {(loading || data?.outstanding) && (
          <KpiLink to="/purchases">
            <StatCard
              label="Payables"
              value={formatCurrency(data?.outstanding?.payables)}
              hint={`${formatNumber(data?.outstanding?.payable_bills)} open POs`}
              icon={<Truck />}
              accent="amber"
              loading={loading}
            />
          </KpiLink>
        )}
        {(loading || data?.purchases) && (
          <KpiLink to="/purchases">
            <StatCard
              label="Purchases"
              value={formatCurrency(data?.purchases?.total)}
              hint={`${formatNumber(data?.purchases?.open_orders)} open · ${formatNumber(data?.purchases?.awaiting_verification)} awaiting verification`}
              icon={<Receipt />}
              accent="violet"
              loading={loading}
            />
          </KpiLink>
        )}
        {(loading || data?.inventory) && (
          <KpiLink to="/inventory">
            <StatCard
              label={data?.inventory && data.inventory.stock_value === null ? 'Stock value (selling price)' : 'Stock value'}
              value={formatCurrency(data?.inventory?.stock_value ?? data?.inventory?.retail_value)}
              hint={`${formatNumber(data?.inventory?.total_units)} units on hand`}
              icon={<Boxes />}
              accent="sky"
              loading={loading}
            />
          </KpiLink>
        )}
        {(loading || data?.inventory) && (
          <KpiLink to="/inventory">
            <StatCard
              label="Low stock"
              value={formatNumber(data?.inventory?.low_stock_count)}
              hint={`${formatNumber(data?.inventory?.out_of_stock_count)} out of stock`}
              icon={<AlertTriangle />}
              accent="amber"
              loading={loading}
            />
          </KpiLink>
        )}
        {(loading || data?.employees) && (
          <KpiLink to="/employees">
            <StatCard
              label="Employees"
              value={formatNumber(data?.employees?.active)}
              hint={`${formatNumber(data?.employees?.present_today)} present today · ${formatNumber(data?.employees?.pending_leaves)} leave pending`}
              icon={<Users />}
              accent="sky"
              loading={loading}
            />
          </KpiLink>
        )}
        {(loading || data?.vehicles) && (
          <KpiLink to="/vehicles">
            <StatCard
              label="Vehicles"
              value={formatNumber(data?.vehicles?.total)}
              hint={
                data?.vehicles
                  ? Object.entries(data.vehicles.by_status)
                      .map(([status, count]) => `${count} ${humanize(status)}`)
                      .join(' · ') || 'No vehicles'
                  : undefined
              }
              icon={<Car />}
              accent="wine"
              loading={loading}
            />
          </KpiLink>
        )}
      </div>

      {(loading || data?.series) && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader title="Sales trend" description={rangeLabel} />
            <div className="h-[300px] px-2 pt-4 pb-4 sm:px-4">
              {loading ? <Skeleton className="h-full w-full rounded-xl" /> : <SeriesChart data={data?.series ?? []} bucket={data?.bucket ?? 'day'} />}
            </div>
          </Card>
          {(loading || data?.payment_methods) && (
            <Card>
              <CardHeader title="Payment methods" description={rangeLabel} />
              <div className="h-[300px] p-4">
                {loading ? <Skeleton className="mx-auto size-48 rounded-full" /> : <PaymentChart data={data?.payment_methods ?? []} />}
              </div>
            </Card>
          )}
        </div>
      )}

      {(loading || data?.branch_comparison || data?.top_products) && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          {showBranchComparison && (loading || data?.branch_comparison) && (
            <Card className="xl:col-span-2">
              <CardHeader title="Branch comparison" description={`Net sales · ${rangeLabel}`} />
              <div className="h-[300px] px-2 pt-4 pb-4 sm:px-4">
                {loading ? (
                  <Skeleton className="h-full w-full rounded-xl" />
                ) : (
                  <BranchChart data={data?.branch_comparison ?? []} />
                )}
              </div>
            </Card>
          )}
          {(loading || data?.top_products) && (
            <Card className={showBranchComparison ? '' : 'xl:col-span-3'}>
              <CardHeader title="Top products" description={`By revenue · ${rangeLabel}`} />
              <div className="p-5 sm:p-6">
                {loading ? <ListSkeleton /> : <TopProductsList products={data?.top_products ?? []} />}
              </div>
            </Card>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {(loading || data?.recent_sales) && (
          <Card>
            <CardHeader
              title="Recent sales"
              description="Latest invoices"
              action={
                <Link to="/sales" className="text-sm font-medium text-wine-700 hover:underline dark:text-wine-300">
                  View all
                </Link>
              }
            />
            <div className="mt-4 overflow-x-auto">
              {loading ? (
                <div className="px-6 pb-6">
                  <ListSkeleton />
                </div>
              ) : (
                <RecentSalesTable rows={data?.recent_sales ?? []} />
              )}
            </div>
          </Card>
        )}
        {(loading || data?.recent_payments) && (
          <Card>
            <CardHeader
              title="Recent payments"
              description="Money in and out"
              action={
                <Link to="/payments" className="text-sm font-medium text-wine-700 hover:underline dark:text-wine-300">
                  View all
                </Link>
              }
            />
            <div className="mt-4 overflow-x-auto">
              {loading ? (
                <div className="px-6 pb-6">
                  <ListSkeleton />
                </div>
              ) : (
                <RecentPaymentsTable rows={data?.recent_payments ?? []} />
              )}
            </div>
          </Card>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {(loading || data?.inventory) && (
          <Card>
            <CardHeader
              title="Low-stock alerts"
              description="At or below reorder level"
              action={
                data?.inventory && data.inventory.low_stock_count > 0 ? (
                  <Badge tone="warning">{data.inventory.low_stock_count}</Badge>
                ) : undefined
              }
            />
            <div className="p-5 sm:p-6">
              {loading ? <ListSkeleton /> : <LowStockList items={data?.inventory?.low_stock_items ?? []} />}
            </div>
          </Card>
        )}
        {(loading || data?.activities) && (
          <Card>
            <CardHeader title="Recent activity" description="Latest actions across the business" />
            <div className="p-5 sm:p-6">
              {loading ? <ListSkeleton /> : <ActivityList items={data?.activities ?? []} />}
            </div>
          </Card>
        )}
      </div>
    </div>
  )
}

function KpiLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="block transition hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-wine-500/40 rounded-2xl">
      {children}
    </Link>
  )
}

function ListSkeleton() {
  return (
    <div className="space-y-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="space-y-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-2 w-full" />
        </div>
      ))}
    </div>
  )
}

function useChartColors() {
  const { resolved } = useTheme()
  const dark = resolved === 'dark'
  return {
    grid: dark ? 'rgba(255,255,255,0.06)' : '#f1f1f4',
    axis: dark ? '#71717a' : '#a1a1aa',
    tooltipBg: dark ? '#18181b' : '#ffffff',
    tooltipBorder: dark ? 'rgba(255,255,255,0.1)' : '#e4e4e7',
    text: dark ? '#e4e4e7' : '#27272a',
  }
}

function ChartEmpty({ icon, title, description }: { icon: ReactNode; title: string; description: string }) {
  return (
    <div className="flex h-full items-center justify-center">
      <EmptyState className="py-0" icon={icon} title={title} description={description} />
    </div>
  )
}

function SeriesChart({ data, bucket }: { data: DashboardSeriesPoint[]; bucket: 'day' | 'month' }) {
  const colors = useChartColors()
  if (!data.some((point) => point.revenue > 0 || point.bills > 0)) {
    return <ChartEmpty icon={<CalendarDays />} title="No sales in this period" description="Revenue will be charted here as sales are recorded." />
  }
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="dashSalesFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#d4af37" stopOpacity={0.35} />
            <stop offset="100%" stopColor="#d4af37" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
        <XAxis
          dataKey="period"
          tickFormatter={(value: string) =>
            bucket === 'month' ? value : formatDate(value, { day: 'numeric', month: 'short' })
          }
          tick={{ fill: colors.axis, fontSize: 12 }}
          axisLine={false}
          tickLine={false}
          minTickGap={24}
        />
        <YAxis
          tickFormatter={(value: number) => formatCompactCurrency(value)}
          tick={{ fill: colors.axis, fontSize: 11 }}
          axisLine={false}
          tickLine={false}
          width={48}
        />
        <Tooltip
          contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
          labelFormatter={(label) => (bucket === 'month' ? String(label) : formatDate(String(label), { dateStyle: 'medium' }))}
          formatter={(value, name) => [formatCurrency(Number(value)), name === 'revenue' ? 'Revenue' : String(name)]}
        />
        <Area type="monotone" dataKey="revenue" stroke="#d4af37" strokeWidth={2.5} fill="url(#dashSalesFill)" activeDot={{ r: 5, strokeWidth: 0 }} />
      </AreaChart>
    </ResponsiveContainer>
  )
}

function BranchChart({ data }: { data: BranchComparisonRow[] }) {
  const colors = useChartColors()
  if (!data.length) return <ChartEmpty icon={<Building2 />} title="No branches yet" description="Add branches to compare their performance." />
  if (!data.some((row) => row.net_sales > 0)) {
    return <ChartEmpty icon={<Building2 />} title="No branch sales this period" description="Each branch's revenue will be compared here." />
  }
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="dashBarFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#d4af37" />
            <stop offset="100%" stopColor="#d4af37" />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
        <XAxis dataKey="code" tick={{ fill: colors.axis, fontSize: 12 }} axisLine={false} tickLine={false} />
        <YAxis tickFormatter={(value: number) => formatCompactCurrency(value)} tick={{ fill: colors.axis, fontSize: 12 }} axisLine={false} tickLine={false} width={48} />
        <Tooltip
          cursor={{ fill: colors.grid }}
          contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
          labelFormatter={(_, payload) => String(payload?.[0]?.payload?.name ?? '')}
          formatter={(value) => [formatCurrency(Number(value)), 'Net sales']}
        />
        <Bar dataKey="net_sales" fill="url(#dashBarFill)" radius={[8, 8, 0, 0]} maxBarSize={56} />
      </BarChart>
    </ResponsiveContainer>
  )
}

function PaymentChart({ data }: { data: PaymentMethodRow[] }) {
  const colors = useChartColors()
  if (!data.length) return <ChartEmpty icon={<Wallet />} title="No payments yet" description="Payment mix appears after the first sale." />
  const total = data.reduce((sum, row) => sum + row.total, 0)
  return (
    <div className="flex h-full flex-col">
      <div className="relative flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="total" nameKey="method" innerRadius="62%" outerRadius="88%" paddingAngle={3} stroke="none">
              {data.map((row, index) => (
                <Cell key={row.method} fill={PIE_COLORS[index % PIE_COLORS.length]} />
              ))}
            </Pie>
            <Tooltip
              contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
              formatter={(value, name) => [formatCurrency(Number(value)), humanize(String(name))]}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xs text-zinc-500">Total</span>
          <span className="text-lg font-bold text-zinc-900 dark:text-white">{formatCompactCurrency(total)}</span>
        </div>
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-2">
        {data.map((row, index) => (
          <li key={row.method} className="flex items-center gap-2 text-xs text-zinc-600 capitalize dark:text-zinc-300">
            <span className="size-2.5 rounded-full" style={{ background: PIE_COLORS[index % PIE_COLORS.length] }} />
            {humanize(row.method)}
            <span className="ml-auto font-medium">{total ? Math.round((row.total / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function TopProductsList({ products }: { products: TopProduct[] }) {
  if (!products.length) {
    return <EmptyState className="py-8" icon={<Wine />} title="No product sales yet" description="Best sellers in this period will be ranked here." />
  }
  const max = products[0]?.revenue || 1
  return (
    <ol className="space-y-4">
      {products.map((product, index) => (
        <li key={product.id}>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-wine-50 text-xs font-bold text-wine-700 dark:bg-wine-500/10 dark:text-wine-300">
                {index + 1}
              </span>
              <span className="truncate font-medium text-zinc-800 dark:text-zinc-100">{product.name}</span>
            </span>
            <span className="shrink-0 font-semibold text-zinc-900 dark:text-white">{formatCompactCurrency(product.revenue)}</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            <div className="h-full rounded-full bg-gradient-to-r from-wine-500 to-gold-400" style={{ width: `${(product.revenue / max) * 100}%` }} />
          </div>
          <p className="mt-1 text-xs text-zinc-500">{formatNumber(product.quantity)} units sold</p>
        </li>
      ))}
    </ol>
  )
}

function RecentSalesTable({ rows }: { rows: RecentSale[] }) {
  if (!rows.length) {
    return <EmptyState className="py-10" icon={<Coins />} title="No sales recorded yet" description="Invoices created in Sales will appear here." />
  }
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-y border-zinc-100 bg-zinc-50/60 text-left text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:border-white/5 dark:bg-white/[0.02]">
          <th className="px-4 py-3 sm:px-6">Invoice</th>
          <th className="hidden px-3 py-3 md:table-cell">Branch</th>
          <th className="hidden px-3 py-3 lg:table-cell">Customer</th>
          <th className="hidden px-3 py-3 sm:table-cell">Date</th>
          <th className="px-4 py-3 text-right sm:px-6">Amount</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-zinc-100 dark:divide-white/5">
        {rows.map((sale) => (
          <tr key={sale.id} className="transition hover:bg-zinc-50/80 dark:hover:bg-white/[0.02]">
            <td className="px-4 py-3 font-medium text-zinc-900 sm:px-6 dark:text-white">
              <span className="block">{sale.invoice_number}</span>
              <span className="mt-0.5 block text-xs font-normal text-zinc-500 md:hidden">{sale.branch_name}</span>
            </td>
            <td className="hidden px-3 py-3 text-zinc-600 md:table-cell dark:text-zinc-300">{sale.branch_name}</td>
            <td className="hidden px-3 py-3 text-zinc-600 lg:table-cell dark:text-zinc-300">{sale.customer_name ?? 'Walk-in'}</td>
            <td className="hidden px-3 py-3 text-zinc-500 sm:table-cell">{formatDateTime(sale.sale_date)}</td>
            <td className="px-4 py-3 text-right sm:px-6">
              <span className="font-semibold text-zinc-900 dark:text-white">{formatCurrency(sale.total_amount - sale.refunded_amount)}</span>
              <Badge className="ml-2" tone={toneFor(sale.payment_status)}>
                {humanize(sale.payment_status)}
              </Badge>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function RecentPaymentsTable({ rows }: { rows: RecentPayment[] }) {
  if (!rows.length) {
    return <EmptyState className="py-10" icon={<Wallet />} title="No payments yet" description="Receipts and payments will show here." />
  }
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-y border-zinc-100 bg-zinc-50/60 text-left text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:border-white/5 dark:bg-white/[0.02]">
          <th className="px-4 py-3 sm:px-6">Party</th>
          <th className="hidden px-3 py-3 sm:table-cell">Method</th>
          <th className="hidden px-3 py-3 md:table-cell">Date</th>
          <th className="px-4 py-3 text-right sm:px-6">Amount</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-zinc-100 dark:divide-white/5">
        {rows.map((payment) => (
          <tr key={payment.id} className="transition hover:bg-zinc-50/80 dark:hover:bg-white/[0.02]">
            <td className="px-4 py-3 sm:px-6">
              <p className="font-medium text-zinc-900 dark:text-white">{payment.party_name ?? humanize(payment.party_type)}</p>
              <p className="text-xs text-zinc-500">
                {payment.branch_name}
                <span className="sm:hidden"> · {humanize(payment.method)}</span>
              </p>
            </td>
            <td className="hidden px-3 py-3 capitalize text-zinc-600 sm:table-cell dark:text-zinc-300">{humanize(payment.method)}</td>
            <td className="hidden px-3 py-3 text-zinc-500 md:table-cell">{formatDate(payment.payment_date)}</td>
            <td className="px-4 py-3 text-right sm:px-6">
              <span className={cn('font-semibold', payment.direction === 'in' ? 'text-emerald-600' : 'text-zinc-900 dark:text-white')}>
                {payment.direction === 'in' ? '+' : '−'}
                {formatCurrency(payment.amount)}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function LowStockList({ items }: { items: LowStockItem[] }) {
  if (!items.length) {
    return <EmptyState className="py-8" icon={<Boxes />} title="Stock levels healthy" description="No products are below their reorder level." />
  }
  return (
    <ul className="space-y-3">
      {items.map((item) => (
        <li key={item.id} className="flex items-center justify-between gap-3 rounded-xl border border-zinc-100 p-3 dark:border-white/5">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">{item.product_name}</p>
            <p className="truncate text-xs text-zinc-500">
              <Building2 className="mr-1 inline size-3" />
              {item.branch_name} · {item.sku}
            </p>
          </div>
          <div className="text-right">
            <p className={item.quantity === 0 ? 'text-sm font-bold text-red-600' : 'text-sm font-bold text-amber-600'}>{item.quantity}</p>
            <p className="text-[11px] text-zinc-400">min {item.reorder_level}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}

function ActivityList({ items }: { items: DashboardActivity[] }) {
  if (!items.length) {
    return <EmptyState className="py-8" icon={<CalendarDays />} title="No recent activity" description="Actions across modules will appear here." />
  }
  return (
    <ul className="space-y-3">
      {items.map((item) => (
        <li key={item.id} className="flex items-start justify-between gap-3 border-b border-zinc-100 pb-3 last:border-0 last:pb-0 dark:border-white/5">
          <div className="min-w-0">
            <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">{humanize(item.action)}</p>
            <p className="truncate text-xs text-zinc-500">
              {item.user_name ?? 'System'}
              {item.branch_name ? ` · ${item.branch_name}` : ''}
              {item.entity_type ? ` · ${humanize(item.entity_type)}` : ''}
            </p>
          </div>
          <span className="shrink-0 text-xs text-zinc-400">{timeAgo(item.created_at)}</span>
        </li>
      ))}
    </ul>
  )
}
