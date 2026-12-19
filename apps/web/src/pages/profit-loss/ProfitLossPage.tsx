import { Scale, TrendingDown, TrendingUp } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { DateRangeFilter, describeRange, rangeParams, type DateRangeValue } from '@/components/data/Filters'
import { humanize, MiniStat } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader, PageHeader, StatCard } from '@/components/ui/Card'
import { Badge, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { useBranchParam } from '@/hooks/useListQuery'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { escapeHtml, exportToExcel, exportToPdf, printHtml, printTable, type ExportColumn } from '@/lib/export'
import { formatCompactCurrency, formatCurrency } from '@/lib/format'
import { financeService } from '@/services/finance.service'
import type { BranchPerformance, CategoryAmount, ProfitLossLines } from '@/types/finance'
import { ChartEmpty, useChartColors } from '../finance/financeShared'

export function ProfitLossPage() {
  const branch = useBranchParam()
  const { selectedBranchId, selectedBranch, allLabel } = useBranch()
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_month' })
  const colors = useChartColors()

  const query = useAsync(
    () => financeService.profitLoss({ ...branch, ...rangeParams(range) }),
    [branch.branch_id, range.range, range.from, range.to],
  )

  const scopeLabel = selectedBranchId === ALL_BRANCHES ? allLabel : (selectedBranch?.name ?? 'Branch')
  const lines = query.data?.lines
  const loading = query.loading && !query.data

  const statementRows = useMemo(() => buildStatementRows(lines, query.data?.expenses_by_category ?? [], query.data?.other_income_by_category ?? []), [lines, query.data])

  const series = useMemo(
    () =>
      (query.data?.series ?? []).map((point) => ({
        ...point,
        income: point.revenue + point.other_income,
      })),
    [query.data?.series],
  )

  const branchColumns: Column<BranchPerformance>[] = [
    {
      key: 'name',
      header: 'Branch',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.name}</p>
          <p className="text-xs text-zinc-500">{row.code}</p>
        </div>
      ),
    },
    { key: 'revenue', header: 'Revenue', align: 'right', render: (row) => formatCurrency(row.revenue) },
    { key: 'cogs', header: 'COGS', align: 'right', hideOnMobile: true, render: (row) => formatCurrency(row.cogs) },
    { key: 'gross_profit', header: 'Gross profit', align: 'right', render: (row) => formatCurrency(row.gross_profit) },
    { key: 'expenses', header: 'Expenses', align: 'right', hideOnMobile: true, render: (row) => formatCurrency(row.expenses) },
    { key: 'other_income', header: 'Other income', align: 'right', hideOnMobile: true, render: (row) => formatCurrency(row.other_income) },
    {
      key: 'net_profit',
      header: 'Net profit',
      align: 'right',
      render: (row) => (
        <span className={row.net_profit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
          {formatCurrency(row.net_profit)}
        </span>
      ),
    },
  ]

  const exportColumns: ExportColumn<(typeof statementRows)[number]>[] = [
    { key: 'label', header: 'Line' },
    { key: 'amount', header: 'Amount', value: (row) => row.amount ?? '', text: (row) => (row.amount === null ? '' : formatCurrency(row.amount)), align: 'right' },
  ]

  const branchExport: ExportColumn<BranchPerformance>[] = [
    { key: 'name', header: 'Branch' },
    { key: 'code', header: 'Code' },
    { key: 'revenue', header: 'Revenue', value: (row) => row.revenue, text: (row) => formatCurrency(row.revenue), align: 'right' },
    { key: 'cogs', header: 'COGS', value: (row) => row.cogs, text: (row) => formatCurrency(row.cogs), align: 'right' },
    { key: 'gross_profit', header: 'Gross profit', value: (row) => row.gross_profit, text: (row) => formatCurrency(row.gross_profit), align: 'right' },
    { key: 'expenses', header: 'Expenses', value: (row) => row.expenses, text: (row) => formatCurrency(row.expenses), align: 'right' },
    { key: 'other_income', header: 'Other income', value: (row) => row.other_income, text: (row) => formatCurrency(row.other_income), align: 'right' },
    { key: 'net_profit', header: 'Net profit', value: (row) => row.net_profit, text: (row) => formatCurrency(row.net_profit), align: 'right' },
  ]

  const printStatement = () => {
    if (!lines) return
    const rows = statementRows
      .map((row) => {
        const label = escapeHtml(row.label)
        if (row.kind === 'heading') return `<tr><td colspan="2" style="padding-top:12px;font-weight:700">${label}</td></tr>`
        if (row.kind === 'total') {
          return `<tr><th>${label}</th><td style="text-align:right;font-weight:700">${formatCurrency(row.amount ?? 0)}</td></tr>`
        }
        return `<tr><td style="padding-left:${row.indent ? 16 : 0}px">${label}</td><td style="text-align:right">${row.amount === null ? '' : formatCurrency(row.amount)}</td></tr>`
      })
      .join('')
    printHtml(`Profit & Loss · ${describeRange(range)}`, `
      <h1>Profit &amp; Loss</h1>
      <p class="muted">${escapeHtml(`${scopeLabel} · ${describeRange(range)}${query.data?.range ? ` (${query.data.range.from} → ${query.data.range.to})` : ''}`)}</p>
      <table><tbody>${rows}</tbody></table>
      <p class="muted" style="margin-top:12px">Revenue excludes tax. Gross profit = revenue − COGS. Net profit = gross profit + other income − approved/paid expenses.</p>
    `)
  }

  return (
    <>
      <PageHeader
        eyebrow={<Badge tone="wine" dot>{scopeLabel}</Badge>}
        title="Profit & Loss"
        description="Revenue excludes tax. Gross profit = revenue − cost. Net profit = gross profit + other income − approved/paid expenses."
        actions={
          <>
            <DateRangeFilter value={range} onChange={setRange} />
            <ExportMenu
              meta={{ title: 'Profit & Loss', subtitle: `${scopeLabel} · ${describeRange(range)}`, filename: `profit-loss-${range.range}` }}
              columns={exportColumns}
              load={async () => statementRows.filter((row) => row.kind !== 'heading')}
              disabled={!lines}
            />
            <Button variant="outline" onClick={printStatement} disabled={!lines}>Print</Button>
          </>
        }
      />

      {query.error && !query.data ? (
        <Card><ErrorState message={errorMessage(query.error)} onRetry={query.reload} /></Card>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard label="Net revenue" value={formatCurrency(lines?.net_revenue)} icon={<TrendingUp />} accent="wine" loading={loading} hint="Excludes tax" />
            <StatCard label="Gross profit" value={formatCurrency(lines?.gross_profit)} icon={<Scale />} accent="gold" loading={loading} hint={lines?.gross_margin_percent != null ? `${lines.gross_margin_percent}% margin` : undefined} />
            <StatCard label="Expenses" value={formatCurrency(lines?.total_expenses)} icon={<TrendingDown />} accent="amber" loading={loading} />
            <StatCard
              label="Net profit"
              value={formatCurrency(lines?.net_profit)}
              icon={<Scale />}
              accent="emerald"
              loading={loading}
              hint={lines?.net_margin_percent != null ? `${lines.net_margin_percent}% of income` : undefined}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MiniStat label="Gross sales" value={formatCurrency(lines?.gross_sales)} icon={<TrendingUp />} tone="wine" loading={loading} />
            <MiniStat label="Returns" value={formatCurrency(lines?.returns)} icon={<TrendingDown />} tone="red" loading={loading} />
            <MiniStat label="COGS" value={formatCurrency(lines?.cogs)} icon={<Scale />} tone="amber" loading={loading} />
            <MiniStat label="Other income" value={formatCurrency(lines?.other_income)} icon={<TrendingUp />} tone="emerald" loading={loading} />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
            <Card className="overflow-hidden xl:col-span-2">
              <CardHeader title="Statement" description={`${describeRange(range)}${query.data?.range ? ` · ${query.data.range.from} → ${query.data.range.to}` : ''}`} />
              {loading ? (
                <div className="space-y-3 p-5"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-5/6" /><Skeleton className="h-4 w-4/6" /></div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <tbody>
                      {statementRows.map((row) => (
                        <tr
                          key={`${row.kind}-${row.label}`}
                          className={
                            row.kind === 'heading'
                              ? 'bg-zinc-50/80 dark:bg-white/[0.02]'
                              : row.kind === 'total'
                                ? 'border-t border-zinc-200 font-semibold dark:border-white/10'
                                : 'border-t border-zinc-100 dark:border-white/5'
                          }
                        >
                          <td className={`px-5 py-2.5 ${row.indent ? 'pl-9 text-zinc-600 dark:text-zinc-300' : 'text-zinc-900 dark:text-white'}`}>
                            {row.label}
                          </td>
                          <td className="px-5 py-2.5 text-right tabular-nums text-zinc-900 dark:text-white">
                            {row.amount === null || row.kind === 'heading' ? '' : formatCurrency(row.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex flex-wrap gap-2 border-t border-zinc-100 p-4 dark:border-white/5">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!lines}
                  onClick={() => void exportToExcel(
                    { title: 'Profit & Loss', subtitle: describeRange(range), filename: `profit-loss-${range.range}` },
                    exportColumns,
                    statementRows.filter((row) => row.kind !== 'heading'),
                  )}
                >
                  Excel
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!lines}
                  onClick={() => void exportToPdf(
                    { title: 'Profit & Loss', subtitle: `${scopeLabel} · ${describeRange(range)}`, filename: `profit-loss-${range.range}` },
                    exportColumns,
                    statementRows.filter((row) => row.kind !== 'heading'),
                  )}
                >
                  PDF
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!query.data?.branches.length}
                  onClick={() => printTable(
                    { title: 'P&L by branch', subtitle: describeRange(range), filename: 'pnl-branches' },
                    branchExport,
                    query.data?.branches ?? [],
                  )}
                >
                  Print branches
                </Button>
              </div>
            </Card>

            <Card className="xl:col-span-3">
              <CardHeader title="Trend" description="Income vs expenses over the selected period" />
              <div className="h-80 p-4 pt-2">
                {loading ? (
                  <Skeleton className="h-full w-full" />
                ) : !series.some((point) => point.income || point.expenses) ? (
                  <ChartEmpty icon={<Scale />} title="No P&L activity" description="Sales and expenses in this range will chart here." />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={series} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="plIncome" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#10b981" stopOpacity={0.35} />
                          <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="plExpense" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#d4af37" stopOpacity={0.3} />
                          <stop offset="100%" stopColor="#d4af37" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="plProfit" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#d4af37" stopOpacity={0.25} />
                          <stop offset="100%" stopColor="#d4af37" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
                      <XAxis dataKey="period" tick={{ fill: colors.axis, fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={28} />
                      <YAxis tickFormatter={(v: number) => formatCompactCurrency(v)} tick={{ fill: colors.axis, fontSize: 11 }} axisLine={false} tickLine={false} width={64} />
                      <Tooltip
                        contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
                        formatter={(value, name) => [formatCurrency(Number(value)), String(name)]}
                      />
                      <Legend />
                      <Area type="monotone" dataKey="income" name="Income" stroke="#10b981" strokeWidth={2} fill="url(#plIncome)" />
                      <Area type="monotone" dataKey="expenses" name="Expenses" stroke="#d4af37" strokeWidth={2} fill="url(#plExpense)" />
                      <Area type="monotone" dataKey="profit" name="Profit" stroke="#d4af37" strokeWidth={2} fill="url(#plProfit)" />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Card>
          </div>

          <Card className="overflow-hidden">
            <CardHeader
              title="Branch breakdown"
              description="Per-branch contribution for the selected range"
              action={
                <ExportMenu
                  meta={{ title: 'P&L by branch', subtitle: describeRange(range), filename: `pnl-branches-${range.range}` }}
                  columns={branchExport}
                  load={async () => query.data?.branches ?? []}
                  disabled={!query.data?.branches.length}
                />
              }
            />
            <DataTable
              columns={branchColumns}
              rows={query.data?.branches ?? []}
              rowKey={(row) => row.id}
              loading={loading}
              empty={{ icon: <Scale />, title: 'No branch figures', description: 'Branch P&L appears once there is activity.' }}
              dense
            />
          </Card>
        </div>
      )}
    </>
  )
}

interface StatementRow {
  label: string
  amount: number | null
  kind: 'line' | 'heading' | 'total'
  indent?: boolean
}

function buildStatementRows(lines: ProfitLossLines | undefined, expenses: CategoryAmount[], other: CategoryAmount[]): StatementRow[] {
  if (!lines) return []
  const rows: StatementRow[] = [
    { label: 'Sales', amount: null, kind: 'heading' },
    { label: 'Gross sales', amount: lines.gross_sales, kind: 'line' },
    { label: 'Less: returns', amount: -lines.returns, kind: 'line', indent: true },
    { label: 'Net sales', amount: lines.net_sales, kind: 'total' },
    { label: 'Less: tax collected', amount: -lines.tax, kind: 'line', indent: true },
    { label: 'Net revenue (ex-tax)', amount: lines.net_revenue, kind: 'total' },
    { label: 'Cost of goods sold', amount: -lines.cogs, kind: 'line' },
    { label: 'Gross profit', amount: lines.gross_profit, kind: 'total' },
    { label: 'Other income', amount: null, kind: 'heading' },
  ]
  if (other.length) {
    for (const row of other) rows.push({ label: row.category, amount: row.amount, kind: 'line', indent: true })
  }
  rows.push({ label: 'Total other income', amount: lines.other_income, kind: 'total' })
  rows.push({ label: 'Operating expenses', amount: null, kind: 'heading' })
  if (expenses.length) {
    for (const row of expenses) rows.push({ label: humanize(row.category), amount: -row.amount, kind: 'line', indent: true })
  }
  rows.push({ label: 'Total expenses', amount: -lines.total_expenses, kind: 'total' })
  rows.push({ label: 'Net profit', amount: lines.net_profit, kind: 'total' })
  return rows
}
