import { Building2, Package, Tags } from 'lucide-react'
import {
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
import { humanize } from '@/components/data/Stats'
import { Card, CardHeader } from '@/components/ui/Card'
import { EmptyState, ErrorState } from '@/components/ui/Feedback'
import { useTheme } from '@/context/ThemeContext'
import { useCanSeeCost } from '@/hooks/useCanSeeCost'
import { formatCompactCurrency, formatCurrency, formatNumber } from '@/lib/format'
import type { InventorySummary } from '@/types/inventory'
import { PIE_COLORS } from './shared'

export function OverviewTab({
  summary,
  loading,
  error,
  onRetry,
}: {
  summary: InventorySummary | null
  loading: boolean
  error: unknown
  onRetry: () => void
}) {
  const { resolved } = useTheme()
  const seeCost = useCanSeeCost()
  const dark = resolved === 'dark'
  const colors = {
    grid: dark ? '#3f3f46' : '#e4e4e7',
    axis: dark ? '#a1a1aa' : '#71717a',
    tooltipBg: dark ? '#18181b' : '#fff',
    tooltipBorder: dark ? '#3f3f46' : '#e4e4e7',
    text: dark ? '#fafafa' : '#18181b',
  }

  if (error && !summary) {
    return <ErrorState message={String(error instanceof Error ? error.message : 'Failed to load summary')} onRetry={onRetry} />
  }

  const byBranch = summary?.by_branch ?? []
  const byCategory = summary?.by_category ?? []

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title="Stock by branch" description="Units and retail value across branches" />
        <div className="h-64 p-4 pt-0">
          {!byBranch.length && !loading ? (
            <EmptyState icon={<Building2 />} title="No branch stock" description="Stock appears here once inventory is assigned to branches." />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={byBranch} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
                <XAxis dataKey="code" tick={{ fill: colors.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: colors.axis, fontSize: 11 }} axisLine={false} tickLine={false} width={40} />
                <Tooltip
                  contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
                  formatter={(value, name) => [
                    name === 'units' ? formatNumber(Number(value)) : formatCurrency(Number(value)),
                    name === 'units' ? 'Units' : 'Retail value',
                  ]}
                  labelFormatter={(_, payload) => {
                    const row = payload?.[0]?.payload as { name?: string; code?: string } | undefined
                    return row ? `${row.name} (${row.code})` : ''
                  }}
                />
                <Bar dataKey="units" fill="#d4af37" radius={[6, 6, 0, 0]} maxBarSize={40} name="units" />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="Stock by category" description="Unit mix across product categories" />
        <div className="h-64 p-4 pt-0">
          {!byCategory.length && !loading ? (
            <EmptyState icon={<Tags />} title="No category breakdown" description="Category totals appear when products have categories." />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={byCategory} dataKey="units" nameKey="category" innerRadius="55%" outerRadius="85%" paddingAngle={3} stroke="none">
                  {byCategory.map((row, index) => (
                    <Cell key={row.category} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
                  formatter={(value, name) => [formatNumber(Number(value)), humanize(String(name))]}
                />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
        {byCategory.length > 0 && (
          <ul className="flex flex-wrap gap-3 border-t border-zinc-100 px-4 py-3 dark:border-white/5">
            {byCategory.slice(0, 8).map((row, index) => (
              <li key={row.category} className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300">
                <span className="size-2.5 rounded-full" style={{ background: PIE_COLORS[index % PIE_COLORS.length] }} />
                {row.category || 'Uncategorised'} · {formatNumber(row.units)}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader title="Category value" description={seeCost ? 'Cost vs retail by category' : 'Retail value by category'} />
        <div className="h-64 p-4 pt-0">
          {!byCategory.length && !loading ? (
            <EmptyState icon={<Package />} title="Nothing to chart" description="Assign categories to see value breakdown." />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={byCategory} margin={{ top: 8, right: 8, left: 0, bottom: 28 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
                <XAxis
                  dataKey="category"
                  tickFormatter={(v) => humanize(String(v))}
                  tick={{ fill: colors.axis, fontSize: 10 }}
                  angle={-30}
                  textAnchor="end"
                  interval="preserveStartEnd"
                  height={48}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v: number) => formatCompactCurrency(v).replace('₹', '')}
                  tick={{ fill: colors.axis, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={56}
                />
                <Tooltip
                  contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
                  formatter={(value, name) => [formatCurrency(Number(value)), name === 'cost_value' ? 'Cost' : 'Retail']}
                />
                {seeCost && <Bar dataKey="cost_value" fill="#d4af37" radius={[4, 4, 0, 0]} maxBarSize={28} name="cost_value" />}
                <Bar dataKey="retail_value" fill="#d4af37" radius={[4, 4, 0, 0]} maxBarSize={28} name="retail_value" />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </Card>
    </div>
  )
}
