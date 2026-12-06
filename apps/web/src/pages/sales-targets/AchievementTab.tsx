import { AlertTriangle, Package, Percent, Target } from 'lucide-react'
import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { FilterBar } from '@/components/data/Filters'
import { MiniStat } from '@/components/data/Stats'
import { Card, CardHeader } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { useAuth } from '@/context/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import type { ExportColumn } from '@/lib/export'
import { salesTargetsService } from '@/services/sales-targets.service'
import type { AchievementBasis, AchievementTargetRow, SalesTargetsMeta } from '@/types/sales-targets'
import { ChartEmpty, useChartColors } from '../finance/financeShared'
import {
  AchievementBar,
  achievementTone,
  CHART_COLORS,
  DepotSelect,
  formatCases,
  periodLabel,
  periodToInput,
  type Period,
} from './salesTargetsShared'

export function AchievementTab({ period, meta }: { period: Period; meta: SalesTargetsMeta | null }) {
  const { can } = useAuth()
  const colors = useChartColors()
  const [basis, setBasis] = useState<AchievementBasis>('latest')
  const [depotId, setDepotId] = useState('')
  const [userId, setUserId] = useState('')
  const showPeople = can('sales_targets.update') && (meta?.people.length ?? 0) > 1

  const query = useAsync(
    () =>
      salesTargetsService.achievement({
        year: period.year,
        month: period.month,
        basis,
        depot_id: depotId || undefined,
        user_id: userId || undefined,
      }),
    [period.year, period.month, basis, depotId, userId],
  )
  const data = query.data
  const loading = query.loading && !data
  const summary = data?.summary
  const chartRows = (data?.depots ?? []).map((row) => ({ ...row, name: row.depot_name }))

  const columns: Column<AchievementTargetRow>[] = [
    {
      key: 'depot',
      header: 'Depot / target',
      render: (row) => (
        <div className="min-w-0">
          <p className="font-medium text-zinc-900 dark:text-white">{row.depot_name}</p>
          <p className="text-xs text-zinc-500">
            {row.user_name ?? 'Depot target'} · {row.brand_name ?? 'All brands'}
          </p>
          <p className="text-[11px] text-zinc-400 md:hidden">
            {formatCases(row.actual_cases)} / {formatCases(row.target_cases)} cases
          </p>
        </div>
      ),
    },
    { key: 'region', header: 'Region', hideOnMobile: true, render: (row) => row.region_name },
    { key: 'target', header: 'Target', align: 'right', hideOnMobile: true, render: (row) => formatCases(row.target_cases) },
    { key: 'actual', header: 'Actual', align: 'right', hideOnMobile: true, render: (row) => formatCases(row.actual_cases) },
    {
      key: 'gap',
      header: 'Gap',
      align: 'right',
      hideOnMobile: true,
      render: (row) => (row.gap_cases > 0 ? formatCases(row.gap_cases) : <Badge tone="success">Met</Badge>),
    },
    { key: 'progress', header: 'Achievement', render: (row) => <AchievementBar pct={row.achievement_pct} /> },
  ]

  const exportColumns: ExportColumn<AchievementTargetRow>[] = [
    { key: 'region_name', header: 'Region' },
    { key: 'depot_name', header: 'Depot' },
    { key: 'user_name', header: 'Sales person', value: (row) => row.user_name ?? 'Depot target', text: (row) => row.user_name ?? 'Depot target' },
    { key: 'brand_name', header: 'Brand', value: (row) => row.brand_name ?? 'All brands', text: (row) => row.brand_name ?? 'All brands' },
    { key: 'target_cases', header: 'Target (cases)', value: (row) => row.target_cases, align: 'right' },
    { key: 'actual_cases', header: 'Actual (cases)', value: (row) => row.actual_cases, align: 'right' },
    { key: 'achievement_pct', header: 'Achievement %', value: (row) => row.achievement_pct, align: 'right' },
  ]

  const sourceNote = !data
    ? undefined
    : data.reports.length === 0
      ? 'No government sheet saved for this month yet — actuals show as zero.'
      : basis === 'latest'
        ? `Actual = latest government sheet (${data.as_of}).`
        : `Actual = sum of ${data.reports.length} government sheet${data.reports.length === 1 ? '' : 's'} this month.`

  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniStat label="Total target" value={`${formatCases(summary?.target_cases)} cs`} icon={<Target />} tone="wine" loading={loading} hint={`${summary?.depots ?? 0} depots`} />
        <MiniStat label="Actual offtake" value={`${formatCases(summary?.actual_cases)} cs`} icon={<Package />} tone="sky" loading={loading} hint={data?.as_of ? `As on ${data.as_of}` : 'No sheet yet'} />
        <MiniStat
          label="Achievement"
          value={`${(summary?.achievement_pct ?? 0).toFixed(1)}%`}
          icon={<Percent />}
          tone={summary ? (achievementTone(summary.achievement_pct) === 'success' ? 'emerald' : achievementTone(summary.achievement_pct) === 'warning' ? 'amber' : 'red') : 'wine'}
          loading={loading}
        />
        <MiniStat label="Depots below 80%" value={String(summary?.depots_below_80 ?? 0)} icon={<AlertTriangle />} tone={(summary?.depots_below_80 ?? 0) > 0 ? 'red' : 'emerald'} loading={loading} />
      </div>

      <Card className="mb-5">
        <CardHeader title="Target vs actual by depot" description={sourceNote ?? periodLabel(period)} />
        <div className="p-4 pt-2">
          {!chartRows.length ? (
            <div className="h-56">
              <ChartEmpty icon={<Target />} title="No targets for this month" description="Targets set for the month appear here with the depot offtake." />
            </div>
          ) : (
            <div style={{ height: Math.max(220, chartRows.length * 44 + 60) }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartRows} layout="vertical" margin={{ top: 4, right: 12, left: 0, bottom: 0 }} barGap={2}>
                  <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} horizontal={false} />
                  <XAxis type="number" tick={{ fill: colors.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="name" width={104} tick={{ fill: colors.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    cursor={{ fill: colors.grid }}
                    contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
                    formatter={(value, name) => [`${formatCases(Number(value))} cases`, String(name)]}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="target_cases" name="Target" fill="#a1a1aa" radius={[0, 4, 4, 0]} maxBarSize={16} isAnimationActive={false} />
                  <Bar dataKey="actual_cases" name="Actual" fill="#10b981" radius={[0, 4, 4, 0]} maxBarSize={16} isAnimationActive={false}>
                    {chartRows.map((row) => (
                      <Cell key={row.depot_id} fill={CHART_COLORS[achievementTone(row.achievement_pct)]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </Card>

      <Card className="overflow-hidden">
        <FilterBar
          actions={
            <ExportMenu
              meta={{ title: 'Sales target achievement', subtitle: periodLabel(period), filename: `target-achievement-${periodToInput(period)}` }}
              columns={exportColumns}
              load={async () => data?.targets ?? []}
            />
          }
        >
          <Select value={basis} onChange={(e) => setBasis(e.target.value as AchievementBasis)} wrapperClassName="sm:w-56" aria-label="Actual basis">
            <option value="latest">Actual: latest sheet (month to date)</option>
            <option value="sum">Actual: sum of all sheets</option>
          </Select>
          <DepotSelect regions={meta?.regions ?? []} value={depotId} onChange={setDepotId} allowAll wrapperClassName="sm:w-48" />
          {showPeople && (
            <Select value={userId} onChange={(e) => setUserId(e.target.value)} wrapperClassName="sm:w-48" aria-label="Sales person">
              <option value="">Everyone</option>
              <option value="none">Depot-level targets</option>
              {meta?.people.map((person) => (
                <option key={person.id} value={person.id}>{person.full_name}</option>
              ))}
            </Select>
          )}
        </FilterBar>
        <DataTable
          columns={columns}
          rows={data?.targets}
          rowKey={(row) => row.id}
          loading={query.loading}
          error={query.error}
          onRetry={query.reload}
          empty={{
            icon: <Target />,
            title: 'No targets for this month',
            description: can('sales_targets.update') ? 'Add targets in the Targets tab, or copy last month’s.' : 'Your manager has not set targets for this month yet.',
          }}
        />
      </Card>
    </>
  )
}
