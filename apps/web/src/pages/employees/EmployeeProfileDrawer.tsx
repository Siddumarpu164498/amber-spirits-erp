import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { DocumentsPanel } from '@/components/data/DocumentsPanel'
import { DateRangeFilter, rangeParams, type DateRangeValue } from '@/components/data/Filters'
import { humanize, toneFor } from '@/components/data/Stats'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Avatar, Tabs } from '@/components/ui/Misc'
import { useAuth } from '@/context/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { cn, formatCurrency, formatDate, formatDateTime, formatNumber, timeAgo } from '@/lib/format'
import { employeeService } from '@/services/employee.service'
import type { Employee } from '@/types/people'

const PROFILE_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'performance', label: 'Performance' },
  { id: 'attendance', label: 'Attendance' },
  { id: 'leaves', label: 'Leaves' },
  { id: 'activity', label: 'Activity' },
  { id: 'attachments', label: 'Attachments' },
]

interface Props {
  employeeId: string | null
  onClose: () => void
}

export function EmployeeProfileDrawer({ employeeId, onClose }: Props) {
  const { can } = useAuth()
  const [tab, setTab] = useState('overview')
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_month' })

  const detail = useAsync(() => employeeService.get(employeeId!), [employeeId], !!employeeId)
  const activity = useAsync(
    () => employeeService.activity(employeeId!, rangeParams(range)),
    [employeeId, range.range, range.from, range.to],
    !!employeeId,
  )

  useEffect(() => {
    if (employeeId) setTab('overview')
  }, [employeeId])

  useEffect(() => {
    if (!employeeId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = ''
      document.removeEventListener('keydown', onKey)
    }
  }, [employeeId, onClose])

  if (!employeeId) return null

  const employee = detail.data
  const act = activity.data

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Employee profile">
      <div className="absolute inset-0 bg-zinc-950/40 backdrop-blur-sm" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-xl animate-slide-up flex-col bg-white shadow-2xl sm:animate-scale-in dark:bg-zinc-900 dark:ring-1 dark:ring-white/10">
        <div className="flex items-start justify-between gap-3 border-b border-zinc-100 px-5 py-4 dark:border-white/5">
          {detail.loading && !employee ? (
            <div className="flex flex-1 items-center gap-3">
              <Skeleton className="size-12 rounded-full" />
              <div className="space-y-2">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-4 w-28" />
              </div>
            </div>
          ) : employee ? (
            <div className="flex min-w-0 items-center gap-3">
              <Avatar name={employee.full_name} size="lg" />
              <div className="min-w-0">
                <h2 className="truncate text-lg font-semibold text-zinc-900 dark:text-white">{employee.full_name}</h2>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <Badge tone={toneFor(employee.status)} dot>
                    {humanize(employee.status)}
                  </Badge>
                  <span className="text-xs text-zinc-500">{employee.employee_code}</span>
                  <span className="text-xs text-zinc-500">{employee.branch_name}</span>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-zinc-500">Employee</p>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/5"
            aria-label="Close profile"
          >
            <X className="size-5" />
          </button>
        </div>

        {detail.error ? (
          <div className="p-6">
            <ErrorState message={errorMessage(detail.error)} onRetry={detail.reload} />
          </div>
        ) : (
          <>
            <div className="border-b border-zinc-100 px-4 py-3 dark:border-white/5">
              <Tabs tabs={PROFILE_TABS} active={tab} onChange={setTab} />
            </div>

            {(tab === 'performance' || tab === 'attendance' || tab === 'activity') && (
              <div className="border-b border-zinc-100 px-5 py-3 dark:border-white/5">
                <DateRangeFilter value={range} onChange={setRange} />
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-5">
              {tab === 'overview' && employee && <OverviewTab employee={employee} />}
              {tab === 'performance' && (
                <PerformanceTab loading={activity.loading} error={activity.error} reload={activity.reload} act={act} />
              )}
              {tab === 'attendance' && (
                <AttendanceTab loading={activity.loading} error={activity.error} reload={activity.reload} act={act} />
              )}
              {tab === 'leaves' && (
                <LeavesTab loading={activity.loading} error={activity.error} reload={activity.reload} act={act} />
              )}
              {tab === 'activity' && (
                <ActivityTab loading={activity.loading} error={activity.error} reload={activity.reload} act={act} />
              )}
              {tab === 'attachments' && employee && (
                <DocumentsPanel entityType="employee" entityId={employee.id} canEdit={can('employees.update')} />
              )}
            </div>
          </>
        )}
      </aside>
    </div>,
    document.body,
  )
}

function OverviewTab({ employee }: { employee: Employee }) {
  const showSalary = typeof employee.monthly_salary === 'number'
  const showAddress = employee.address != null && employee.address !== ''
  const showEmergency = employee.emergency_contact != null && employee.emergency_contact !== ''

  return (
    <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
      <Field label="Designation" value={employee.designation ?? '—'} />
      <Field label="Department" value={employee.department ?? '—'} />
      <Field label="Phone" value={employee.phone ?? '—'} />
      <Field label="Email" value={employee.email ?? '—'} />
      <Field label="Joined" value={employee.date_of_joining ? formatDate(employee.date_of_joining) : '—'} />
      <Field label="Left" value={employee.date_of_leaving ? formatDate(employee.date_of_leaving) : '—'} />
      {showSalary && <Field label="Monthly salary" value={formatCurrency(employee.monthly_salary)} />}
      <Field
        label="Shift"
        value={
          employee.shift_name
            ? `${employee.shift_name} (${String(employee.shift_start ?? '').slice(0, 5)}–${String(employee.shift_end ?? '').slice(0, 5)})`
            : '—'
        }
      />
      <Field
        label="Login"
        value={employee.username ? `${employee.username}${employee.role_name ? ` · ${employee.role_name}` : ''}` : 'Not linked'}
      />
      <Field
        label="Today"
        value={
          employee.today_status
            ? `${humanize(employee.today_status)}${employee.today_check_in ? ` · in ${formatDateTime(employee.today_check_in)}` : ''}`
            : 'Unmarked'
        }
      />
      {showEmergency && <Field label="Emergency contact" value={employee.emergency_contact!} className="sm:col-span-2" />}
      {showAddress && <Field label="Address" value={employee.address!} className="sm:col-span-2" />}
    </dl>
  )
}

function PerformanceTab({
  loading,
  error,
  reload,
  act,
}: {
  loading: boolean
  error: Error | null
  reload: () => void
  act: Awaited<ReturnType<typeof employeeService.activity>> | null
}) {
  if (error && !act) return <ErrorState message={errorMessage(error)} onRetry={reload} />
  if (loading && !act) return <Skeleton className="h-64 w-full" />
  if (!act) return null

  if (!act.linked_user) {
    return (
      <EmptyState
        icon={<span />}
        title="No linked login"
        description="Sales and payments appear here once this employee is linked to a system user."
      />
    )
  }

  const sales = act.sales
  const payments = act.payments
  const chart = (act.daily_sales ?? []).map((d) => ({
    day: d.day.slice(8),
    sales: d.net_sales,
    bills: d.bills,
  }))

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3">
        <Mini label="Net sales" value={formatCurrency(sales?.net_sales ?? 0)} />
        <Mini label="Bills" value={formatNumber(sales?.bills ?? 0)} />
        <Mini label="Gross profit" value={formatCurrency(sales?.gross_profit ?? 0)} />
        <Mini label="Collected" value={formatCurrency(payments?.collected ?? 0)} />
      </div>
      {chart.length ? (
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chart}>
              <defs>
                <linearGradient id="empSales" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#86691e" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="#86691e" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" className="stroke-zinc-200 dark:stroke-zinc-700" />
              <XAxis dataKey="day" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} width={48} />
              <Tooltip formatter={(value) => formatCurrency(Number(value))} />
              <Area type="monotone" dataKey="sales" stroke="#86691e" fill="url(#empSales)" name="Net sales" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <EmptyState icon={<span />} title="No sales in this period" description="Daily sales chart appears when bills are recorded." />
      )}
    </div>
  )
}

function AttendanceTab({
  loading,
  error,
  reload,
  act,
}: {
  loading: boolean
  error: Error | null
  reload: () => void
  act: Awaited<ReturnType<typeof employeeService.activity>> | null
}) {
  if (error && !act) return <ErrorState message={errorMessage(error)} onRetry={reload} />
  if (loading && !act) return <Skeleton className="h-40 w-full" />
  if (!act) return null

  const summary = act.attendance_summary ?? {}
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {Object.entries(summary).map(([key, value]) => (
          <Badge key={key} tone={toneFor(key)}>
            {humanize(key)}: {value}
          </Badge>
        ))}
      </div>
      {!act.attendance.length ? (
        <EmptyState icon={<span />} title="No attendance in this period" />
      ) : (
        <ul className="divide-y divide-zinc-100 dark:divide-white/5">
          {act.attendance.map((row) => (
            <li key={row.attendance_date} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <div>
                <p className="font-medium text-zinc-900 dark:text-white">{formatDate(row.attendance_date)}</p>
                <p className="text-xs text-zinc-500">
                  {row.shift_name ?? 'No shift'}
                  {row.check_in ? ` · ${formatDateTime(row.check_in)}` : ''}
                  {row.check_out ? ` → ${formatDateTime(row.check_out)}` : ''}
                </p>
              </div>
              <div className="text-right">
                <Badge tone={toneFor(row.status)}>{humanize(row.status)}</Badge>
                {row.hours != null && <p className="mt-1 text-xs text-zinc-500">{row.hours}h</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function LeavesTab({
  loading,
  error,
  reload,
  act,
}: {
  loading: boolean
  error: Error | null
  reload: () => void
  act: Awaited<ReturnType<typeof employeeService.activity>> | null
}) {
  if (error && !act) return <ErrorState message={errorMessage(error)} onRetry={reload} />
  if (loading && !act) return <Skeleton className="h-40 w-full" />
  if (!act) return null
  if (!act.leaves.length) return <EmptyState icon={<span />} title="No leave requests" />

  return (
    <ul className="divide-y divide-zinc-100 dark:divide-white/5">
      {act.leaves.map((leave) => (
        <li key={leave.id} className="py-3 text-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-medium text-zinc-900 dark:text-white">
                {humanize(leave.leave_type)} · {formatDate(leave.start_date)}
                {leave.end_date !== leave.start_date ? ` → ${formatDate(leave.end_date)}` : ''}
              </p>
              <p className="mt-0.5 text-zinc-500">{leave.reason}</p>
            </div>
            <Badge tone={toneFor(leave.status)}>{humanize(leave.status)}</Badge>
          </div>
        </li>
      ))}
    </ul>
  )
}

function ActivityTab({
  loading,
  error,
  reload,
  act,
}: {
  loading: boolean
  error: Error | null
  reload: () => void
  act: Awaited<ReturnType<typeof employeeService.activity>> | null
}) {
  if (error && !act) return <ErrorState message={errorMessage(error)} onRetry={reload} />
  if (loading && !act) return <Skeleton className="h-40 w-full" />
  if (!act) return null

  if (!act.linked_user) {
    return <EmptyState icon={<span />} title="No linked login" description="Login history and audited actions require a linked system user." />
  }

  return (
    <div className="space-y-6">
      <section>
        <h3 className="mb-2 text-sm font-semibold text-zinc-900 dark:text-white">Recent logins</h3>
        {!act.logins.length ? (
          <p className="text-sm text-zinc-500">No login history.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {act.logins.map((login, i) => (
              <li key={`${login.created_at}-${i}`} className="flex justify-between gap-3">
                <span className={login.success ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600'}>
                  {login.success ? 'Success' : login.failure_reason ?? 'Failed'}
                  {login.portal ? ` · ${login.portal}` : ''}
                </span>
                <span className="text-zinc-500">{timeAgo(login.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold text-zinc-900 dark:text-white">Audited actions</h3>
        {!act.actions.length ? (
          <p className="text-sm text-zinc-500">No actions in this period.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {act.actions.map((action, i) => (
              <li key={`${action.created_at}-${i}`} className="rounded-xl bg-zinc-50 px-3 py-2 dark:bg-white/[0.03]">
                <div className="flex justify-between gap-2">
                  <span className="font-medium text-zinc-900 dark:text-white">{action.action}</span>
                  <span className="text-xs text-zinc-500">{timeAgo(action.created_at)}</span>
                </div>
                <p className="text-xs text-zinc-500">
                  {action.entity_type}
                  {action.branch_name ? ` · ${action.branch_name}` : ''}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function Field({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={cn('rounded-xl bg-zinc-50 px-3 py-2.5 dark:bg-white/[0.03]', className)}>
      <dt className="text-[11px] tracking-wide text-zinc-500 uppercase">{label}</dt>
      <dd className="mt-0.5 font-medium text-zinc-900 dark:text-white">{value}</dd>
    </div>
  )
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-zinc-50 px-3 py-2.5 dark:bg-white/[0.03]">
      <p className="text-[11px] text-zinc-500 uppercase">{label}</p>
      <p className="mt-0.5 text-base font-bold text-zinc-900 dark:text-white">{value}</p>
    </div>
  )
}
