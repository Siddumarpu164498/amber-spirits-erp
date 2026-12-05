import { Lock, Pencil, Plus, Trash2, Trophy } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { DateRangeFilter, FilterBar, rangeParams, type DateRangeValue } from '@/components/data/Filters'
import { humanize, MiniStat, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader, PageHeader } from '@/components/ui/Card'
import { Input, Select, Switch } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Tabs } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam, useListQuery } from '@/hooks/useListQuery'
import { ApiError, errorMessage } from '@/lib/api'
import { cn, formatCurrency, formatDate, formatNumber } from '@/lib/format'
import { commissionService } from '@/services/commission.service'
import { employeeService } from '@/services/employee.service'
import type {
  CommissionAppliesTo,
  CommissionRateType,
  CommissionRecord,
  CommissionRecordStatus,
  CommissionRule,
  CommissionRuleInput,
  PerformanceBranch,
  PerformanceEmployee,
  SalesTarget,
  SalesTargetInput,
  TargetType,
} from '@/types/people'

const TABS = [
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'targets', label: 'Targets' },
  { id: 'rules', label: 'Rules' },
  { id: 'records', label: 'Records' },
]

const RECORD_STATUSES: CommissionRecordStatus[] = ['pending', 'approved', 'paid', 'cancelled']

function PolicyNote() {
  return (
    <Card className="p-5">
      <h3 className="font-semibold text-zinc-900 dark:text-white">Head-office only</h3>
      <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">
        Commission rates, sales targets and payout decisions are company policy. Only company-wide administrators can configure rules or approve payments. Rates are never assumed — they come only from rules configured here.
      </p>
    </Card>
  )
}

export function CommissionsPage() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || 'leaderboard'
  const setTab = (id: string) => {
    const next = new URLSearchParams(params)
    next.set('tab', id)
    setParams(next, { replace: true })
  }

  return (
    <>
      <PageHeader
        title="Competition / Commission"
        description="Leaderboards, sales targets and commission payouts from configured rules — never from guessed percentages."
      />
      <div className="mb-5">
        <Tabs tabs={TABS} active={tab} onChange={setTab} />
      </div>
      {tab === 'leaderboard' && <LeaderboardTab />}
      {tab === 'targets' && <TargetsTab />}
      {tab === 'rules' && <RulesTab />}
      {tab === 'records' && <RecordsTab />}
    </>
  )
}

function ProgressBar({ percent }: { percent: number | null }) {
  if (percent == null) return <span className="text-xs text-zinc-400">No target</span>
  const capped = Math.min(Math.max(percent, 0), 100)
  return (
    <div className="min-w-[8rem]">
      <div className="mb-1 flex justify-between text-[11px] text-zinc-500">
        <span>{formatNumber(Math.round(percent))}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
        <div
          className={cn('h-full rounded-full transition-all', percent >= 100 ? 'bg-emerald-500' : 'bg-wine-600')}
          style={{ width: `${capped}%` }}
        />
      </div>
    </div>
  )
}

function LeaderboardTab() {
  const branch = useBranchParam()
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_month' })
  const [view, setView] = useState<'employee' | 'branch'>('employee')

  const perf = useAsync(
    () => commissionService.performance({ ...branch, ...rangeParams(range) }),
    [branch.branch_id, range.range, range.from, range.to],
  )

  const chartData = useMemo(() => {
    if (!perf.data) return []
    if (view === 'employee') {
      return perf.data.employees.slice(0, 10).map((e) => ({
        name: e.full_name.split(' ')[0] || e.employee_code,
        sales: e.net_sales,
        target: e.target_amount ?? 0,
      }))
    }
    return perf.data.branches.slice(0, 10).map((b) => ({
      name: b.code || b.branch_name,
      sales: b.net_sales,
      target: b.target_amount ?? 0,
    }))
  }, [perf.data, view])

  const employeeCols: Column<PerformanceEmployee>[] = [
    { key: 'rank', header: '#', render: (r) => <span className="font-bold text-wine-700 dark:text-wine-300">{r.rank}</span> },
    {
      key: 'name',
      header: 'Employee',
      render: (r) => (
        <div>
          <p className="font-medium">{r.full_name}</p>
          <p className="text-xs text-zinc-500">
            {r.employee_code} · {r.branch_name}
          </p>
        </div>
      ),
    },
    { key: 'sales', header: 'Net sales', align: 'right', render: (r) => formatCurrency(r.net_sales) },
    { key: 'bills', header: 'Bills', align: 'right', hideOnMobile: true, render: (r) => formatNumber(r.bills) },
    { key: 'target', header: 'Achievement', render: (r) => <ProgressBar percent={r.achievement_percent} /> },
    { key: 'comm', header: 'Earned', align: 'right', render: (r) => formatCurrency(r.commission_earned) },
  ]

  const branchCols: Column<PerformanceBranch>[] = [
    { key: 'rank', header: '#', render: (r) => <span className="font-bold text-wine-700 dark:text-wine-300">{r.rank}</span> },
    {
      key: 'name',
      header: 'Branch',
      render: (r) => (
        <div>
          <p className="font-medium">{r.branch_name}</p>
          <p className="text-xs text-zinc-500">{r.code}</p>
        </div>
      ),
    },
    { key: 'sales', header: 'Net sales', align: 'right', render: (r) => formatCurrency(r.net_sales) },
    { key: 'bills', header: 'Bills', align: 'right', hideOnMobile: true, render: (r) => formatNumber(r.bills) },
    { key: 'target', header: 'Achievement', render: (r) => <ProgressBar percent={r.achievement_percent} /> },
    { key: 'comm', header: 'Earned', align: 'right', render: (r) => formatCurrency(r.commission_earned) },
  ]

  return (
    <div className="space-y-5">
      <Card>
        <FilterBar>
          <DateRangeFilter value={range} onChange={setRange} />
          <div className="inline-flex rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
            {(['employee', 'branch'] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-sm font-medium',
                  view === id ? 'bg-white text-wine-700 shadow-sm dark:bg-zinc-700 dark:text-wine-300' : 'text-zinc-600 dark:text-zinc-400',
                )}
              >
                {id === 'employee' ? 'Employees' : 'Branches'}
              </button>
            ))}
          </div>
        </FilterBar>

        {perf.error && !perf.data ? (
          <ErrorState message={errorMessage(perf.error)} onRetry={perf.reload} />
        ) : perf.loading && !perf.data ? (
          <div className="p-5">
            <Skeleton className="h-64 w-full" />
          </div>
        ) : (
          <>
            <div className="h-64 px-4 pb-2">
              {chartData.length ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-zinc-200 dark:stroke-zinc-700" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} width={56} />
                    <Tooltip formatter={(value) => formatCurrency(Number(value))} />
                    <Legend />
                    <Bar dataKey="sales" name="Net sales" fill="#9f1239" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="target" name="Target" fill="#d4a017" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState icon={<Trophy />} title="No sales in this period" />
              )}
            </div>
            {view === 'employee' ? (
              <DataTable
                columns={employeeCols}
                rows={perf.data?.employees}
                rowKey={(r) => r.employee_id}
                empty={{
                  icon: <Trophy />,
                  title: 'No employee sales',
                  description: 'Employees need a linked login to appear on the leaderboard.',
                }}
              />
            ) : (
              <DataTable
                columns={branchCols}
                rows={perf.data?.branches}
                rowKey={(r) => r.branch_id}
                empty={{ icon: <Trophy />, title: 'No branch sales' }}
              />
            )}
          </>
        )}
      </Card>
    </div>
  )
}

function TargetsTab() {
  const session = useSession()
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const branch = useBranchParam()
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_year' })
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<SalesTarget | null>(null)

  const canManage = can('commissions.create') || can('commissions.update')
  const isPolicyAdmin = session.isCompanyWide

  const targets = useAsync(
    () => commissionService.targets({ ...branch, ...rangeParams(range) }),
    [branch.branch_id, range.range, range.from, range.to],
  )

  const remove = async (row: SalesTarget) => {
    if (row.target_type === 'branch' && !isPolicyAdmin) {
      toast.error('Only head-office admins can delete branch targets')
      return
    }
    const ok = await confirm({ title: 'Delete target?', message: `${row.branch_name} · ${formatCurrency(row.target_amount)}`, confirmLabel: 'Delete', danger: true })
    if (!ok) return
    try {
      await commissionService.removeTarget(row.id)
      toast.success('Target deleted')
      await targets.reload()
    } catch (err) {
      toast.error('Could not delete target', errorMessage(err))
    }
  }

  if (!isPolicyAdmin && !can('commissions.view')) return <PolicyNote />

  const columns: Column<SalesTarget>[] = [
    {
      key: 'type',
      header: 'Target',
      render: (r) => (
        <div>
          <p className="font-medium">{r.target_type === 'branch' ? r.branch_name : r.employee_name}</p>
          <p className="text-xs text-zinc-500">
            {humanize(r.target_type)}
            {r.target_type === 'employee' ? ` · ${r.branch_name}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'period',
      header: 'Period',
      render: (r) => (
        <span className="text-sm">
          {formatDate(r.period_start)} → {formatDate(r.period_end)}
        </span>
      ),
    },
    { key: 'amount', header: 'Target', align: 'right', render: (r) => formatCurrency(r.target_amount) },
    {
      key: 'achieved',
      header: 'Achieved',
      align: 'right',
      render: (r) => (
        <div className="text-right">
          <p>{formatCurrency(r.achieved)}</p>
          <ProgressBar percent={r.target_amount ? (r.achieved / r.target_amount) * 100 : null} />
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => {
        const canEditRow = canManage && (r.target_type === 'employee' || isPolicyAdmin)
        if (!canEditRow) return null
        return (
          <div className="flex justify-end gap-1">
            <Button
              size="sm"
              variant="ghost"
              icon={<Pencil className="size-3.5" />}
              onClick={() => {
                setEditing(r)
                setFormOpen(true)
              }}
              aria-label="Edit target"
            />
            {can('commissions.delete') && (
              <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => void remove(r)} aria-label="Delete target" />
            )}
          </div>
        )
      },
    },
  ]

  return (
    <div className="space-y-4">
      {!isPolicyAdmin && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
          Branch targets and company-wide policy changes require a head-office login. You can view targets in your branches
          {canManage ? ' and create employee targets.' : '.'}
        </p>
      )}
      <Card>
        <FilterBar
          actions={
            canManage && (
              <Button
                icon={<Plus className="size-4" />}
                onClick={() => {
                  setEditing(null)
                  setFormOpen(true)
                }}
              >
                Add target
              </Button>
            )
          }
        >
          <DateRangeFilter value={range} onChange={setRange} />
        </FilterBar>
        <DataTable
          columns={columns}
          rows={targets.data?.data}
          rowKey={(r) => r.id}
          loading={targets.loading}
          error={targets.error}
          onRetry={targets.reload}
          empty={{ icon: <Trophy />, title: 'No targets in this range' }}
        />
      </Card>
      <TargetFormModal
        open={formOpen}
        target={editing}
        isPolicyAdmin={isPolicyAdmin}
        onClose={() => setFormOpen(false)}
        onSaved={async () => {
          setFormOpen(false)
          toast.success(editing ? 'Target updated' : 'Target created')
          await targets.reload()
        }}
      />
    </div>
  )
}

function TargetFormModal({
  open,
  target,
  isPolicyAdmin,
  onClose,
  onSaved,
}: {
  open: boolean
  target: SalesTarget | null
  isPolicyAdmin: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const session = useSession()
  const [form, setForm] = useState<SalesTargetInput>({
    target_type: 'employee',
    branch_id: '',
    employee_id: '',
    period_start: '',
    period_end: '',
    target_amount: 0,
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const employees = useAsync(
    () => employeeService.options(form.branch_id ? { branch_id: form.branch_id } : {}),
    [form.branch_id],
    open && !!form.branch_id && form.target_type === 'employee',
  )

  useEffect(() => {
    if (!open) return
    setForm({
      target_type: target?.target_type ?? (isPolicyAdmin ? 'branch' : 'employee'),
      branch_id: target?.branch_id ?? session.branches[0]?.id ?? '',
      employee_id: target?.employee_id ?? '',
      period_start: target?.period_start ?? '',
      period_end: target?.period_end ?? '',
      target_amount: target?.target_amount ?? 0,
    })
    setErrors({})
    setFormError(null)
  }, [open, target, isPolicyAdmin, session.branches])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!form.branch_id) next.branch_id = 'Select a branch'
    if (!form.period_start) next.period_start = 'Required'
    if (!form.period_end) next.period_end = 'Required'
    if (form.period_end < form.period_start) next.period_end = 'Must be on or after start'
    if (!(form.target_amount > 0)) next.target_amount = 'Must be greater than zero'
    if (form.target_type === 'employee' && !form.employee_id) next.employee_id = 'Select the employee'
    if (form.target_type === 'branch' && !isPolicyAdmin) next.target_type = 'Only head office can set branch targets'
    setErrors(next)
    if (Object.keys(next).length) return
    setSaving(true)
    setFormError(null)
    const payload: SalesTargetInput = {
      ...form,
      employee_id: form.target_type === 'branch' ? null : form.employee_id,
      target_amount: Number(form.target_amount),
    }
    try {
      if (target) await commissionService.updateTarget(target.id, payload)
      else await commissionService.createTarget(payload)
      onSaved()
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title={target ? 'Edit target' : 'Add sales target'}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="target-form" loading={saving}>
            Save
          </Button>
        </>
      }
    >
      <form id="target-form" onSubmit={submit} className="space-y-4" noValidate>
        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </div>
        )}
        <Select
          label="Type"
          value={form.target_type}
          onChange={(e) => setForm((f) => ({ ...f, target_type: e.target.value as TargetType, employee_id: '' }))}
          error={errors.target_type}
        >
          <option value="employee">Employee</option>
          {isPolicyAdmin && <option value="branch">Branch</option>}
        </Select>
        <Select label="Branch" required value={form.branch_id} onChange={(e) => setForm((f) => ({ ...f, branch_id: e.target.value, employee_id: '' }))} error={errors.branch_id}>
          <option value="">Select branch</option>
          {session.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        {form.target_type === 'employee' && (
          <Select label="Employee" required value={form.employee_id ?? ''} onChange={(e) => setForm((f) => ({ ...f, employee_id: e.target.value }))} error={errors.employee_id}>
            <option value="">Select employee</option>
            {(employees.data ?? []).map((e) => (
              <option key={e.id} value={e.id}>
                {e.full_name} ({e.employee_code})
              </option>
            ))}
          </Select>
        )}
        <div className="grid grid-cols-2 gap-4">
          <Input label="Start" type="date" required value={form.period_start} onChange={(e) => setForm((f) => ({ ...f, period_start: e.target.value }))} error={errors.period_start} />
          <Input label="End" type="date" required value={form.period_end} onChange={(e) => setForm((f) => ({ ...f, period_end: e.target.value }))} error={errors.period_end} />
        </div>
        <Input
          label="Target amount"
          type="number"
          min={1}
          required
          value={form.target_amount}
          onChange={(e) => setForm((f) => ({ ...f, target_amount: Number(e.target.value) }))}
          error={errors.target_amount}
        />
      </form>
    </Modal>
  )
}

function RulesTab() {
  const session = useSession()
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<CommissionRule | null>(null)

  const rules = useAsync(() => commissionService.rules(), [])
  const isPolicyAdmin = session.isCompanyWide
  const canManage = isPolicyAdmin && (can('commissions.create') || can('commissions.update'))

  if (!isPolicyAdmin) {
    return (
      <div className="space-y-4">
        <PolicyNote />
        <Card>
          <CardHeader title="Active rules (read-only)" description="Commission percentages come only from these configured rules." />
          <div className="mt-4">
            <RulesTable
              rows={rules.data}
              loading={rules.loading}
              error={rules.error}
              onRetry={rules.reload}
            />
          </div>
        </Card>
      </div>
    )
  }

  const remove = async (rule: CommissionRule) => {
    const ok = await confirm({
      title: `Delete ${rule.name}?`,
      message: 'Rules used by existing commission records cannot be deleted — deactivate them instead.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await commissionService.removeRule(rule.id)
      toast.success('Rule deleted')
      await rules.reload()
    } catch (err) {
      toast.error('Could not delete rule', errorMessage(err))
    }
  }

  return (
    <>
      <Card>
        <CardHeader
          title="Commission rules"
          description="Rates are never assumed. Configure percentage or fixed amounts; calculate payouts from Records."
          action={
            canManage && (
              <Button
                icon={<Plus className="size-4" />}
                onClick={() => {
                  setEditing(null)
                  setFormOpen(true)
                }}
              >
                Add rule
              </Button>
            )
          }
        />
        <div className="mt-4">
          <RulesTable
            rows={rules.data}
            loading={rules.loading}
            error={rules.error}
            onRetry={rules.reload}
            onEdit={
              can('commissions.update')
                ? (r) => {
                    setEditing(r)
                    setFormOpen(true)
                  }
                : undefined
            }
            onDelete={can('commissions.delete') ? (r) => void remove(r) : undefined}
          />
        </div>
      </Card>
      <RuleFormModal
        open={formOpen}
        rule={editing}
        onClose={() => setFormOpen(false)}
        onSaved={async () => {
          setFormOpen(false)
          toast.success(editing ? 'Rule updated' : 'Rule created')
          await rules.reload()
        }}
      />
    </>
  )
}

function RulesTable({
  rows,
  loading,
  error,
  onRetry,
  onEdit,
  onDelete,
}: {
  rows: CommissionRule[] | null | undefined
  loading: boolean
  error: Error | null
  onRetry: () => void
  onEdit?: (rule: CommissionRule) => void
  onDelete?: (rule: CommissionRule) => void
}) {
  const columns: Column<CommissionRule>[] = [
    {
      key: 'name',
      header: 'Rule',
      render: (r) => (
        <div>
          <p className="font-medium">{r.name}</p>
          <p className="text-xs text-zinc-500">
            {humanize(r.applies_to)}
            {r.branch_name ? ` · ${r.branch_name}` : ' · all branches'}
          </p>
        </div>
      ),
    },
    {
      key: 'rate',
      header: 'Rate',
      render: (r) =>
        r.rate_type === 'percentage' ? `${r.rate}% of net sales` : `${formatCurrency(r.rate)} fixed`,
    },
    { key: 'min', header: 'Min sales', align: 'right', hideOnMobile: true, render: (r) => formatCurrency(r.min_sales) },
    {
      key: 'flags',
      header: 'Options',
      hideOnMobile: true,
      render: (r) => (
        <div className="flex flex-wrap gap-1">
          {r.requires_target && <Badge tone="warning">Requires target</Badge>}
          <Badge tone={r.is_active ? 'success' : 'neutral'} dot>
            {r.is_active ? 'Active' : 'Inactive'}
          </Badge>
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) =>
        (onEdit || onDelete) && (
          <div className="flex justify-end gap-1">
            {onEdit && (
              <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => onEdit(r)} aria-label="Edit rule" />
            )}
            {onDelete && (
              <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => onDelete(r)} aria-label="Delete rule" />
            )}
          </div>
        ),
    },
  ]

  return (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      loading={loading}
      error={error}
      onRetry={onRetry}
      empty={{ icon: <Trophy />, title: 'No commission rules', description: 'Create a rule before calculating commissions.' }}
    />
  )
}

function RuleFormModal({
  open,
  rule,
  onClose,
  onSaved,
}: {
  open: boolean
  rule: CommissionRule | null
  onClose: () => void
  onSaved: () => void
}) {
  const session = useSession()
  const [form, setForm] = useState<CommissionRuleInput>({
    name: '',
    applies_to: 'employee',
    branch_id: '',
    rate_type: 'percentage',
    rate: 0,
    min_sales: 0,
    requires_target: false,
    is_active: true,
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm({
      name: rule?.name ?? '',
      applies_to: rule?.applies_to ?? 'employee',
      branch_id: rule?.branch_id ?? '',
      rate_type: rule?.rate_type ?? 'percentage',
      rate: rule?.rate ?? 0,
      min_sales: rule?.min_sales ?? 0,
      requires_target: rule?.requires_target ?? false,
      is_active: rule?.is_active ?? true,
    })
    setErrors({})
    setFormError(null)
  }, [open, rule])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (form.name.trim().length < 2) next.name = 'Name is required'
    if (form.rate < 0) next.rate = 'Rate cannot be negative'
    if (form.rate_type === 'percentage' && form.rate > 100) next.rate = 'Percentages cannot exceed 100'
    setErrors(next)
    if (Object.keys(next).length) return
    setSaving(true)
    setFormError(null)
    const payload: CommissionRuleInput = {
      ...form,
      name: form.name.trim(),
      branch_id: form.branch_id || null,
      rate: Number(form.rate),
      min_sales: Number(form.min_sales) || 0,
    }
    try {
      if (rule) await commissionService.updateRule(rule.id, payload)
      else await commissionService.createRule(payload)
      onSaved()
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title={rule ? `Edit ${rule.name}` : 'Add commission rule'}
      description="Percentage and fixed rates only — as defined by the API. No assumed rates."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="rule-form" loading={saving}>
            Save
          </Button>
        </>
      }
    >
      <form id="rule-form" onSubmit={submit} className="space-y-4" noValidate>
        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </div>
        )}
        <Input label="Name" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} error={errors.name} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select label="Applies to" value={form.applies_to} onChange={(e) => setForm((f) => ({ ...f, applies_to: e.target.value as CommissionAppliesTo }))}>
            <option value="employee">Employee</option>
            <option value="branch">Branch</option>
          </Select>
          <Select label="Branch scope" value={form.branch_id ?? ''} onChange={(e) => setForm((f) => ({ ...f, branch_id: e.target.value }))} hint="Blank = all branches">
            <option value="">All branches</option>
            {session.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
          <Select label="Rate type" value={form.rate_type} onChange={(e) => setForm((f) => ({ ...f, rate_type: e.target.value as CommissionRateType }))}>
            <option value="percentage">Percentage of net sales</option>
            <option value="fixed">Fixed amount</option>
          </Select>
          <Input
            label={form.rate_type === 'percentage' ? 'Rate (%)' : 'Fixed amount'}
            type="number"
            min={0}
            step="0.01"
            required
            value={form.rate}
            onChange={(e) => setForm((f) => ({ ...f, rate: Number(e.target.value) }))}
            error={errors.rate}
          />
          <Input
            label="Minimum net sales"
            type="number"
            min={0}
            value={form.min_sales}
            onChange={(e) => setForm((f) => ({ ...f, min_sales: Number(e.target.value) }))}
            error={errors.min_sales}
          />
        </div>
        <Switch checked={form.requires_target} onChange={(checked) => setForm((f) => ({ ...f, requires_target: checked }))} label="Requires meeting sales target" />
        <Switch checked={form.is_active} onChange={(checked) => setForm((f) => ({ ...f, is_active: checked }))} label="Active" />
      </form>
    </Modal>
  )
}

function RecordsTab() {
  const session = useSession()
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const branch = useBranchParam()
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_year' })
  const [status, setStatus] = useState<CommissionRecordStatus | ''>('')
  const [recordType, setRecordType] = useState<CommissionAppliesTo | ''>('')
  const list = useListQuery([range.range, range.from, range.to, status, recordType])
  const [calcOpen, setCalcOpen] = useState(false)
  const [periodStart, setPeriodStart] = useState('')
  const [periodEnd, setPeriodEnd] = useState('')
  const [calculating, setCalculating] = useState(false)

  const isPolicyAdmin = session.isCompanyWide
  const canCalculate = can('commissions.create')
  const canDecide = isPolicyAdmin && can('commissions.update')

  const result = useAsync(
    () =>
      commissionService.records({
        page: list.page,
        pageSize: list.pageSize,
        status: status || undefined,
        record_type: recordType || undefined,
        ...branch,
        ...rangeParams(range),
      }),
    [list.page, list.pageSize, branch.branch_id, range.range, range.from, range.to, status, recordType],
  )

  const totals = useMemo(() => {
    const map: Record<string, { count: number; amount: number }> = {}
    for (const t of result.data?.totals ?? []) map[t.status] = { count: t.count, amount: t.amount }
    return map
  }, [result.data])

  const decide = async (row: CommissionRecord, decision: 'approve' | 'pay' | 'cancel') => {
    if (!canDecide) {
      toast.error('Only head-office administrators can approve or pay commissions')
      return
    }
    let notes: string | null = null
    if (decision === 'cancel') {
      const ok = await confirm({
        title: 'Cancel commission?',
        message: `${row.competition_name ?? row.rule_name} · ${formatCurrency(row.commission_amount)}`,
        confirmLabel: 'Cancel record',
        danger: true,
      })
      if (!ok) return
      notes = window.prompt('Reason (required)') || ''
      if (!notes.trim()) {
        toast.error('A cancellation reason is required')
        return
      }
    } else {
      const labels = { approve: 'Approve', pay: 'Mark paid' }
      const ok = await confirm({
        title: `${labels[decision]} ${formatCurrency(row.commission_amount)}?`,
        message: `${row.employee_name ?? row.branch_name} · ${row.competition_name ?? row.rule_name}`,
        confirmLabel: labels[decision],
      })
      if (!ok) return
    }
    try {
      await commissionService.decision(row.id, { decision, notes })
      toast.success(decision === 'approve' ? 'Approved' : decision === 'pay' ? 'Marked paid' : 'Cancelled')
      await result.reload()
    } catch (err) {
      toast.error('Decision failed', errorMessage(err))
    }
  }

  const runCalculate = async () => {
    if (!periodStart || !periodEnd) {
      toast.error('Choose a period')
      return
    }
    setCalculating(true)
    try {
      const data = await commissionService.calculate({
        period_start: periodStart,
        period_end: periodEnd,
        branch_id: branch.branch_id ?? null,
      })
      toast.success(
        `Created ${data.created} pending record${data.created === 1 ? '' : 's'}`,
        `Total ${formatCurrency(data.total)}${data.skipped_locked ? ` · ${data.skipped_locked} locked skipped` : ''}`,
      )
      setCalcOpen(false)
      await result.reload()
    } catch (err) {
      toast.error('Calculation failed', errorMessage(err))
    } finally {
      setCalculating(false)
    }
  }

  const columns: Column<CommissionRecord>[] = [
    {
      key: 'who',
      header: 'Subject',
      render: (r) => (
        <div>
          <p className="font-medium">{r.employee_name ?? r.branch_name}</p>
          <p className="text-xs text-zinc-500">
            {r.competition_name ?? r.rule_name ?? '—'} · {humanize(r.record_type)}
          </p>
        </div>
      ),
    },
    {
      key: 'period',
      header: 'Period',
      hideOnMobile: true,
      render: (r) => (
        <span className="text-xs">
          {formatDate(r.period_start)} → {formatDate(r.period_end)}
        </span>
      ),
    },
    { key: 'sales', header: 'Sales', align: 'right', render: (r) => formatCurrency(r.sales_amount) },
    {
      key: 'rate',
      header: 'Rate',
      hideOnMobile: true,
      render: (r) => (r.rate_type === 'percentage' ? `${r.commission_rate}%` : r.rate_type === 'fixed' ? 'Fixed' : '—'),
    },
    { key: 'amount', header: 'Commission', align: 'right', render: (r) => <span className="font-semibold">{formatCurrency(r.commission_amount)}</span> },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <div className="flex flex-col items-start gap-1">
          <Badge tone={toneFor(r.status)}>{humanize(r.status)}</Badge>
          {(r.status === 'approved' || r.status === 'paid') && (
            <span className="inline-flex items-center gap-1 text-[10px] text-zinc-500">
              <Lock className="size-3" /> Locked
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => {
        if (!canDecide) return null
        return (
          <div className="flex flex-wrap justify-end gap-1">
            {r.status === 'pending' && (
              <>
                <Button size="sm" onClick={() => void decide(r, 'approve')}>
                  Approve
                </Button>
                <Button size="sm" variant="outline" onClick={() => void decide(r, 'cancel')}>
                  Cancel
                </Button>
              </>
            )}
            {r.status === 'approved' && (
              <>
                <Button size="sm" onClick={() => void decide(r, 'pay')}>
                  Mark paid
                </Button>
                <Button size="sm" variant="outline" onClick={() => void decide(r, 'cancel')}>
                  Cancel
                </Button>
              </>
            )}
          </div>
        )
      },
    },
  ]

  return (
    <div className="space-y-4">
      {!isPolicyAdmin && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
          Approving, paying or cancelling commissions requires a company-wide administrator. You can still view and export records for your branches.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {RECORD_STATUSES.map((s) => (
          <MiniStat
            key={s}
            label={humanize(s)}
            value={formatCurrency(totals[s]?.amount ?? 0)}
            hint={`${formatNumber(totals[s]?.count ?? 0)} records`}
            icon={<Trophy />}
            tone={s === 'paid' ? 'emerald' : s === 'pending' ? 'amber' : s === 'cancelled' ? 'red' : 'wine'}
            active={status === s}
            onClick={() => setStatus(status === s ? '' : s)}
          />
        ))}
      </div>

      <Card>
        <FilterBar
          actions={
            <div className="flex flex-wrap gap-2">
              {canCalculate && (
                <Button
                  onClick={() => {
                    const now = new Date()
                    const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
                    setPeriodStart(start)
                    setPeriodEnd(
                      `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`,
                    )
                    setCalcOpen(true)
                  }}
                >
                  Calculate
                </Button>
              )}
              <ExportMenu
                meta={{ title: 'Commission records', filename: 'commission-records' }}
                columns={[
                  { key: 'subject', header: 'Subject', value: (r) => r.employee_name ?? r.branch_name },
                  { key: 'rule', header: 'Rule', value: (r) => r.competition_name ?? r.rule_name ?? '' },
                  { key: 'period_start', header: 'From', value: (r) => r.period_start },
                  { key: 'period_end', header: 'To', value: (r) => r.period_end },
                  { key: 'sales_amount', header: 'Sales', value: (r) => r.sales_amount },
                  { key: 'commission_amount', header: 'Commission', value: (r) => r.commission_amount },
                  { key: 'status', header: 'Status', value: (r) => r.status },
                ]}
                load={() =>
                  commissionService.exportRecords({
                    status: status || undefined,
                    record_type: recordType || undefined,
                    ...branch,
                    ...rangeParams(range),
                  })
                }
              />
            </div>
          }
        >
          <DateRangeFilter value={range} onChange={setRange} />
          <Select value={status} onChange={(e) => setStatus(e.target.value as CommissionRecordStatus | '')} wrapperClassName="sm:w-36" aria-label="Status">
            <option value="">All statuses</option>
            {RECORD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          <Select value={recordType} onChange={(e) => setRecordType(e.target.value as CommissionAppliesTo | '')} wrapperClassName="sm:w-36" aria-label="Type">
            <option value="">All types</option>
            <option value="employee">Employee</option>
            <option value="branch">Branch</option>
          </Select>
        </FilterBar>
        <DataTable
          columns={columns}
          rows={result.data?.data}
          rowKey={(r) => r.id}
          loading={result.loading}
          error={result.error}
          onRetry={result.reload}
          rowClassName={(r) => (r.status === 'approved' || r.status === 'paid' ? 'bg-zinc-50/80 dark:bg-white/[0.02]' : undefined)}
          empty={{ icon: <Trophy />, title: 'No commission records', description: canCalculate ? 'Calculate for a period to create pending records from active rules.' : undefined }}
          pagination={
            result.data
              ? {
                  page: result.data.pagination.page,
                  pageSize: result.data.pagination.pageSize,
                  total: result.data.pagination.total,
                  onChange: list.setPage,
                }
              : undefined
          }
        />
      </Card>

      <Modal
        open={calcOpen}
        onClose={() => setCalcOpen(false)}
        locked={calculating}
        title="Calculate commissions"
        description="Pending records for this period are recalculated. Approved and paid records stay locked."
        footer={
          <>
            <Button variant="outline" onClick={() => setCalcOpen(false)} disabled={calculating}>
              Cancel
            </Button>
            <Button onClick={() => void runCalculate()} loading={calculating}>
              Calculate
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Period start" type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} />
          <Input label="Period end" type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
        </div>
      </Modal>
    </div>
  )
}
