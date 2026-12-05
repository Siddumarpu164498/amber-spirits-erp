import { KeyRound, Lock, LogOut, MoreVertical, Pencil, Plus, Power, Search, ShieldCheck, Unlock, Users } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Avatar, Dropdown, MenuItem, Pagination } from '@/components/ui/Misc'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useDebounce } from '@/hooks/useDebounce'
import { errorMessage } from '@/lib/api'
import { timeAgo } from '@/lib/format'
import { roleService, userService } from '@/services/user.service'
import type { ManagedUser } from '@/types'
import { ResetPasswordModal, UserFormModal, UserPermissionsModal } from './UserModals'

export function UsersTab() {
  const session = useSession()
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [params] = useSearchParams()
  const [search, setSearch] = useState(params.get('search') ?? '')
  const [role, setRole] = useState('')
  const [status, setStatus] = useState<'' | 'active' | 'inactive'>('')
  const [branchId, setBranchId] = useState('')
  const [page, setPage] = useState(1)
  const debounced = useDebounce(search.trim())

  const roles = useAsync(() => roleService.assignable(), [])
  const { data, loading, error, reload } = useAsync(
    () =>
      userService.list({
        page,
        pageSize: 15,
        search: debounced || undefined,
        role: role || undefined,
        status: status || undefined,
        branch_id: branchId || undefined,
      }),
    [page, debounced, role, status, branchId],
  )

  const [formUser, setFormUser] = useState<ManagedUser | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [resetUser, setResetUser] = useState<ManagedUser | null>(null)
  const [permUser, setPermUser] = useState<ManagedUser | null>(null)

  const canCreate = can('users.create')
  const canUpdate = can('users.update')
  const canEditAccess = can('users.update') && can('roles.update')
  const isSuper = session.user.role.code === 'super_admin'
  const manageable = (user: ManagedUser) => user.id !== session.user.id && (isSuper || user.role.level < session.user.role.level)

  const run = async (action: () => Promise<unknown>, success: string) => {
    try {
      await action()
      toast.success(success)
      await reload()
    } catch (err) {
      toast.error('Action failed', errorMessage(err))
    }
  }

  const toggleStatus = async (user: ManagedUser) => {
    const ok = await confirm({
      title: user.is_active ? `Deactivate ${user.full_name}?` : `Activate ${user.full_name}?`,
      message: user.is_active ? 'The user is signed out everywhere and cannot sign in until reactivated.' : 'The user will be able to sign in again.',
      confirmLabel: user.is_active ? 'Deactivate' : 'Activate',
      danger: user.is_active,
    })
    if (ok) await run(() => userService.setStatus(user.id, !user.is_active), user.is_active ? 'User deactivated' : 'User activated')
  }

  const revokeSessions = async (user: ManagedUser) => {
    const ok = await confirm({ title: 'Sign out all sessions?', message: `${user.full_name} will be signed out on every device.`, confirmLabel: 'Sign out', danger: true })
    if (ok) await run(() => userService.revokeSessions(user.id), 'Sessions signed out')
  }

  const isLocked = (user: ManagedUser) => !!user.locked_until && new Date(user.locked_until).getTime() > Date.now()
  const resetFilters = (fn: () => void) => {
    fn()
    setPage(1)
  }

  return (
    <Card>
      <div className="flex flex-col gap-3 border-b border-zinc-100 p-5 lg:flex-row lg:items-center dark:border-white/5">
        <Input icon={<Search />} placeholder="Search name, email or username" value={search} onChange={(e) => resetFilters(() => setSearch(e.target.value))} wrapperClassName="flex-1" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:flex">
          <Select value={role} onChange={(e) => resetFilters(() => setRole(e.target.value))} aria-label="Role" wrapperClassName="lg:w-44">
            <option value="">All roles</option>
            {roles.data?.map((r) => <option key={r.id} value={r.code}>{r.name}</option>)}
          </Select>
          <Select value={branchId} onChange={(e) => resetFilters(() => setBranchId(e.target.value))} aria-label="Branch" wrapperClassName="lg:w-44">
            <option value="">{session.isCompanyWide ? 'All branches' : 'All my branches'}</option>
            {session.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <Select value={status} onChange={(e) => resetFilters(() => setStatus(e.target.value as typeof status))} aria-label="Status" wrapperClassName="lg:w-36">
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </Select>
        </div>
        {canCreate && (
          <Button icon={<Plus className="size-4" />} onClick={() => { setFormUser(null); setFormOpen(true) }}>
            Add user
          </Button>
        )}
      </div>

      {error ? (
        <ErrorState message={errorMessage(error)} onRetry={reload} />
      ) : loading && !data ? (
        <div className="space-y-3 p-5">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-14 w-full" />)}</div>
      ) : !data?.data.length ? (
        <EmptyState
          icon={<Users />}
          title="No users found"
          description={debounced || role || status || branchId ? 'Try adjusting your filters.' : 'Create accounts for your managers, accountants, cashiers and drivers.'}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="bg-zinc-50/60 text-left text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:bg-white/[0.02]">
                <th className="px-5 py-3">User</th>
                <th className="px-3 py-3">Role</th>
                <th className="px-3 py-3">Branches</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3">Last sign-in</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-white/5">
              {data.data.map((user) => (
                <tr key={user.id} className="transition hover:bg-zinc-50/60 dark:hover:bg-white/[0.02]">
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={user.full_name} src={user.avatar_url} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-zinc-900 dark:text-white">
                          {user.full_name} {user.id === session.user.id && <span className="text-xs text-zinc-400">(you)</span>}
                        </p>
                        <p className="truncate text-xs text-zinc-500">{user.email} · @{user.username}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <Badge tone={user.role.scope === 'company' ? 'gold' : 'wine'}>{user.role.name}</Badge>
                  </td>
                  <td className="max-w-[220px] px-3 py-3 text-zinc-600 dark:text-zinc-300">
                    {user.role.scope === 'company' ? (
                      <span className="text-zinc-500 italic">All branches</span>
                    ) : user.branches.length ? (
                      <span className="line-clamp-2">{user.branches.map((b) => b.name).join(', ')}</span>
                    ) : (
                      <span className="text-amber-600">None assigned</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      <Badge tone={user.is_active ? 'success' : 'neutral'} dot>{user.is_active ? 'Active' : 'Inactive'}</Badge>
                      {isLocked(user) && <Badge tone="danger"><Lock className="size-3" /> Locked</Badge>}
                      {user.must_change_password && <Badge tone="warning">Temp password</Badge>}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-zinc-500">
                    {timeAgo(user.last_login_at)}
                    {user.active_sessions > 0 && <span className="block text-xs text-emerald-600">{user.active_sessions} active session(s)</span>}
                  </td>
                  <td className="px-5 py-3 text-right">
                    {canUpdate && manageable(user) && (
                      <Dropdown
                        className="w-56"
                        trigger={({ toggle }) => (
                          <button onClick={toggle} className="rounded-lg p-2 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/5" aria-label="User actions">
                            <MoreVertical className="size-4" />
                          </button>
                        )}
                      >
                        {(close) => (
                          <div className="py-1.5 text-left">
                            <MenuItem icon={<Pencil />} onClick={() => { close(); setFormUser(user); setFormOpen(true) }}>Edit details</MenuItem>
                            {canEditAccess && <MenuItem icon={<ShieldCheck />} onClick={() => { close(); setPermUser(user) }}>Module access</MenuItem>}
                            <MenuItem icon={<KeyRound />} onClick={() => { close(); setResetUser(user) }}>Reset password</MenuItem>
                            {isLocked(user) && <MenuItem icon={<Unlock />} onClick={() => { close(); void run(() => userService.unlock(user.id), 'Account unlocked') }}>Unlock account</MenuItem>}
                            {user.active_sessions > 0 && <MenuItem icon={<LogOut />} onClick={() => { close(); void revokeSessions(user) }}>Sign out everywhere</MenuItem>}
                            <div className="my-1 h-px bg-zinc-100 dark:bg-white/5" />
                            <MenuItem icon={<Power />} danger={user.is_active} onClick={() => { close(); void toggleStatus(user) }}>
                              {user.is_active ? 'Deactivate' : 'Activate'}
                            </MenuItem>
                          </div>
                        )}
                      </Dropdown>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pagination {...data.pagination} onChange={setPage} />}

      <UserFormModal
        open={formOpen}
        user={formUser}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          setFormOpen(false)
          toast.success(formUser ? 'User updated' : 'User created', saved.full_name)
          await reload()
        }}
      />
      <ResetPasswordModal user={resetUser} onClose={() => { setResetUser(null); void reload() }} />
      <UserPermissionsModal user={permUser} onClose={() => setPermUser(null)} />
    </Card>
  )
}
