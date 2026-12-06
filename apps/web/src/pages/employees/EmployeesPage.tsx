import {
  Banknote,
  MoreVertical,
  Pencil,
  Plus,
  Power,
  Trash2,
  UserRound,
  Users,
  UserCheck,
  UserX,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { FilterBar, SearchInput } from '@/components/data/Filters'
import { humanize, MiniStat, toneFor } from '@/components/data/Stats'
import { DataTable, type Column } from '@/components/data/DataTable'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Avatar, Dropdown, MenuItem } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatCompactCurrency, formatCurrency, formatDate, formatNumber } from '@/lib/format'
import { employeeService } from '@/services/employee.service'
import type { Employee, EmployeeStatus } from '@/types/people'
import { EmployeeFormModal } from './EmployeeFormModal'
import { EmployeeProfileDrawer } from './EmployeeProfileDrawer'

const STATUSES: EmployeeStatus[] = ['active', 'on_leave', 'resigned', 'terminated']

export function EmployeesPage() {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()

  const [status, setStatus] = useState<EmployeeStatus | ''>('')
  const [designation, setDesignation] = useState('')
  const list = useListQuery([status, designation])

  const result = useAsync(
    () =>
      employeeService.list({
        ...list.params,
        status: status || undefined,
        designation: designation || undefined,
      }),
    [list.params.page, list.params.pageSize, list.params.search, list.params.branch_id, status, designation],
  )

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Employee | null>(null)
  const [profileId, setProfileId] = useState<string | null>(null)
  const [statusTarget, setStatusTarget] = useState<Employee | null>(null)
  const [nextStatus, setNextStatus] = useState<EmployeeStatus>('active')
  const [leavingDate, setLeavingDate] = useState('')
  const [statusReason, setStatusReason] = useState('')
  const [statusSaving, setStatusSaving] = useState(false)

  const canCreate = can('employees.create')
  const canUpdate = can('employees.update')
  const canDelete = can('employees.delete')
  const summary = result.data?.summary
  const designations = result.data?.designations ?? []
  const rows = result.data?.data

  const remove = async (employee: Employee) => {
    const ok = await confirm({
      title: `Delete ${employee.full_name}?`,
      message: 'Employees with attendance, leave, commission or payment history cannot be deleted — mark them resigned or terminated instead.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await employeeService.remove(employee.id)
      toast.success('Employee deleted')
      await result.reload()
    } catch (err) {
      toast.error('Could not delete employee', errorMessage(err))
    }
  }

  const columns = useMemo<Column<Employee>[]>(
    () => [
      {
        key: 'name',
        header: 'Employee',
        render: (row) => (
          <div className="flex items-center gap-3">
            <Avatar name={row.full_name} size="sm" />
            <div className="min-w-0">
              <p className="truncate font-medium text-zinc-900 dark:text-white">{row.full_name}</p>
              <p className="truncate text-xs text-zinc-500">
                {row.employee_code}
                {row.designation ? ` · ${row.designation}` : ''}
              </p>
            </div>
          </div>
        ),
      },
      {
        key: 'branch',
        header: 'Branch',
        hideOnMobile: true,
        render: (row) => (
          <div>
            <p>{row.branch_name}</p>
            <p className="text-xs text-zinc-500">{row.branch_code}</p>
          </div>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        render: (row) => (
          <Badge tone={toneFor(row.status)} dot>
            {humanize(row.status)}
          </Badge>
        ),
      },
      {
        key: 'today',
        header: 'Today',
        hideOnMobile: true,
        render: (row) =>
          row.today_status ? (
            <Badge tone={toneFor(row.today_status)}>{humanize(row.today_status)}</Badge>
          ) : (
            <span className="text-zinc-400">—</span>
          ),
      },
      {
        key: 'salary',
        header: 'Salary',
        align: 'right',
        hideOnMobile: true,
        render: (row) =>
          typeof row.monthly_salary === 'number' ? (
            <span className="font-medium">{formatCurrency(row.monthly_salary)}</span>
          ) : (
            <span className="text-zinc-400">—</span>
          ),
      },
      {
        key: 'joined',
        header: 'Joined',
        hideOnMobile: true,
        render: (row) => (row.date_of_joining ? formatDate(row.date_of_joining) : '—'),
      },
      {
        key: 'actions',
        header: '',
        align: 'right',
        render: (row) =>
          (canUpdate || canDelete) && (
            <Dropdown
              className="w-48"
              trigger={({ toggle }) => (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    toggle()
                  }}
                  className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/5"
                  aria-label="Employee actions"
                >
                  <MoreVertical className="size-4" />
                </button>
              )}
            >
              {(close) => (
                <div className="py-1.5">
                  {canUpdate && (
                    <MenuItem
                      icon={<Pencil />}
                      onClick={() => {
                        close()
                        setEditing(row)
                        setFormOpen(true)
                      }}
                    >
                      Edit
                    </MenuItem>
                  )}
                  {canUpdate && (
                    <MenuItem
                      icon={<Power />}
                      onClick={() => {
                        close()
                        setStatusTarget(row)
                        setNextStatus(row.status === 'active' ? 'on_leave' : 'active')
                        setLeavingDate('')
                        setStatusReason('')
                      }}
                    >
                      Change status
                    </MenuItem>
                  )}
                  {canDelete && (
                    <>
                      <div className="my-1 h-px bg-zinc-100 dark:bg-white/5" />
                      <MenuItem
                        icon={<Trash2 />}
                        danger
                        onClick={() => {
                          close()
                          void remove(row)
                        }}
                      >
                        Delete
                      </MenuItem>
                    </>
                  )}
                </div>
              )}
            </Dropdown>
          ),
      },
    ],
    [canUpdate, canDelete, confirm, toast, result],
  )

  const saveStatus = async () => {
    if (!statusTarget) return
    setStatusSaving(true)
    try {
      const leaving = nextStatus === 'resigned' || nextStatus === 'terminated'
      await employeeService.setStatus(statusTarget.id, {
        status: nextStatus,
        date_of_leaving: leaving ? leavingDate || null : null,
        reason: statusReason || null,
      })
      toast.success(`${statusTarget.full_name} is now ${humanize(nextStatus).toLowerCase()}`)
      setStatusTarget(null)
      await result.reload()
    } catch (err) {
      toast.error('Could not update status', errorMessage(err))
    } finally {
      setStatusSaving(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Employees"
        description={
          session.isCompanyWide
            ? 'Staff across every branch — salaries and private details appear only when permitted.'
            : 'Staff at your assigned branches.'
        }
        actions={
          canCreate && (
            <Button
              icon={<Plus className="size-4" />}
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              Add employee
            </Button>
          )
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <MiniStat label="Active" value={formatNumber(summary?.active)} icon={<Users />} loading={result.loading && !summary} />
        <MiniStat label="On leave" value={formatNumber(summary?.on_leave)} icon={<UserRound />} tone="amber" loading={result.loading && !summary} />
        <MiniStat label="Inactive" value={formatNumber(summary?.inactive)} icon={<UserX />} tone="red" loading={result.loading && !summary} />
        <MiniStat label="Checked in today" value={formatNumber(summary?.checked_in_today)} icon={<UserCheck />} tone="emerald" loading={result.loading && !summary} />
        <MiniStat
          label="Monthly payroll"
          value={typeof summary?.monthly_payroll === 'number' ? formatCompactCurrency(summary.monthly_payroll) : '—'}
          icon={<Banknote />}
          tone="gold"
          loading={result.loading && !summary}
        />
      </div>

      <Card>
        <FilterBar
          actions={
            <>
            <ImportButton type="employees" title="employees" />
            <ExportMenu
              meta={{ title: 'Employees', filename: 'employees' }}
              columns={[
                { key: 'employee_code', header: 'Code', value: (r) => r.employee_code },
                { key: 'full_name', header: 'Name', value: (r) => r.full_name },
                { key: 'branch_name', header: 'Branch', value: (r) => r.branch_name },
                { key: 'designation', header: 'Designation', value: (r) => r.designation ?? '' },
                { key: 'status', header: 'Status', value: (r) => r.status },
                { key: 'phone', header: 'Phone', value: (r) => r.phone ?? '' },
                {
                  key: 'monthly_salary',
                  header: 'Salary',
                  value: (r) => (typeof r.monthly_salary === 'number' ? r.monthly_salary : ''),
                },
              ]}
              load={() =>
                employeeService.exportRows({
                  search: list.debouncedSearch || undefined,
                  status: status || undefined,
                  designation: designation || undefined,
                  ...list.branch,
                })
              }
            />
            </>
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search name, code or phone" />
          <Select
            value={status}
            onChange={(e) => setStatus(e.target.value as EmployeeStatus | '')}
            wrapperClassName="sm:w-40"
            aria-label="Filter by status"
          >
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          <Select
            value={designation}
            onChange={(e) => setDesignation(e.target.value)}
            wrapperClassName="sm:w-44"
            aria-label="Filter by designation"
          >
            <option value="">All designations</option>
            {designations.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
        </FilterBar>

        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          loading={result.loading}
          error={result.error}
          onRetry={result.reload}
          onRowClick={(row) => setProfileId(row.id)}
          empty={{
            icon: <Users />,
            title: list.debouncedSearch || status || designation ? 'No employees match your filters' : 'No employees yet',
            description: canCreate && !list.debouncedSearch && !status && !designation ? 'Add your first staff member.' : undefined,
            action:
              canCreate && !list.debouncedSearch && !status && !designation ? (
                <Button
                  icon={<Plus className="size-4" />}
                  onClick={() => {
                    setEditing(null)
                    setFormOpen(true)
                  }}
                >
                  Add employee
                </Button>
              ) : undefined,
          }}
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

      <EmployeeFormModal
        open={formOpen}
        employee={editing}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          setFormOpen(false)
          toast.success(editing ? 'Employee updated' : 'Employee created', saved.full_name)
          await result.reload()
        }}
      />

      <EmployeeProfileDrawer employeeId={profileId} onClose={() => setProfileId(null)} />

      <Modal
        open={!!statusTarget}
        onClose={() => setStatusTarget(null)}
        locked={statusSaving}
        title={`Change status — ${statusTarget?.full_name ?? ''}`}
        description="Resigned or terminated staff keep their history and cannot punch attendance."
        footer={
          <>
            <Button variant="outline" onClick={() => setStatusTarget(null)} disabled={statusSaving}>
              Cancel
            </Button>
            <Button onClick={() => void saveStatus()} loading={statusSaving}>
              Update status
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select label="New status" value={nextStatus} onChange={(e) => setNextStatus(e.target.value as EmployeeStatus)}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </Select>
          {(nextStatus === 'resigned' || nextStatus === 'terminated') && (
            <Input label="Leaving date" type="date" value={leavingDate} onChange={(e) => setLeavingDate(e.target.value)} />
          )}
          <Input label="Reason (optional)" value={statusReason} onChange={(e) => setStatusReason(e.target.value)} />
        </div>
      </Modal>
    </>
  )
}
