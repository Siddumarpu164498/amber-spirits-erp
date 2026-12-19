import {
  CalendarCheck,
  CalendarDays,
  Clock,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { DateRangeFilter, FilterBar, rangeParams, type DateRangeValue } from '@/components/data/Filters'
import { humanize, MiniStat, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader, PageHeader } from '@/components/ui/Card'
import { Input, Select, Switch, Textarea } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Tabs } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { useAuth, useSession } from '@/context/AuthContext'
import { useAsk, useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam, useListQuery } from '@/hooks/useListQuery'
import { ApiError, errorMessage } from '@/lib/api'
import { cn, formatDate, formatDateTime, formatNumber } from '@/lib/format'
import { attendanceService } from '@/services/attendance.service'
import { employeeService } from '@/services/employee.service'
import type {
  AttendanceRecord,
  AttendanceStatus,
  DailyAttendanceRow,
  LeaveInput,
  LeaveRecord,
  LeaveStatus,
  LeaveType,
  MonthlyAttendanceRow,
  Shift,
  ShiftInput,
  ShiftType,
} from '@/types/people'

const TABS = [
  { id: 'today', label: 'Today', icon: <CalendarCheck /> },
  { id: 'records', label: 'Records', icon: <CalendarDays /> },
  { id: 'monthly', label: 'Monthly', icon: <CalendarDays /> },
  { id: 'leaves', label: 'Leaves', icon: <Clock /> },
  { id: 'shifts', label: 'Shifts', icon: <Clock /> },
]

const MARK_STATUSES: AttendanceStatus[] = ['present', 'absent', 'half_day', 'leave', 'holiday']
const LEAVE_TYPES: LeaveType[] = ['casual', 'sick', 'earned', 'unpaid', 'other']
const LEAVE_STATUSES: LeaveStatus[] = ['pending', 'approved', 'rejected', 'cancelled']
const SHIFT_TYPES: ShiftType[] = ['morning', 'evening', 'night', 'custom']

function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function currentMonth() {
  return todayIso().slice(0, 7)
}

function timeLabel(value: string | null | undefined) {
  if (!value) return '—'
  return formatDateTime(value)
}

/** Mirrors the API: the full branch register is for managers; everyone else sees only their own attendance. */
function useSeesRegister() {
  const { canAny } = useAuth()
  return canAny('attendance.update', 'employees.view')
}

export function AttendancePage() {
  const seesRegister = useSeesRegister()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || 'today'
  const setTab = (id: string) => {
    const next = new URLSearchParams(params)
    next.set('tab', id)
    setParams(next, { replace: true })
  }

  return (
    <>
      <PageHeader
        title="Attendance"
        description={seesRegister ? 'Daily register, leave requests and shift schedules.' : 'Your attendance, leave requests and shift schedules.'}
      />
      <div className="mb-5">
        <Tabs tabs={TABS} active={tab} onChange={setTab} />
      </div>
      {tab === 'today' && <TodayTab />}
      {tab === 'records' && <RecordsTab />}
      {tab === 'monthly' && <MonthlyTab />}
      {tab === 'leaves' && <LeavesTab />}
      {tab === 'shifts' && <ShiftsTab />}
    </>
  )
}

function TodayTab() {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const branch = useBranchParam()
  const [date, setDate] = useState(todayIso)
  const [marks, setMarks] = useState<Record<string, AttendanceStatus>>({})
  const [saving, setSaving] = useState(false)
  const [punching, setPunching] = useState(false)

  const daily = useAsync(() => attendanceService.daily({ date, ...branch }), [date, branch.branch_id])
  const myEmployee = useAsync(
    async () => {
      const options = await employeeService.options(branch)
      return options.find((e) => e.user_id === session.user.id) ?? null
    },
    [session.user.id, branch.branch_id],
  )

  useEffect(() => {
    if (!daily.data) return
    const next: Record<string, AttendanceStatus> = {}
    for (const row of daily.data.rows) {
      if (row.status) next[row.employee_id] = row.status
      else if (row.on_leave_type) next[row.employee_id] = 'leave'
      else next[row.employee_id] = 'present'
    }
    setMarks(next)
  }, [daily.data])

  const summary = daily.data?.summary
  const myRow = daily.data?.rows.find((r) => r.employee_id === myEmployee.data?.id)

  const setAll = (status: AttendanceStatus) => {
    if (!daily.data) return
    const next: Record<string, AttendanceStatus> = {}
    for (const row of daily.data.rows) next[row.employee_id] = status
    setMarks(next)
  }

  const saveMarks = async () => {
    if (!daily.data?.rows.length) return
    setSaving(true)
    try {
      const result = await attendanceService.mark({
        date,
        entries: daily.data.rows.map((row) => ({
          employee_id: row.employee_id,
          status: marks[row.employee_id] ?? row.status ?? 'present',
        })),
      })
      toast.success(`Saved ${result.saved} attendance mark${result.saved === 1 ? '' : 's'}`)
      await daily.reload()
    } catch (err) {
      toast.error('Could not save attendance', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const punch = async (kind: 'in' | 'out') => {
    if (!myEmployee.data) return
    setPunching(true)
    try {
      if (kind === 'in') await attendanceService.checkIn({ employee_id: myEmployee.data.id })
      else await attendanceService.checkOut({ employee_id: myEmployee.data.id })
      toast.success(kind === 'in' ? 'Checked in' : 'Checked out')
      await daily.reload()
    } catch (err) {
      toast.error(kind === 'in' ? 'Check-in failed' : 'Check-out failed', errorMessage(err))
    } finally {
      setPunching(false)
    }
  }

  const punchOther = async (row: DailyAttendanceRow, kind: 'in' | 'out') => {
    try {
      if (kind === 'in') await attendanceService.checkIn({ employee_id: row.employee_id })
      else await attendanceService.checkOut({ employee_id: row.employee_id })
      toast.success(`${row.full_name} ${kind === 'in' ? 'checked in' : 'checked out'}`)
      await daily.reload()
    } catch (err) {
      toast.error('Punch failed', errorMessage(err))
    }
  }

  const canMark = can('attendance.update')
  const canPunchOthers = can('attendance.create')

  return (
    <div className="space-y-5">
      {myEmployee.data && (
        <Card className="overflow-hidden">
          <div className="bg-gradient-to-r from-wine-700 via-wine-600 to-gold-500 px-5 py-4 text-zinc-950">
            <p className="text-xs font-medium tracking-wide uppercase opacity-80">My attendance</p>
            <h3 className="mt-1 text-lg font-semibold">{myEmployee.data.full_name}</h3>
            <p className="text-sm opacity-90">
              {myEmployee.data.employee_code}
              {myEmployee.data.designation ? ` · ${myEmployee.data.designation}` : ''}
            </p>
          </div>
          <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-sm">
              <p>
                Status:{' '}
                {myRow?.status ? (
                  <Badge tone={toneFor(myRow.status)}>{humanize(myRow.status)}</Badge>
                ) : (
                  <span className="text-zinc-500">Not marked</span>
                )}
              </p>
              <p className="mt-1 text-zinc-500">
                In {timeLabel(myRow?.check_in)} · Out {timeLabel(myRow?.check_out)}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                icon={<LogIn className="size-4" />}
                onClick={() => void punch('in')}
                loading={punching}
                disabled={!!myRow?.check_in || date !== todayIso()}
              >
                Check in
              </Button>
              <Button
                variant="outline"
                icon={<LogOut className="size-4" />}
                onClick={() => void punch('out')}
                loading={punching}
                disabled={!myRow?.check_in || !!myRow?.check_out || date !== todayIso()}
              >
                Check out
              </Button>
            </div>
          </div>
        </Card>
      )}

      {daily.data?.scope !== 'self' && <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <MiniStat label="Total" value={formatNumber(summary?.total)} icon={<CalendarCheck />} loading={daily.loading && !summary} />
        {MARK_STATUSES.map((s) => (
          <MiniStat
            key={s}
            label={humanize(s)}
            value={formatNumber(summary?.[s] ?? 0)}
            icon={<Clock />}
            tone={s === 'present' ? 'emerald' : s === 'absent' ? 'red' : 'amber'}
            loading={daily.loading && !summary}
          />
        ))}
      </div>}

      <Card>
        <FilterBar
          actions={
            canMark && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => setAll('present')}>
                  All present
                </Button>
                <Button variant="outline" size="sm" onClick={() => setAll('absent')}>
                  All absent
                </Button>
                <Button onClick={() => void saveMarks()} loading={saving} disabled={!daily.data?.rows.length}>
                  Save marks
                </Button>
              </div>
            )
          }
        >
          <Input type="date" aria-label="Attendance date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} wrapperClassName="sm:w-44" />
        </FilterBar>

        {daily.error && !daily.data ? (
          <ErrorState message={errorMessage(daily.error)} onRetry={daily.reload} />
        ) : daily.loading && !daily.data ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : !daily.data?.rows.length ? (
          daily.data?.scope === 'self' ? (
            <EmptyState icon={<CalendarCheck />} title="No attendance to show" description="Your attendance appears here once your login is linked to an employee record." />
          ) : (
            <EmptyState icon={<CalendarCheck />} title="No staff for this date" description="Active employees for the selected branch appear here." />
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50/70 text-left dark:border-white/5 dark:bg-white/[0.02]">
                  <th className="px-4 py-3 font-medium">Employee</th>
                  <th className="px-4 py-3 font-medium">Branch / shift</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Check-in / out</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {daily.data.rows.map((row) => (
                  <tr key={row.employee_id} className="border-b border-zinc-100 dark:border-white/5">
                    <td className="px-4 py-3">
                      <p className="font-medium text-zinc-900 dark:text-white">{row.full_name}</p>
                      <p className="text-xs text-zinc-500">
                        {row.employee_code}
                        {row.designation ? ` · ${row.designation}` : ''}
                        {row.on_leave_type ? ` · approved ${row.on_leave_type}` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-zinc-600 dark:text-zinc-300">
                      <p>{row.branch_name}</p>
                      <p className="text-xs text-zinc-500">{row.shift_name ?? 'No shift'}</p>
                    </td>
                    <td className="px-4 py-3">
                      {canMark ? (
                        <Select
                          value={marks[row.employee_id] ?? 'present'}
                          onChange={(e) => setMarks((m) => ({ ...m, [row.employee_id]: e.target.value as AttendanceStatus }))}
                          aria-label={`Status for ${row.full_name}`}
                          className="min-w-[8rem]"
                        >
                          {MARK_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {humanize(s)}
                            </option>
                          ))}
                        </Select>
                      ) : row.status ? (
                        <Badge tone={toneFor(row.status)}>{humanize(row.status)}</Badge>
                      ) : (
                        <span className="text-zinc-400">Unmarked</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-zinc-500">
                      <div>{timeLabel(row.check_in)}</div>
                      <div>{timeLabel(row.check_out)}</div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canPunchOthers && date === todayIso() && (
                        <div className="inline-flex gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!!row.check_in}
                            onClick={() => void punchOther(row, 'in')}
                            aria-label={`Check in ${row.full_name}`}
                          >
                            In
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!row.check_in || !!row.check_out}
                            onClick={() => void punchOther(row, 'out')}
                            aria-label={`Check out ${row.full_name}`}
                          >
                            Out
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

function RecordsTab() {
  const branch = useBranchParam()
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_month' })
  const [status, setStatus] = useState<AttendanceStatus | ''>('')
  const list = useListQuery([range.range, range.from, range.to, status])

  const result = useAsync(
    () =>
      attendanceService.records({
        page: list.page,
        pageSize: list.pageSize,
        status: status || undefined,
        ...branch,
        ...rangeParams(range),
      }),
    [list.page, list.pageSize, branch.branch_id, range.range, range.from, range.to, status],
  )

  const columns: Column<AttendanceRecord>[] = [
    {
      key: 'date',
      header: 'Date',
      render: (r) => formatDate(r.attendance_date),
    },
    {
      key: 'employee',
      header: 'Employee',
      render: (r) => (
        <div>
          <p className="font-medium">{r.full_name}</p>
          <p className="text-xs text-zinc-500">{r.employee_code}</p>
        </div>
      ),
    },
    { key: 'branch', header: 'Branch', hideOnMobile: true, render: (r) => r.branch_name },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <Badge tone={toneFor(r.status)}>{humanize(r.status)}</Badge>,
    },
    {
      key: 'times',
      header: 'In / Out',
      hideOnMobile: true,
      render: (r) => (
        <span className="text-xs text-zinc-500">
          {timeLabel(r.check_in)} → {timeLabel(r.check_out)}
        </span>
      ),
    },
    { key: 'hours', header: 'Hours', align: 'right', render: (r) => (r.hours != null ? r.hours : '—') },
  ]

  return (
    <Card>
      <FilterBar
        actions={
          <>
          <ImportButton type="attendance" title="attendance records" />
          <ExportMenu
            meta={{ title: 'Attendance records', filename: 'attendance-records' }}
            columns={[
              { key: 'attendance_date', header: 'Date', value: (r) => r.attendance_date },
              { key: 'full_name', header: 'Employee', value: (r) => r.full_name },
              { key: 'employee_code', header: 'Code', value: (r) => r.employee_code },
              { key: 'branch_name', header: 'Branch', value: (r) => r.branch_name },
              { key: 'status', header: 'Status', value: (r) => r.status },
              { key: 'hours', header: 'Hours', value: (r) => r.hours ?? '' },
            ]}
            load={async () => {
              const page = await attendanceService.records({
                page: 1,
                pageSize: 5000,
                status: status || undefined,
                ...branch,
                ...rangeParams(range),
              })
              return page.data
            }}
          />
          </>
        }
      >
        <DateRangeFilter value={range} onChange={setRange} />
        <Select value={status} onChange={(e) => setStatus(e.target.value as AttendanceStatus | '')} wrapperClassName="sm:w-40" aria-label="Status">
          <option value="">All statuses</option>
          {MARK_STATUSES.map((s) => (
            <option key={s} value={s}>
              {humanize(s)}
            </option>
          ))}
        </Select>
      </FilterBar>
      <DataTable
        columns={columns}
        rows={result.data?.data}
        rowKey={(r) => r.id}
        loading={result.loading}
        error={result.error}
        onRetry={result.reload}
        empty={{ icon: <CalendarDays />, title: 'No attendance records' }}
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
  )
}

function MonthlyTab() {
  const branch = useBranchParam()
  const [month, setMonth] = useState(currentMonth)
  const monthly = useAsync(() => attendanceService.monthly({ month, ...branch }), [month, branch.branch_id])

  const days = monthly.data?.days_in_month ?? 0
  const dayNums = useMemo(() => Array.from({ length: days }, (_, i) => String(i + 1).padStart(2, '0')), [days])

  const statusCell = (status: AttendanceStatus | undefined) => {
    if (!status) return <span className="text-zinc-300 dark:text-zinc-700">·</span>
    const letter = status === 'present' ? 'P' : status === 'absent' ? 'A' : status === 'half_day' ? 'H' : status === 'leave' ? 'L' : 'O'
    return (
      <span
        title={humanize(status)}
        className={cn(
          'inline-flex size-6 items-center justify-center rounded text-[10px] font-bold',
          status === 'present' && 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300',
          status === 'absent' && 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300',
          status === 'half_day' && 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300',
          status === 'leave' && 'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300',
          status === 'holiday' && 'bg-zinc-100 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-200',
        )}
      >
        {letter}
      </span>
    )
  }

  return (
    <Card>
      <FilterBar
        actions={
          <ExportMenu
            meta={{ title: `Attendance ${month}`, filename: `attendance-${month}` }}
            columns={[
              { key: 'full_name', header: 'Employee', value: (r: MonthlyAttendanceRow) => r.full_name },
              { key: 'employee_code', header: 'Code', value: (r) => r.employee_code },
              { key: 'branch_name', header: 'Branch', value: (r) => r.branch_name },
              { key: 'present', header: 'Present', value: (r) => r.present },
              { key: 'absent', header: 'Absent', value: (r) => r.absent },
              { key: 'half_day', header: 'Half day', value: (r) => r.half_day },
              { key: 'leave', header: 'Leave', value: (r) => r.leave },
              { key: 'holiday', header: 'Holiday', value: (r) => r.holiday },
              { key: 'hours', header: 'Hours', value: (r) => r.hours },
            ]}
            load={async () => monthly.data?.rows ?? []}
            disabled={!monthly.data?.rows.length}
          />
        }
      >
        <Input type="month" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} wrapperClassName="sm:w-44" />
      </FilterBar>

      {monthly.error && !monthly.data ? (
        <ErrorState message={errorMessage(monthly.error)} onRetry={monthly.reload} />
      ) : monthly.loading && !monthly.data ? (
        <div className="p-5">
          <Skeleton className="h-64 w-full" />
        </div>
      ) : !monthly.data?.rows.length ? (
        <EmptyState icon={<CalendarDays />} title="No monthly data" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-max text-xs">
            <thead>
              <tr className="border-b border-zinc-100 bg-zinc-50/70 dark:border-white/5 dark:bg-white/[0.02]">
                <th className="sticky left-0 z-10 bg-zinc-50 px-3 py-2 text-left font-medium dark:bg-zinc-900">Employee</th>
                {dayNums.map((d) => (
                  <th key={d} className="px-1 py-2 text-center font-medium">
                    {Number(d)}
                  </th>
                ))}
                <th className="px-2 py-2 text-right">P</th>
                <th className="px-2 py-2 text-right">A</th>
                <th className="px-2 py-2 text-right">L</th>
                <th className="px-2 py-2 text-right">Hrs</th>
              </tr>
            </thead>
            <tbody>
              {monthly.data.rows.map((row) => (
                <tr key={row.employee_id} className="border-b border-zinc-100 dark:border-white/5">
                  <td className="sticky left-0 z-10 bg-white px-3 py-2 dark:bg-zinc-900">
                    <p className="font-medium text-zinc-900 dark:text-white">{row.full_name}</p>
                    <p className="text-[10px] text-zinc-500">{row.branch_name}</p>
                  </td>
                  {dayNums.map((d) => (
                    <td key={d} className="px-1 py-1.5 text-center">
                      {statusCell(row.days?.[d] ?? row.days?.[String(Number(d))])}
                    </td>
                  ))}
                  <td className="px-2 py-2 text-right">{row.present}</td>
                  <td className="px-2 py-2 text-right">{row.absent}</td>
                  <td className="px-2 py-2 text-right">{row.leave}</td>
                  <td className="px-2 py-2 text-right">{row.hours}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

function LeavesTab() {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const ask = useAsk()
  const branch = useBranchParam()
  const [status, setStatus] = useState<LeaveStatus | ''>('pending')
  const list = useListQuery([status])
  const [formOpen, setFormOpen] = useState(false)

  const result = useAsync(
    () =>
      attendanceService.leaves({
        page: list.page,
        pageSize: list.pageSize,
        status: status || undefined,
        ...branch,
      }),
    [list.page, list.pageSize, branch.branch_id, status],
  )

  const counts = useMemo(() => {
    const map: Record<string, number> = {}
    for (const c of result.data?.counts ?? []) map[c.status] = c.count
    return map
  }, [result.data])

  const decide = async (leave: LeaveRecord, decision: 'approve' | 'reject' | 'cancel') => {
    const labels = { approve: 'Approve', reject: 'Reject', cancel: 'Cancel' }
    let note: string | null = null
    if (decision === 'reject') {
      note = await ask({
        title: `Reject leave for ${leave.full_name}?`,
        message: `${formatDate(leave.start_date)} → ${formatDate(leave.end_date)} · ${humanize(leave.leave_type)}`,
        label: 'Reason for rejection',
        placeholder: 'Shared with the employee',
        confirmLabel: 'Reject leave',
        danger: true,
      })
      if (note === null) return
    } else {
      const ok = await confirm({
        title: `${labels[decision]} leave for ${leave.full_name}?`,
        message: `${formatDate(leave.start_date)} → ${formatDate(leave.end_date)} · ${humanize(leave.leave_type)}`,
        confirmLabel: labels[decision],
        danger: decision === 'cancel',
      })
      if (!ok) return
    }
    try {
      await attendanceService.leaveDecision(leave.id, { decision, note })
      toast.success(`Leave ${decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'cancelled'}`)
      await result.reload()
    } catch (err) {
      toast.error('Could not update leave', errorMessage(err))
    }
  }

  const columns: Column<LeaveRecord>[] = [
    {
      key: 'employee',
      header: 'Employee',
      render: (r) => (
        <div>
          <p className="font-medium">{r.full_name}</p>
          <p className="text-xs text-zinc-500">{r.employee_code}</p>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type / dates',
      render: (r) => (
        <div>
          <p>{humanize(r.leave_type)}</p>
          <p className="text-xs text-zinc-500">
            {formatDate(r.start_date)}
            {r.end_date !== r.start_date ? ` → ${formatDate(r.end_date)}` : ''} · {r.days ?? '—'} day(s)
          </p>
        </div>
      ),
    },
    { key: 'reason', header: 'Reason', hideOnMobile: true, render: (r) => <span className="line-clamp-2 max-w-xs">{r.reason}</span> },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <Badge tone={toneFor(r.status)}>{humanize(r.status)}</Badge>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => {
        const canUpdate = can('attendance.update')
        const own = r.requested_by === session.user.id
        return (
          <div className="flex flex-wrap justify-end gap-1">
            {canUpdate && r.status === 'pending' && (
              <>
                <Button size="sm" onClick={() => void decide(r, 'approve')}>
                  Approve
                </Button>
                <Button size="sm" variant="danger" onClick={() => void decide(r, 'reject')}>
                  Reject
                </Button>
              </>
            )}
            {(canUpdate || own) && (r.status === 'pending' || r.status === 'approved') && (
              <Button size="sm" variant="outline" onClick={() => void decide(r, 'cancel')}>
                Cancel
              </Button>
            )}
          </div>
        )
      },
    },
  ]

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {LEAVE_STATUSES.map((s) => (
          <MiniStat
            key={s}
            label={humanize(s)}
            value={formatNumber(counts[s] ?? 0)}
            icon={<Clock />}
            tone={s === 'approved' ? 'emerald' : s === 'pending' ? 'amber' : s === 'rejected' ? 'red' : 'wine'}
            active={status === s}
            onClick={() => setStatus(status === s ? '' : s)}
          />
        ))}
      </div>

      <Card>
        <FilterBar
          actions={
            (can('attendance.create') || can('attendance.view')) && (
              <Button icon={<Plus className="size-4" />} onClick={() => setFormOpen(true)}>
                Apply leave
              </Button>
            )
          }
        >
          <Select value={status} onChange={(e) => setStatus(e.target.value as LeaveStatus | '')} wrapperClassName="sm:w-40" aria-label="Leave status">
            <option value="">All statuses</option>
            {LEAVE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
        </FilterBar>
        <DataTable
          columns={columns}
          rows={result.data?.data}
          rowKey={(r) => r.id}
          loading={result.loading}
          error={result.error}
          onRetry={result.reload}
          empty={{ icon: <Clock />, title: 'No leave requests' }}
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

      <LeaveFormModal open={formOpen} onClose={() => setFormOpen(false)} onSaved={async () => { setFormOpen(false); toast.success('Leave requested'); await result.reload() }} />
    </>
  )
}

function LeaveFormModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const session = useSession()
  const branch = useBranchParam()
  const [form, setForm] = useState<LeaveInput>({
    employee_id: '',
    leave_type: 'casual',
    start_date: '',
    end_date: '',
    reason: '',
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const employees = useAsync(() => employeeService.options(branch), [branch.branch_id], open)
  const mine = employees.data?.find((e) => e.user_id === session.user.id)

  useEffect(() => {
    if (open) {
      setForm({
        employee_id: mine?.id ?? '',
        leave_type: 'casual',
        start_date: '',
        end_date: '',
        reason: '',
      })
      setErrors({})
      setFormError(null)
    }
  }, [open, mine?.id])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!form.employee_id) next.employee_id = 'Select an employee'
    if (!form.start_date) next.start_date = 'Required'
    if (!form.end_date) next.end_date = 'Required'
    if (form.end_date && form.start_date && form.end_date < form.start_date) next.end_date = 'Must be on or after start'
    if (form.reason.trim().length < 3) next.reason = 'Give a reason'
    setErrors(next)
    if (Object.keys(next).length) return
    setSaving(true)
    setFormError(null)
    try {
      await attendanceService.requestLeave(form)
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
      title="Apply for leave"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="leave-form" loading={saving}>
            Submit request
          </Button>
        </>
      }
    >
      <form id="leave-form" onSubmit={submit} className="space-y-4" noValidate>
        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </div>
        )}
        <Select label="Employee" required value={form.employee_id} onChange={(e) => setForm((f) => ({ ...f, employee_id: e.target.value }))} error={errors.employee_id}>
          <option value="">Select employee</option>
          {(employees.data ?? []).map((e) => (
            <option key={e.id} value={e.id}>
              {e.full_name} ({e.employee_code}) — {e.branch_name}
            </option>
          ))}
        </Select>
        <Select label="Leave type" value={form.leave_type} onChange={(e) => setForm((f) => ({ ...f, leave_type: e.target.value as LeaveType }))}>
          {LEAVE_TYPES.map((t) => (
            <option key={t} value={t}>
              {humanize(t)}
            </option>
          ))}
        </Select>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="From" type="date" required value={form.start_date} onChange={(e) => setForm((f) => ({ ...f, start_date: e.target.value }))} error={errors.start_date} />
          <Input label="To" type="date" required value={form.end_date} onChange={(e) => setForm((f) => ({ ...f, end_date: e.target.value }))} error={errors.end_date} />
        </div>
        <Textarea label="Reason" required value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} error={errors.reason} rows={3} />
      </form>
    </Modal>
  )
}

function ShiftsTab() {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const branch = useBranchParam()
  const [editing, setEditing] = useState<Shift | null>(null)
  const [formOpen, setFormOpen] = useState(false)

  const shifts = useAsync(() => attendanceService.shifts(branch), [branch.branch_id])
  const canEdit = can('employees.update')

  const remove = async (shift: Shift) => {
    const ok = await confirm({
      title: `Delete ${shift.name}?`,
      message: 'Shifts assigned to employees or attendance cannot be deleted — deactivate them instead.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await attendanceService.removeShift(shift.id)
      toast.success('Shift deleted')
      await shifts.reload()
    } catch (err) {
      toast.error('Could not delete shift', errorMessage(err))
    }
  }

  const columns: Column<Shift>[] = [
    {
      key: 'name',
      header: 'Shift',
      render: (r) => (
        <div>
          <p className="font-medium">{r.name}</p>
          <p className="text-xs text-zinc-500">{humanize(r.shift_type)}</p>
        </div>
      ),
    },
    {
      key: 'time',
      header: 'Hours',
      render: (r) => `${String(r.start_time).slice(0, 5)} – ${String(r.end_time).slice(0, 5)}`,
    },
    {
      key: 'branch',
      header: 'Scope',
      render: (r) => r.branch_name ?? 'Company-wide',
    },
    { key: 'staff', header: 'Staff', align: 'right', render: (r) => r.employee_count },
    {
      key: 'active',
      header: 'Status',
      render: (r) => (
        <Badge tone={r.is_active ? 'success' : 'neutral'} dot>
          {r.is_active ? 'Active' : 'Inactive'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) =>
        canEdit && (
          <div className="flex justify-end gap-1">
            <Button
              size="sm"
              variant="ghost"
              icon={<Pencil className="size-3.5" />}
              onClick={() => {
                setEditing(r)
                setFormOpen(true)
              }}
              aria-label={`Edit ${r.name}`}
            />
            <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => void remove(r)} aria-label={`Delete ${r.name}`} />
          </div>
        ),
    },
  ]

  return (
    <>
      <Card>
        <CardHeader
          title="Shifts"
          description={session.isCompanyWide ? 'Branch or company-wide working hours.' : 'Shifts for your branches. Company-wide shifts are managed at head office.'}
          action={
            canEdit && (
              <Button
                icon={<Plus className="size-4" />}
                onClick={() => {
                  setEditing(null)
                  setFormOpen(true)
                }}
              >
                Add shift
              </Button>
            )
          }
        />
        <div className="mt-4">
          <DataTable
            columns={columns}
            rows={shifts.data}
            rowKey={(r) => r.id}
            loading={shifts.loading}
            error={shifts.error}
            onRetry={shifts.reload}
            empty={{ icon: <Clock />, title: 'No shifts yet', action: canEdit && <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>Add shift</Button> }}
          />
        </div>
      </Card>

      <ShiftFormModal
        open={formOpen}
        shift={editing}
        onClose={() => setFormOpen(false)}
        onSaved={async () => {
          setFormOpen(false)
          toast.success(editing ? 'Shift updated' : 'Shift created')
          await shifts.reload()
        }}
      />
    </>
  )
}

function ShiftFormModal({
  open,
  shift,
  onClose,
  onSaved,
}: {
  open: boolean
  shift: Shift | null
  onClose: () => void
  onSaved: () => void
}) {
  const session = useSession()
  const [form, setForm] = useState<ShiftInput>({
    branch_id: '',
    name: '',
    shift_type: 'morning',
    start_time: '09:00',
    end_time: '17:00',
    is_active: true,
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm({
      branch_id: shift?.branch_id ?? (session.isCompanyWide ? '' : session.branches[0]?.id ?? ''),
      name: shift?.name ?? '',
      shift_type: shift?.shift_type ?? 'morning',
      start_time: shift ? String(shift.start_time).slice(0, 5) : '09:00',
      end_time: shift ? String(shift.end_time).slice(0, 5) : '17:00',
      is_active: shift?.is_active ?? true,
    })
    setErrors({})
    setFormError(null)
  }, [open, shift, session])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (form.name.trim().length < 2) next.name = 'Name is required'
    if (form.start_time === form.end_time) next.end_time = 'Must differ from start'
    if (!session.isCompanyWide && !form.branch_id) next.branch_id = 'Select a branch'
    setErrors(next)
    if (Object.keys(next).length) return
    setSaving(true)
    setFormError(null)
    const payload: ShiftInput = {
      ...form,
      branch_id: form.branch_id || null,
      name: form.name.trim(),
    }
    try {
      if (shift) await attendanceService.updateShift(shift.id, payload)
      else await attendanceService.createShift(payload)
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
      title={shift ? `Edit ${shift.name}` : 'Add shift'}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="shift-form" loading={saving}>
            {shift ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <form id="shift-form" onSubmit={submit} className="space-y-4" noValidate>
        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </div>
        )}
        <Input label="Name" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} error={errors.name} />
        <Select
          label="Branch"
          value={form.branch_id ?? ''}
          onChange={(e) => setForm((f) => ({ ...f, branch_id: e.target.value }))}
          error={errors.branch_id}
          hint={session.isCompanyWide ? 'Leave blank for a company-wide shift' : undefined}
        >
          {session.isCompanyWide && <option value="">Company-wide</option>}
          {session.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Select label="Type" value={form.shift_type} onChange={(e) => setForm((f) => ({ ...f, shift_type: e.target.value as ShiftType }))}>
          {SHIFT_TYPES.map((t) => (
            <option key={t} value={t}>
              {humanize(t)}
            </option>
          ))}
        </Select>
        <div className="grid grid-cols-2 gap-4">
          <Input label="Start" type="time" required value={form.start_time} onChange={(e) => setForm((f) => ({ ...f, start_time: e.target.value }))} error={errors.start_time} />
          <Input label="End" type="time" required value={form.end_time} onChange={(e) => setForm((f) => ({ ...f, end_time: e.target.value }))} error={errors.end_time} />
        </div>
        <Switch checked={form.is_active} onChange={(checked) => setForm((f) => ({ ...f, is_active: checked }))} label="Active" />
      </form>
    </Modal>
  )
}
