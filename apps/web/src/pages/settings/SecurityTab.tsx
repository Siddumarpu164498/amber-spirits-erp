import { CheckCircle2, LogOut, Monitor, Smartphone, XCircle } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { PasswordInput } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Pagination } from '@/components/ui/Misc'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError, errorMessage } from '@/lib/api'
import { describeDevice, formatDateTime, isMobileAgent, timeAgo } from '@/lib/format'
import { authService } from '@/services/auth.service'
import { isStrongEnough, PasswordStrength } from '../auth/AuthShell'

export function SecurityTab() {
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      <ChangePasswordCard />
      <SessionsCard />
      <div className="xl:col-span-2">
        <MyLoginHistory />
      </div>
    </div>
  )
}

function ChangePasswordCard() {
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const found: Record<string, string> = {}
    if (!current) found.currentPassword = 'Enter your current password'
    if (!isStrongEnough(next)) found.newPassword = 'Use at least 8 characters with letters and numbers'
    if (next !== confirm) found.confirm = 'Passwords do not match'
    setErrors(found)
    if (Object.keys(found).length) return

    setSaving(true)
    try {
      await authService.changePassword({ currentPassword: current, newPassword: next })
      toast.success('Password changed', 'Other sessions have been signed out.')
      setCurrent('')
      setNext('')
      setConfirm('')
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) setErrors(error.fields)
      else toast.error('Could not change password', errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader title="Change password" description="Changing your password signs out all your other sessions." />
      <form onSubmit={submit} className="space-y-4 p-6" noValidate>
        <PasswordInput label="Current password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={errors.currentPassword} />
        <div>
          <PasswordInput label="New password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} error={errors.newPassword} />
          {next && <PasswordStrength password={next} />}
        </div>
        <PasswordInput label="Confirm new password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} />
        <div className="flex justify-end">
          <Button type="submit" loading={saving}>
            Update password
          </Button>
        </div>
      </form>
    </Card>
  )
}

function SessionsCard() {
  const toast = useToast()
  const confirm = useConfirm()
  const { data, loading, error, reload } = useAsync(() => authService.sessions(), [])

  const revoke = async (id: string) => {
    try {
      await authService.revokeSession(id)
      toast.success('Session signed out')
      await reload()
    } catch (err) {
      toast.error('Could not sign out session', errorMessage(err))
    }
  }

  const revokeOthers = async () => {
    const ok = await confirm({ title: 'Sign out other sessions?', message: 'Every device except this one will be signed out.', confirmLabel: 'Sign out others', danger: true })
    if (!ok) return
    try {
      const result = await authService.revokeOtherSessions()
      toast.success(`${result.revoked} session(s) signed out`)
      await reload()
    } catch (err) {
      toast.error('Could not sign out sessions', errorMessage(err))
    }
  }

  const others = data?.filter((session) => !session.is_current).length ?? 0

  return (
    <Card>
      <CardHeader
        title="Active sessions"
        description="Devices currently signed in to your account."
        action={others > 0 && <Button variant="outline" size="sm" icon={<LogOut className="size-3.5" />} onClick={revokeOthers}>Sign out others</Button>}
      />
      <div className="p-6">
        {loading && !data ? (
          <div className="space-y-3">
            {[0, 1].map((i) => <Skeleton key={i} className="h-16 w-full rounded-xl" />)}
          </div>
        ) : error ? (
          <ErrorState message={errorMessage(error)} onRetry={reload} />
        ) : (
          <ul className="space-y-3">
            {data?.map((session) => {
              const Icon = isMobileAgent(session.user_agent) ? Smartphone : Monitor
              return (
                <li key={session.id} className="flex items-center gap-3 rounded-xl border border-zinc-100 p-3.5 dark:border-white/5">
                  <span className="shrink-0 flex size-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                    <Icon className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-sm font-medium text-zinc-800 dark:text-zinc-100">
                      {describeDevice(session.user_agent)}
                      {session.is_current && <Badge tone="success">This device</Badge>}
                    </p>
                    <p className="truncate text-xs text-zinc-500">
                      {session.ip_address ?? 'Unknown IP'} · active {timeAgo(session.last_seen_at)} · expires {formatDateTime(session.expires_at)}
                    </p>
                  </div>
                  {!session.is_current && (
                    <Button variant="ghost" size="sm" onClick={() => revoke(session.id)}>
                      Sign out
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Card>
  )
}

const REASONS: Record<string, string> = {
  invalid_password: 'Wrong password',
  locked: 'Account locked',
  inactive: 'Account inactive',
  wrong_portal: 'Wrong portal',
  no_active_branch: 'No active branch',
  unknown_account: 'Unknown account',
}

function MyLoginHistory() {
  const [page, setPage] = useState(1)
  const { data, loading, error, reload } = useAsync(() => authService.loginHistory(page), [page])

  return (
    <Card>
      <CardHeader title="My sign-in history" description="Recent sign-in attempts on your account." />
      <div className="mt-4 overflow-x-auto">
        {loading && !data ? (
          <div className="space-y-2 px-6 pb-6">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
        ) : error ? (
          <ErrorState message={errorMessage(error)} onRetry={reload} />
        ) : !data?.data.length ? (
          <EmptyState icon={<Monitor />} title="No sign-ins recorded yet" />
        ) : (
          <table className="w-full min-w-[600px] text-sm">
            <tbody className="divide-y divide-zinc-100 dark:divide-white/5">
              {data.data.map((entry) => (
                <tr key={entry.id}>
                  <td className="px-6 py-3">
                    {entry.success ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600"><CheckCircle2 className="size-4" /> Success</span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-medium text-red-600"><XCircle className="size-4" /> {REASONS[entry.failure_reason ?? ''] ?? 'Failed'}</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-zinc-600 dark:text-zinc-300">{describeDevice(entry.user_agent)}</td>
                  <td className="px-3 py-3 text-zinc-500">{entry.ip_address ?? '—'}</td>
                  <td className="px-6 py-3 text-right text-zinc-500">{formatDateTime(entry.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && <Pagination {...data.pagination} onChange={setPage} />}
    </Card>
  )
}

export { REASONS as LOGIN_FAILURE_REASONS }
