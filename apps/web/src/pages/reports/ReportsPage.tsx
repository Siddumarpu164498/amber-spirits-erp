import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { BarChart3, FileSpreadsheet } from 'lucide-react'
import { useMemo, useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import {
  DateRangeFilter,
  describeRange,
  rangeParams,
  SearchInput,
  type DateRangeValue,
} from '@/components/data/Filters'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader, PageHeader } from '@/components/ui/Card'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { useTheme } from '@/context/ThemeContext'
import { useAsync } from '@/hooks/useAsync'
import { useDebounce } from '@/hooks/useDebounce'
import { useBranchParam } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import {
  formatCompactCurrency,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
  cn,
} from '@/lib/format'
import type { ExportColumn } from '@/lib/export'
import { reportService } from '@/services/report.service'
import type {
  ProfitLossStatement,
  ReportColumn,
  ReportGroup,
  ReportResult,
  ReportRow,
  ReportTypeInfo,
} from '@/types/reports'

const GROUP_ORDER: ReportGroup[] = ['Sales', 'Inventory', 'Purchasing', 'People', 'Finance', 'Fleet', 'System']

function formatCell(column: ReportColumn, value: unknown) {
  if (value === null || value === undefined || value === '') return '—'
  switch (column.type) {
    case 'money':
      return formatCurrency(Number(value))
    case 'number':
      return formatNumber(Number(value))
    case 'percent':
      return `${formatNumber(Number(value))}%`
    case 'date':
      return formatDate(String(value))
    case 'datetime':
      return formatDateTime(String(value))
    case 'status':
      return humanize(String(value))
    default:
      return String(value)
  }
}

export function ReportsPage() {
  const branch = useBranchParam()
  const { selectedBranchId, allLabel, selectedBranch } = useBranch()
  const { data: reportTypes, loading: typesLoading, error: typesError, reload: reloadTypes } = useAsync(
    () => reportService.list(),
    [],
  )

  const [selectedType, setSelectedType] = useState<string | null>(null)
  const [dateRange, setDateRange] = useState<DateRangeValue>({ range: 'this_month' })
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const pageSize = 50
  const debouncedSearch = useDebounce(search.trim())

  const selectedMeta = reportTypes?.find((r) => r.type === selectedType) ?? null

  const reportQuery = useMemo(() => {
    if (!selectedType) return null
    return {
      type: selectedType,
      params: {
        ...branch,
        ...(selectedMeta?.uses_dates === false ? {} : rangeParams(dateRange)),
        search: debouncedSearch || undefined,
        page,
        pageSize,
      },
    }
  }, [selectedType, branch, selectedMeta?.uses_dates, dateRange, debouncedSearch, page, pageSize])

  const { data: reportPage, loading, error, reload } = useAsync(
    async () => {
      if (!reportQuery) return null
      return reportService.get(reportQuery.type, reportQuery.params)
    },
    [reportQuery?.type, selectedBranchId, dateRange.range, dateRange.from, dateRange.to, debouncedSearch, page],
    !!selectedType,
  )

  const grouped = useMemo(() => {
    const map = new Map<ReportGroup, ReportTypeInfo[]>()
    for (const group of GROUP_ORDER) map.set(group, [])
    for (const item of reportTypes ?? []) {
      const list = map.get(item.group) ?? []
      list.push(item)
      map.set(item.group, list)
    }
    return [...map.entries()].filter(([, items]) => items.length > 0)
  }, [reportTypes])

  const result = reportPage?.data ?? null
  const scopeLabel = selectedBranchId === ALL_BRANCHES ? allLabel : (selectedBranch?.name ?? 'Branch')

  const tableColumns: Column<ReportRow>[] = useMemo(() => {
    if (!result) return []
    return result.columns.map((column) => ({
      key: column.key,
      header: column.label,
      align: column.type === 'money' || column.type === 'number' || column.type === 'percent' ? 'right' : 'left',
      render: (row) =>
        column.type === 'status' ? (
          <Badge tone={toneFor(String(row[column.key] ?? ''))}>{formatCell(column, row[column.key])}</Badge>
        ) : (
          formatCell(column, row[column.key])
        ),
    }))
  }, [result])

  const exportColumns: ExportColumn<ReportRow>[] = useMemo(() => {
    if (!result) return []
    return result.columns.map((column) => ({
      key: column.key,
      header: column.label,
      align: column.type === 'money' || column.type === 'number' || column.type === 'percent' ? 'right' : 'left',
      value: (row) => {
        const raw = row[column.key]
        if (raw === null || raw === undefined) return null
        if (column.type === 'money' || column.type === 'number' || column.type === 'percent') return Number(raw)
        return String(raw)
      },
      text: (row) => formatCell(column, row[column.key]),
    }))
  }, [result])

  const selectReport = (type: string) => {
    setSelectedType(type)
    setPage(1)
    setSearch('')
  }

  if (typesError && !reportTypes) {
    return (
      <>
        <PageHeader title="Reports" description="Operational and financial reports across your branches." />
        <Card>
          <ErrorState message={errorMessage(typesError)} onRetry={reloadTypes} />
        </Card>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title="Reports"
        description={`Generate branch and company reports for ${scopeLabel}.`}
        actions={
          selectedType && result ? (
            <ExportMenu
              meta={{
                title: result.title,
                subtitle: `${scopeLabel} · ${describeRange(dateRange)}`,
                filename: `${result.type}-report`,
              }}
              columns={exportColumns}
              load={async () => {
                const exported = await reportService.get(selectedType, {
                  ...branch,
                  ...(selectedMeta?.uses_dates === false ? {} : rangeParams(dateRange)),
                  search: debouncedSearch || undefined,
                  export: 'true',
                })
                return exported.data.rows
              }}
            />
          ) : undefined
        }
      />

      {!selectedType ? (
        typesLoading && !reportTypes ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Card key={i} className="space-y-3 p-5">
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
              </Card>
            ))}
          </div>
        ) : !reportTypes?.length ? (
          <Card>
            <EmptyState
              icon={<FileSpreadsheet />}
              title="No reports available"
              description="Your role does not include any report permissions."
            />
          </Card>
        ) : (
          <div className="space-y-8">
            {grouped.map(([group, items]) => (
              <section key={group}>
                <h2 className="mb-3 text-sm font-semibold tracking-wide text-zinc-500 uppercase">{group}</h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {items.map((item) => (
                    <button
                      key={item.type}
                      type="button"
                      onClick={() => selectReport(item.type)}
                      className="surface group flex items-start gap-3 p-5 text-left transition hover:-translate-y-0.5 hover:shadow-lg hover:shadow-zinc-900/5"
                    >
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-wine-50 text-wine-700 dark:bg-wine-500/10 dark:text-wine-300">
                        <BarChart3 className="size-5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block font-semibold text-zinc-900 dark:text-white">{item.title}</span>
                        <span className="mt-1 block text-xs text-zinc-500">
                          {item.uses_dates ? 'Date-filtered' : 'Point-in-time'} · Header branch applies
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setSelectedType(null)}>
                All reports
              </Button>
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">{selectedMeta?.title ?? result?.title}</h2>
              <Badge tone="neutral">{scopeLabel}</Badge>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              {selectedMeta?.uses_dates !== false && (
                <DateRangeFilter
                  value={dateRange}
                  onChange={(value) => {
                    setDateRange(value)
                    setPage(1)
                  }}
                />
              )}
              <SearchInput
                value={search}
                onChange={(value) => {
                  setSearch(value)
                  setPage(1)
                }}
                placeholder="Search rows…"
                className="sm:w-56"
              />
            </div>
          </div>

          {error && !result ? (
            <Card>
              <ErrorState message={errorMessage(error)} onRetry={reload} />
            </Card>
          ) : (
            <>
              {result?.statement && <StatementView statement={result.statement} />}
              {result && <ReportChart result={result} />}
              <Card>
                <DataTable
                  columns={tableColumns}
                  rows={result?.rows}
                  rowKey={(row) => Object.values(row).map(String).join('|')}
                  loading={loading}
                  error={error}
                  onRetry={reload}
                  empty={{
                    icon: <FileSpreadsheet />,
                    title: 'No rows for this report',
                    description: 'Try a different date range, branch or search term.',
                  }}
                  pagination={
                    reportPage
                      ? {
                          page: reportPage.pagination.page,
                          pageSize: reportPage.pagination.pageSize,
                          total: reportPage.pagination.total,
                          onChange: setPage,
                        }
                      : undefined
                  }
                  footer={
                    result?.totals ? (
                      <tr className="border-t border-zinc-200 bg-zinc-50/80 font-semibold dark:border-white/10 dark:bg-white/[0.03]">
                        {result.columns.map((column, index) => (
                          <td
                            key={column.key}
                            className={cn(
                              'px-4 py-3',
                              column.type === 'money' || column.type === 'number' || column.type === 'percent'
                                ? 'text-right'
                                : 'text-left',
                            )}
                          >
                            {index === 0 && !column.total
                              ? 'Totals'
                              : column.total && result.totals
                                ? formatCell(column, result.totals[column.key])
                                : ''}
                          </td>
                        ))}
                      </tr>
                    ) : undefined
                  }
                />
              </Card>
            </>
          )}
        </div>
      )}
    </>
  )
}

function StatementView({ statement }: { statement: ProfitLossStatement }) {
  const lines = statement.lines
  const rows: { label: string; value: number | null; emphasize?: boolean; muted?: boolean }[] = [
    { label: 'Gross sales', value: lines.gross_sales },
    { label: 'Returns', value: -lines.returns, muted: true },
    { label: 'Net sales', value: lines.net_sales },
    { label: 'Tax', value: lines.tax, muted: true },
    { label: 'Net revenue (ex tax)', value: lines.net_revenue, emphasize: true },
    { label: 'Cost of goods', value: -lines.cogs, muted: true },
    { label: 'Gross profit', value: lines.gross_profit, emphasize: true },
    { label: 'Other income', value: lines.other_income },
    { label: 'Expenses', value: -lines.total_expenses, muted: true },
    { label: 'Net profit', value: lines.net_profit, emphasize: true },
  ]

  return (
    <Card>
      <CardHeader
        title="Profit & loss statement"
        description={
          lines.gross_margin_percent != null
            ? `Gross margin ${lines.gross_margin_percent}% · Net margin ${lines.net_margin_percent ?? '—'}%`
            : undefined
        }
      />
      <div className="grid grid-cols-1 gap-6 p-5 sm:grid-cols-2 sm:p-6">
        <dl className="space-y-2 text-sm">
          {rows.map((row) => (
            <div
              key={row.label}
              className={cn(
                'flex items-center justify-between gap-4 border-b border-zinc-100 py-2 dark:border-white/5',
                row.emphasize && 'font-semibold text-zinc-900 dark:text-white',
                row.muted && 'text-zinc-500',
              )}
            >
              <dt>{row.label}</dt>
              <dd className={cn(row.value != null && row.value < 0 && 'text-red-600')}>
                {row.value == null ? '—' : formatCurrency(row.value)}
              </dd>
            </div>
          ))}
        </dl>
        <div className="space-y-4">
          {!!statement.expenses_by_category.length && (
            <div>
              <h4 className="mb-2 text-xs font-semibold tracking-wide text-zinc-500 uppercase">Expenses by category</h4>
              <ul className="space-y-1.5 text-sm">
                {statement.expenses_by_category.map((row) => (
                  <li key={row.category} className="flex justify-between gap-3">
                    <span className="capitalize text-zinc-600 dark:text-zinc-300">{humanize(row.category)}</span>
                    <span className="font-medium">{formatCurrency(row.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!!statement.other_income_by_category.length && (
            <div>
              <h4 className="mb-2 text-xs font-semibold tracking-wide text-zinc-500 uppercase">Other income</h4>
              <ul className="space-y-1.5 text-sm">
                {statement.other_income_by_category.map((row) => (
                  <li key={row.category} className="flex justify-between gap-3">
                    <span className="text-zinc-600 dark:text-zinc-300">{row.category}</span>
                    <span className="font-medium">{formatCurrency(row.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </Card>
  )
}

function ReportChart({ result }: { result: ReportResult }) {
  const colors = useChartColors()
  if (result.type === 'daily_sales' || result.type === 'monthly_sales') {
    const key = result.type === 'daily_sales' ? 'day' : 'month'
    const aggregated = new Map<string, number>()
    for (const row of result.rows) {
      const period = String(row[key] ?? '')
      aggregated.set(period, (aggregated.get(period) ?? 0) + Number(row.net_sales ?? 0))
    }
    const data = [...aggregated.entries()].map(([period, net_sales]) => ({ period, net_sales })).reverse()
    if (!data.some((d) => d.net_sales > 0)) return null
    return (
      <Card>
        <CardHeader title="Sales trend" description={result.title} />
        <div className="h-[260px] px-2 pt-4 pb-4 sm:px-4">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="reportSalesFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#b52f56" stopOpacity={0.3} />
                  <stop offset="100%" stopColor="#b52f56" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
              <XAxis dataKey="period" tick={{ fill: colors.axis, fontSize: 12 }} axisLine={false} tickLine={false} minTickGap={20} />
              <YAxis tickFormatter={(v: number) => formatCompactCurrency(v)} tick={{ fill: colors.axis, fontSize: 12 }} axisLine={false} tickLine={false} width={70} />
              <Tooltip
                contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
                formatter={(value) => [formatCurrency(Number(value)), 'Net sales']}
              />
              <Area type="monotone" dataKey="net_sales" stroke="#b52f56" strokeWidth={2.5} fill="url(#reportSalesFill)" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </Card>
    )
  }

  if (result.type === 'branch_comparison') {
    const data = result.rows.map((row) => ({
      branch: String(row.branch ?? ''),
      net_sales: Number(row.net_sales ?? 0),
    }))
    if (!data.some((d) => d.net_sales > 0)) return null
    return (
      <Card>
        <CardHeader title="Branch comparison" description="Net sales by branch" />
        <div className="h-[260px] px-2 pt-4 pb-4 sm:px-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
              <XAxis dataKey="branch" tick={{ fill: colors.axis, fontSize: 11 }} axisLine={false} tickLine={false} interval={0} angle={-20} textAnchor="end" height={60} />
              <YAxis tickFormatter={(v: number) => formatCompactCurrency(v)} tick={{ fill: colors.axis, fontSize: 12 }} axisLine={false} tickLine={false} width={70} />
              <Tooltip
                contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
                formatter={(value) => [formatCurrency(Number(value)), 'Net sales']}
              />
              <Bar dataKey="net_sales" fill="#b52f56" radius={[8, 8, 0, 0]} maxBarSize={48} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
    )
  }

  return null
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
