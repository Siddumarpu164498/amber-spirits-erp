import { RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Checkbox, Input, PasswordInput, Select, Switch } from '@/components/ui/Field'
import { ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth, useSession } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError, errorMessage } from '@/lib/api'
import { roleService, userService } from '@/services/user.service'
import type { ManagedUser, UserInput } from '@/types'
import { isStrongEnough, PasswordStrength } from '../auth/AuthShell'
import { PermissionMatrix } from './PermissionMatrix'

export function generatePassword() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const digits = '23456789'
  const symbols = '!@#$%&*'
  const all = letters + digits + symbols
  const randomInt = (max: number) => crypto.getRandomValues(new Uint32Array(1))[0] % max
  const random = (set: string) => set[randomInt(set.length)]
  const chars = [random(letters), random(letters), random(digits), random(digits), random(symbols)]
  while (chars.length < 12) chars.push(random(all))
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

interface UserFormModalProps {
  open: boolean
  user: ManagedUser | null
  onClose: () => void
  onSaved: (user: ManagedUser) => void
}

export function UserFormModal({ open, user, onClose, onSaved }: UserFormModalProps) {
  const session = useSession()
  const roles = useAsync(() => roleService.assignable(), [], open)
  const isSelf = user?.id === session.user.id
  const [form, setForm] = useState<UserInput>({ full_name: '', email: '', username: '', phone: '', role_id: '', branch_ids: [] })
  const [password, setPassword] = useState('')
  const [mustChange, setMustChange] = useState(true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm({
      full_name: user?.full_name ?? '',
      email: user?.email ?? '',
      username: user?.username ?? '',
      phone: user?.phone ?? '',
      role_id: user?.role.id ?? '',
      branch_ids: user?.branches.map((b) => b.id) ?? [],
    })
    setPassword(user ? '' : generatePassword())
    setMustChange(true)
    setErrors({})
    setFormError(null)
  }, [open, user])

  const roleOptions = useMemo(() => {
    const list = roles.data ?? []
    return user && !list.some((role) => role.id === user.role.id) ? [user.role, ...list] : list
  }, [roles.data, user])
  const selectedRole = roleOptions.find((role) => role.id === form.role_id)
  const needsBranches = selectedRole?.scope === 'branch'

  const set = <K extends keyof UserInput>(key: K, value: UserInput[K]) => setForm((current) => ({ ...current, [key]: value }))
  const toggleBranch = (id: string, checked: boolean) =>
    set('branch_ids', checked ? [...form.branch_ids, id] : form.branch_ids.filter((branchId) => branchId !== id))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const found: Record<string, string> = {}
    if (form.full_name.trim().length < 2) found.full_name = 'Full name is required'
    if (!/^\S+@\S+\.\S+$/.test(form.email)) found.email = 'Enter a valid email'
    if (!/^[a-zA-Z0-9._-]{3,40}$/.test(form.username)) found.username = 'Use 3-40 letters, digits, dots, dashes or underscores'
    if (!form.role_id) found.role_id = 'Select a role'
    if (needsBranches && form.branch_ids.length === 0) found.branch_ids = 'Assign at least one branch'
    if (!user && !isStrongEnough(password)) found.password = 'Use at least 8 characters with letters and numbers'
    setErrors(found)
    if (Object.keys(found).length) return

    setSaving(true)
    setFormError(null)
    const payload: UserInput = {
      ...form,
      full_name: form.full_name.trim(),
      phone: form.phone?.trim() || null,
      branch_ids: needsBranches ? form.branch_ids : [],
    }
    try {
      const saved = user
        ? await userService.update(user.id, payload)
        : await userService.create({ ...payload, password, must_change_password: mustChange })
      onSaved(saved)
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) setErrors(error.fields)
      setFormError(error instanceof ApiError && error.code === 'DUPLICATE' ? 'That email or username is already in use.' : errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="lg"
      title={user ? `Edit ${user.full_name}` : 'Create staff account'}
      description={user ? user.email : 'The user signs in through the portal that matches their role.'}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="user-form" loading={saving}>{user ? 'Save changes' : 'Create account'}</Button>
        </>
      }
    >
      <form id="user-form" onSubmit={submit} noValidate className="space-y-5">
        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Full name" required value={form.full_name} onChange={(e) => set('full_name', e.target.value)} error={errors.full_name} />
          <Input label="Phone" value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} error={errors.phone} />
          <Input label="Email" type="email" required value={form.email} onChange={(e) => set('email', e.target.value)} error={errors.email} />
          <Input label="Username" required value={form.username} onChange={(e) => set('username', e.target.value)} error={errors.username} />
          <Select
            label="Role"
            required
            value={form.role_id}
            onChange={(e) => set('role_id', e.target.value)}
            error={errors.role_id}
            disabled={isSelf || roles.loading}
            hint={isSelf ? 'You cannot change your own role.' : undefined}
            wrapperClassName="sm:col-span-2"
          >
            <option value="">Select a role…</option>
            {roleOptions.map((role) => (
              <option key={role.id} value={role.id}>
                {role.name} {role.scope === 'company' ? '(all branches)' : ''}
              </option>
            ))}
          </Select>
        </div>

        {needsBranches && (
          <div>
            <p className="label">Branch access <span className="text-wine-600">*</span></p>
            {session.branches.length === 0 ? (
              <p className="text-sm text-zinc-500">No branches exist yet. Create a branch first.</p>
            ) : (
              <div className="grid max-h-48 grid-cols-1 gap-2 overflow-y-auto rounded-xl border border-zinc-200 p-3 sm:grid-cols-2 dark:border-zinc-800">
                {session.branches.map((branch) => (
                  <Checkbox
                    key={branch.id}
                    checked={form.branch_ids.includes(branch.id)}
                    onChange={(checked) => toggleBranch(branch.id, checked)}
                    label={<span className="text-zinc-700 dark:text-zinc-200">{branch.name} <span className="text-xs text-zinc-400">{branch.code}</span></span>}
                  />
                ))}
              </div>
            )}
            {errors.branch_ids && <p className="mt-1.5 text-xs font-medium text-red-600">{errors.branch_ids}</p>}
          </div>
        )}

        {!user && (
          <div className="rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
            <div className="flex items-end gap-2">
              <PasswordInput label="Temporary password" required value={password} onChange={(e) => setPassword(e.target.value)} error={errors.password} wrapperClassName="flex-1" />
              <Button variant="outline" size="icon" onClick={() => setPassword(generatePassword())} aria-label="Generate password" title="Generate password">
                <RefreshCw className="size-4" />
              </Button>
            </div>
            <PasswordStrength password={password} />
            <div className="mt-4">
              <Switch checked={mustChange} onChange={setMustChange} label="Require password change at first sign-in" description="Recommended. Share the temporary password securely with the user." />
            </div>
          </div>
        )}
      </form>
    </Modal>
  )
}

export function ResetPasswordModal({ user, onClose }: { user: ManagedUser | null; onClose: () => void }) {
  const toast = useToast()
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (user) {
      setPassword(generatePassword())
      setError(null)
    }
  }, [user])

  const submit = async () => {
    if (!user) return
    if (!isStrongEnough(password)) return setError('Use at least 8 characters with letters and numbers')
    setSaving(true)
    try {
      await userService.resetPassword(user.id, password)
      toast.success('Password reset', `${user.full_name} must change it at next sign-in.`)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={!!user}
      onClose={onClose}
      locked={saving}
      size="sm"
      title="Reset password"
      description={user ? `Set a temporary password for ${user.full_name}. All of their sessions will be signed out.` : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={submit} loading={saving}>Reset password</Button>
        </>
      }
    >
      <div className="flex items-end gap-2">
        <PasswordInput label="Temporary password" value={password} onChange={(e) => setPassword(e.target.value)} error={error ?? undefined} wrapperClassName="flex-1" />
        <Button variant="outline" size="icon" onClick={() => setPassword(generatePassword())} aria-label="Generate password">
          <RefreshCw className="size-4" />
        </Button>
      </div>
      <PasswordStrength password={password} />
    </Modal>
  )
}

export function UserPermissionsModal({ user, onClose }: { user: ManagedUser | null; onClose: () => void }) {
  const toast = useToast()
  const { can } = useAuth()
  const catalogue = useAsync(() => roleService.permissions(), [], !!user)
  const current = useAsync(() => (user ? userService.permissions(user.id) : Promise.resolve(null)), [user?.id], !!user)
  const [effective, setEffective] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (current.data) setEffective(new Set(current.data.effective))
  }, [current.data])

  const rolePermissions = useMemo(() => new Set(current.data?.role_permissions ?? []), [current.data])

  const save = async () => {
    if (!user || !catalogue.data) return
    const overrides = catalogue.data
      .filter((permission) => effective.has(permission.code) !== rolePermissions.has(permission.code))
      .map((permission) => ({ code: permission.code, granted: effective.has(permission.code) }))
    setSaving(true)
    try {
      await userService.setPermissions(user.id, overrides)
      toast.success('Permissions updated', `${overrides.length} custom override(s) for ${user.full_name}.`)
      onClose()
    } catch (err) {
      toast.error('Could not update permissions', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const loading = catalogue.loading || current.loading
  const loadError = catalogue.error ?? current.error

  return (
    <Modal
      open={!!user}
      onClose={onClose}
      locked={saving}
      size="xl"
      title={user ? `Module access · ${user.full_name}` : ''}
      description={user ? `Starts from the ${user.role.name} role. Highlighted cells are custom overrides for this user only.` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={() => setEffective(new Set(rolePermissions))} disabled={saving || loading}>Reset to role defaults</Button>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} loading={saving} disabled={loading}>Save access</Button>
        </>
      }
    >
      {loadError ? (
        <ErrorState message={errorMessage(loadError)} onRetry={() => { void catalogue.reload(); void current.reload() }} />
      ) : loading || !catalogue.data ? (
        <div className="space-y-2">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
      ) : (
        <PermissionMatrix
          permissions={catalogue.data}
          isChecked={(code) => effective.has(code)}
          isModified={(code) => effective.has(code) !== rolePermissions.has(code)}
          isDisabled={(code) => !can(code) && !effective.has(code)}
          onToggle={(code, checked) =>
            setEffective((set) => {
              const next = new Set(set)
              if (checked) next.add(code)
              else next.delete(code)
              return next
            })
          }
        />
      )}
    </Modal>
  )
}
