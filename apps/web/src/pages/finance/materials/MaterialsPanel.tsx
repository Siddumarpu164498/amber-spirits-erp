import { Boxes, ChevronDown, ChevronUp, Plus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DataTable, type Column } from '@/components/data/DataTable'
import { Button } from '@/components/ui/Button'
import { Card, StatCard } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { Badge, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { financeMaterialsService } from '@/services/finance-materials.service'
import type { MaterialStockPeriod } from '@/types/finance-materials'
import { FinanceRulesBanner } from '../FinanceRulesBanner'
import { todayIso } from '../financeShared'
import { FinanceRulesCard } from './FinanceRulesCard'
import { seedAhwStockForPeriod } from './ahwStockSeed'
import { MaterialStockStatement } from './MaterialStockStatement'
import { statementShortDate } from './materialStatementTemplate'

export function MaterialsPanel() {
  const { can } = useAuth()
  const canCreate = can('materials.create') || can('finance.create')
  const [searchParams, setSearchParams] = useSearchParams()
  const paramPeriod = searchParams.get('period')

  const [activePeriodId, setActivePeriodId] = useState<string | null>(paramPeriod)
  const [registerOpen, setRegisterOpen] = useState(false)
  const [periodModal, setPeriodModal] = useState(false)
  const [periodStart, setPeriodStart] = useState(() => monthBounds(todayIso()).start)
  const [periodEnd, setPeriodEnd] = useState(() => monthBounds(todayIso()).end)
  const [statementLabel, setStatementLabel] = useState(() => {
    const { start, end } = monthBounds(todayIso())
    return `AMBER STOCK STATEMENT ${statementShortDate(start)} To ${statementShortDate(end)}`
  })
  const [brandSection, setBrandSection] = useState('AHW Whisky Stocks')

  const toast = useToast()
  const list = useListQuery([])

  const dash = useAsync(() => financeMaterialsService.materialsDashboard(), [])
  const rules = useAsync(() => financeMaterialsService.rules(), [])
  const periods = useAsync(
    () => financeMaterialsService.listPeriods({ page: list.page, pageSize: 50 }),
    [list.page],
  )

  const periodList = periods.data?.data ?? []

  const activePeriod = useMemo(
    () => periodList.find((p) => p.id === activePeriodId) ?? null,
    [activePeriodId, periodList],
  )

  useEffect(() => {
    if (paramPeriod) {
      setActivePeriodId(paramPeriod)
    }
  }, [paramPeriod])

  /** Open the latest draft period automatically so the Excel sheet is visible. */
  useEffect(() => {
    if (activePeriodId || !periodList.length) return
    const draft = periodList.find((p) => p.status === 'draft') ?? periodList[0]
    if (draft) selectPeriod(draft.id)
  }, [activePeriodId, periodList])

  const selectPeriod = (id: string) => {
    setActivePeriodId(id)
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.set('period', id)
      return next
    })
  }

  const warnings = [...(dash.data?.warnings ?? []), ...(rules.data?.warnings ?? [])]

  const createPeriod = async () => {
    if (!periodEnd) {
      toast.error('Period end required', 'Choose the statement end date')
      return
    }
    if (periodStart && periodStart > periodEnd) {
      toast.error('Check the dates', 'The period start must be on or before the period end')
      return
    }
    try {
      const { id } = await financeMaterialsService.createPeriod({
        period_start: periodStart || null,
        period_end: periodEnd,
        statement_label: statementLabel.trim() || null,
        brand_section: brandSection.trim() || null,
      })
      setPeriodModal(false)
      try {
        await seedAhwStockForPeriod(id)
      } catch (seedErr) {
        toast.error('Period created but template rows failed', errorMessage(seedErr))
      }
      toast.success('Period created', 'Full AHW Amber Excel layout loaded below.')
      void periods.reload()
      void dash.reload()
      selectPeriod(id)
    } catch (err) {
      toast.error('Could not create period', errorMessage(err))
    }
  }

  const periodColumns: Column<MaterialStockPeriod>[] = [
    { key: 'statement_label', header: 'Statement', render: (r) => r.statement_label || r.brand_section || '—' },
    { key: 'unit_name', header: 'Unit', render: (r) => r.unit_name ?? '—' },
    { key: 'period_start', header: 'From', render: (r) => r.period_start ?? '—' },
    { key: 'period_end', header: 'To' },
    { key: 'status', header: 'Status', render: (r) => <Badge tone={r.status === 'draft' ? 'neutral' : 'wine'}>{r.status}</Badge> },
    {
      key: 'open',
      header: '',
      align: 'right',
      render: (r) => (
        <Button size="sm" variant="ghost" onClick={() => selectPeriod(r.id)}>
          View sheet
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-5">
      <FinanceRulesBanner warnings={[...new Set(warnings)]} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Stock periods" value={dash.data?.data?.periods != null ? formatNumber(dash.data.data.periods) : '…'} icon={<Boxes />} loading={dash.loading} />
        <StatCard
          label="Material lines"
          value={dash.data?.data?.line_count != null ? formatNumber(dash.data.data.line_count) : '…'}
          icon={<Boxes />}
          loading={dash.loading}
        />
        <StatCard
          label="Draft periods"
          value={dash.data?.data?.draft_periods != null ? formatNumber(dash.data.data.draft_periods) : '…'}
          icon={<Boxes />}
          loading={dash.loading}
        />
        <StatCard
          label="Unconfirmed rules"
          value={dash.data?.data?.rules_unconfirmed != null ? formatNumber(dash.data.data.rules_unconfirmed) : '—'}
          icon={<Boxes />}
          loading={dash.loading}
        />
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-[200px] flex-1">
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-zinc-500">Active stock period</label>
            {periods.loading && !periodList.length ? (
              <Skeleton className="h-10 w-full max-w-md" />
            ) : periodList.length ? (
              <Select
                className="w-full max-w-xl"
                value={activePeriodId ?? ''}
                onChange={(e) => selectPeriod(e.target.value)}
                aria-label="Select stock period"
              >
                {periodList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {periodOptionLabel(p)}
                  </option>
                ))}
              </Select>
            ) : (
              <p className="text-sm text-zinc-500">No periods yet — create one to show the Amber stock sheet.</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {canCreate ? (
              <Button size="sm" onClick={() => setPeriodModal(true)}>
                <Plus className="size-4" />
                New period
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={() => setRegisterOpen((o) => !o)}>
              {registerOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
              All periods
            </Button>
          </div>
        </div>

        {activePeriod ? (
          <dl className="mt-4 grid gap-2 border-t border-zinc-100 pt-4 text-sm dark:border-zinc-800 sm:grid-cols-2 lg:grid-cols-4">
            <DetailField label="Statement" value={activePeriod.statement_label || '—'} strong />
            <DetailField label="Whisky section" value={activePeriod.brand_section || 'AHW Whisky Stocks'} />
            <DetailField
              label="Period"
              value={`${statementShortDate(activePeriod.period_start)} → ${statementShortDate(activePeriod.period_end)}`}
            />
            <div>
              <dt className="text-xs font-medium text-zinc-500">Status</dt>
              <dd className="mt-0.5">
                <Badge tone={activePeriod.status === 'draft' ? 'neutral' : 'wine'}>{activePeriod.status}</Badge>
              </dd>
            </div>
          </dl>
        ) : null}
      </Card>

      <MaterialStockStatement periodId={activePeriodId} />

      {can('settings.update') && rules.data ? (
        <FinanceRulesCard rules={rules.data.data} modes={rules.data.modes} onChanged={() => { void rules.reload(); void dash.reload() }} />
      ) : null}

      {registerOpen ? (
        <Card className="p-4">
          <h3 className="mb-3 text-sm font-semibold">Stock period register</h3>
          {periods.loading ? (
            <Skeleton className="h-32" />
          ) : (
            <DataTable
              columns={periodColumns}
              rows={periodList}
              rowKey={(row) => row.id}
              onRowClick={(row) => selectPeriod(row.id)}
              empty={{ title: 'No stock periods', description: 'Create a period to use the workbook.' }}
            />
          )}
        </Card>
      ) : null}

      <Modal open={periodModal} onClose={() => setPeriodModal(false)} title="New stock period">
        <Input label="Statement label" value={statementLabel} onChange={(e) => setStatementLabel(e.target.value)} />
        <Input label="Sub-header (whisky stocks row)" value={brandSection} onChange={(e) => setBrandSection(e.target.value)} />
        <Input label="Period start" type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} />
        <Input label="Period end" type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} required />
        <Button className="mt-4 w-full" onClick={() => void createPeriod()}>
          Create & show sheet
        </Button>
      </Modal>
    </div>
  )
}

/** First and last day of the month containing `date` (YYYY-MM-DD). */
function monthBounds(date: string) {
  const [year, month] = date.split('-').map(Number)
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const mm = String(month).padStart(2, '0')
  return { start: `${year}-${mm}-01`, end: `${year}-${mm}-${String(last).padStart(2, '0')}` }
}

function periodOptionLabel(p: MaterialStockPeriod) {
  const label = p.statement_label || p.brand_section || 'Stock period'
  const end = p.period_end
  return `${label.slice(0, 60)}${label.length > 60 ? '…' : ''} · ${end} · ${p.status}`
}

function DetailField({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <dt className="text-xs font-medium text-zinc-500">{label}</dt>
      <dd className={strong ? 'font-medium text-zinc-900 dark:text-white' : ''}>{value}</dd>
    </div>
  )
}