import {
  Building2,
  CalendarDays,
  Clock,
  MapPin,
  MoreVertical,
  Pencil,
  Phone,
  Plus,
  Power,
  Search,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton, statusTone } from '@/components/ui/Feedback'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useDebounce } from '@/hooks/useDebounce'
import { errorMessage } from '@/lib/api'
import { cn, formatCompactCurrency, formatCurrency, formatDate, formatNumber, initials } from '@/lib/format'
import { branchService } from '@/services/branch.service'
import type { Branch, BranchStatus, Weekday } from '@/types'
import { BranchFormModal } from './BranchFormModal'

const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

function todaysHours(branch: Branch) {
  const day = branch.operating_hours?.[WEEKDAYS[new Date().getDay()]]
  if (!day) return 'Hours not set'
  return day.closed ? 'Closed today' : `${day.open} – ${day.close}`
}

export function BranchesPage() {
  const { can, refresh } = useAuth()
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const [params] = useSearchParams()
  const highlight = params.get('highlight')

  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<BranchStatus | ''>('')
  const debounced = useDebounce(search.trim())
  const { data, loading, error, reload } = useAsync(
    () => branchService.list({ search: debounced || undefined, status: status || undefined }),
    [debounced, status],
  )

  const [editing, setEditing] = useState<Branch | null>(null)
  const [formOpen, setFormOpen] = useState(false)

  const canCreate = can('branches.create') && session.isCompanyWide
  const canUpdate = can('branches.update')
  const canDelete = can('branches.delete') && session.isCompanyWide
  const canChangeStatus = canUpdate && session.isCompanyWide

  useEffect(() => {
    if (highlight && data) document.getElementById(`branch-${highlight}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [highlight, data])

  const totals = useMemo(() => {
    const list = data ?? []
    return {
      total: list.length,
      active: list.filter((b) => b.status === 'active').length,
      employees: list.reduce((sum, b) => sum + b.employee_count, 0),
      monthSales: list.reduce((sum, b) => sum + b.month_sales, 0),
    }
  }, [data])

  const afterChange = async () => {
    await Promise.all([reload(), refresh()])
  }

  const changeStatus = async (branch: Branch, next: BranchStatus) => {
    const verbs: Record<BranchStatus, string> = { active: 'Activate', inactive: 'Deactivate', closed: 'Close' }
    const ok = await confirm({
      title: `${verbs[next]} ${branch.name}?`,
      message:
        next === 'active'
          ? 'Staff assigned to this branch will be able to work in it again.'
          : 'Historical data is kept. Staff assigned only to this branch will not be able to sign in while it is not active.',
      confirmLabel: verbs[next],
      danger: next !== 'active',
    })
    if (!ok) return
    try {
      await branchService.setStatus(branch.id, next)
      toast.success(`${branch.name} is now ${next}`)
      await afterChange()
    } catch (err) {
      toast.error('Could not update status', errorMessage(err))
    }
  }

  const remove = async (branch: Branch) => {
    const ok = await confirm({
      title: `Delete ${branch.name}?`,
      message: 'This permanently removes the branch. Branches with sales, stock, staff or other records cannot be deleted — deactivate them instead.',
      confirmLabel: 'Delete branch',
      danger: true,
    })
    if (!ok) return
    try {
      await branchService.remove(branch.id)
      toast.success('Branch deleted')
      await afterChange()
    } catch (err) {
      toast.error('Could not delete branch', errorMessage(err))
    }
  }

  return (
    <>
      <PageHeader
        title="Branch Management"
        description={
          session.isCompanyWide
            ? 'Every branch keeps its own sales, stock, employees, expenses, purchases, suppliers, payments and reports.'
            : 'Branches assigned to you.'
        }
        actions={
          canCreate && (
            <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>
              Add branch
            </Button>
          )
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Branches', value: formatNumber(totals.total), icon: Building2 },
          { label: 'Active', value: formatNumber(totals.active), icon: Power },
          { label: 'Active employees', value: formatNumber(totals.employees), icon: Users },
          { label: 'Sales this month', value: formatCompactCurrency(totals.monthSales), icon: CalendarDays },
        ].map((stat) => (
          <div key={stat.label} className="surface flex items-center gap-3 p-4">
            <span className="shrink-0 flex size-10 items-center justify-center rounded-xl bg-wine-50 text-wine-700 dark:bg-wine-500/10 dark:text-wine-300">
              <stat.icon className="size-5" />
            </span>
            <div>
              <p className="text-xs text-zinc-500">{stat.label}</p>
              {loading && !data ? <Skeleton className="mt-1 h-5 w-14" /> : <p className="text-lg font-bold text-zinc-900 dark:text-white">{stat.value}</p>}
            </div>
          </div>
        ))}
      </div>

      <div className="mb-5 flex flex-col gap-3 sm:flex-row">
        <Input icon={<Search />} placeholder="Search by name, code or city" value={search} onChange={(e) => setSearch(e.target.value)} wrapperClassName="flex-1" />
        <Select value={status} onChange={(e) => setStatus(e.target.value as BranchStatus | '')} wrapperClassName="sm:w-48" aria-label="Filter by status">
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="closed">Closed</option>
        </Select>
      </div>

      {error ? (
        <Card>
          <ErrorState message={errorMessage(error)} onRetry={reload} />
        </Card>
      ) : loading && !data ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Card key={i} className="space-y-4 p-6">
              <Skeleton className="h-6 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-20 w-full" />
            </Card>
          ))}
        </div>
      ) : !data?.length ? (
        <Card>
          <EmptyState
            icon={<Building2 />}
            title={debounced || status ? 'No branches match your filters' : 'No branches yet'}
            description={
              debounced || status
                ? 'Try a different search term or status.'
                : canCreate
                  ? 'Create your first branch to start recording sales, stock and staff.'
                  : 'You have not been assigned to any branch yet.'
            }
            action={canCreate && !debounced && !status && <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>Add branch</Button>}
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {data.map((branch, index) => (
            <article
              key={branch.id}
              id={`branch-${branch.id}`}
              style={{ animationDelay: `${index * 40}ms` }}
              className={cn(
                'surface group flex animate-slide-up flex-col overflow-hidden transition duration-200 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-zinc-900/5',
                highlight === branch.id && 'ring-2 ring-wine-500',
                branch.status !== 'active' && 'opacity-80',
              )}
            >
              <div className="relative h-2 bg-gradient-to-r from-wine-600 via-wine-500 to-gold-400" />
              <div className="flex items-start justify-between gap-3 p-5 pb-0">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-wine-50 to-gold-100 font-display text-sm font-bold text-wine-800 ring-1 ring-wine-100 dark:from-wine-500/15 dark:to-gold-500/10 dark:text-wine-200 dark:ring-white/10">
                    {initials(branch.name)}
                  </span>
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-semibold text-zinc-900 dark:text-white">{branch.name}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <Badge tone={statusTone(branch.status)} dot>
                        {branch.status}
                      </Badge>
                      <span className="text-xs text-zinc-500">{branch.code}</span>
                    </div>
                  </div>
                </div>
                {(canUpdate || canDelete) && (
                  <Dropdown
                    className="w-52"
                    trigger={({ toggle }) => (
                      <button onClick={toggle} className="rounded-lg p-2 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/5" aria-label="Branch actions">
                        <MoreVertical className="size-4" />
                      </button>
                    )}
                  >
                    {(close) => (
                      <div className="py-1.5">
                        {canUpdate && (
                          <MenuItem icon={<Pencil />} onClick={() => { close(); setEditing(branch); setFormOpen(true) }}>
                            Edit branch
                          </MenuItem>
                        )}
                        {canChangeStatus && branch.status !== 'active' && (
                          <MenuItem icon={<Power />} onClick={() => { close(); void changeStatus(branch, 'active') }}>
                            Activate
                          </MenuItem>
                        )}
                        {canChangeStatus && branch.status === 'active' && (
                          <MenuItem icon={<Power />} onClick={() => { close(); void changeStatus(branch, 'inactive') }}>
                            Deactivate
                          </MenuItem>
                        )}
                        {canChangeStatus && branch.status !== 'closed' && (
                          <MenuItem icon={<Power />} onClick={() => { close(); void changeStatus(branch, 'closed') }}>
                            Mark as closed
                          </MenuItem>
                        )}
                        {canDelete && (
                          <>
                            <div className="my-1 h-px bg-zinc-100 dark:bg-white/5" />
                            <MenuItem icon={<Trash2 />} danger onClick={() => { close(); void remove(branch) }}>
                              Delete branch
                            </MenuItem>
                          </>
                        )}
                      </div>
                    )}
                  </Dropdown>
                )}
              </div>

              <dl className="grid flex-1 grid-cols-1 gap-2.5 p-5 text-sm">
                <Detail icon={<MapPin />}>{[branch.address_line, branch.city, branch.state, branch.postal_code].filter(Boolean).join(', ')}</Detail>
                <Detail icon={<Phone />}>{branch.phone}</Detail>
                <Detail icon={<UserRound />}>{branch.manager_name ?? <span className="text-zinc-400 italic">No manager assigned</span>}</Detail>
                <Detail icon={<Clock />}>{todaysHours(branch)}</Detail>
                <Detail icon={<CalendarDays />}>{branch.opening_date ? `Opened ${formatDate(branch.opening_date)}` : 'Opening date not set'}</Detail>
              </dl>

              <div className="grid grid-cols-3 divide-x divide-zinc-100 border-t border-zinc-100 bg-zinc-50/50 dark:divide-white/5 dark:border-white/5 dark:bg-white/[0.02]">
                <Metric label="Today" value={formatCurrency(branch.today_sales)} />
                <Metric label="This month" value={formatCompactCurrency(branch.month_sales)} />
                <Metric label="Staff" value={`${branch.employee_count} / ${branch.user_count}`} title="Employees / system users" />
              </div>
            </article>
          ))}
        </div>
      )}

      <BranchFormModal
        open={formOpen}
        branch={editing}
        canManageStructure={session.isCompanyWide}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          setFormOpen(false)
          toast.success(editing ? 'Branch updated' : 'Branch created', saved.name)
          await afterChange()
        }}
      />
    </>
  )
}

function Detail({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 text-zinc-600 dark:text-zinc-300">
      <span className="mt-0.5 text-zinc-400 [&_svg]:size-4">{icon}</span>
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  )
}

function Metric({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="px-4 py-3 text-center" title={title}>
      <p className="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">{label}</p>
      <p className="mt-0.5 truncate text-sm font-bold text-zinc-900 dark:text-white">{value}</p>
    </div>
  )
}
