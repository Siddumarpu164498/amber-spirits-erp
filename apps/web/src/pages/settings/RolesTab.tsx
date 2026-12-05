import { Crown, Lock, Save, ShieldCheck, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Badge, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/format'
import { roleService } from '@/services/user.service'
import { PermissionMatrix } from './PermissionMatrix'

export function RolesTab() {
  const session = useSession()
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const roles = useAsync(() => roleService.list(), [])
  const catalogue = useAsync(() => roleService.permissions(), [])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)

  const selected = roles.data?.find((role) => role.id === selectedId) ?? roles.data?.[0] ?? null

  useEffect(() => {
    if (selected) setDraft(new Set(selected.permissions))
  }, [selected])

  const isSuper = session.user.role.code === 'super_admin'
  const editable =
    !!selected && selected.code !== 'super_admin' && can('roles.update') && (isSuper || selected.level < session.user.role.level)
  const dirty = !!selected && (draft.size !== selected.permissions.length || selected.permissions.some((code) => !draft.has(code)))

  const save = async () => {
    if (!selected) return
    const ok = await confirm({
      title: `Update ${selected.name} permissions?`,
      message: `This immediately changes module access for ${selected.user_count} user(s) with this role.`,
      confirmLabel: 'Save permissions',
    })
    if (!ok) return
    setSaving(true)
    try {
      await roleService.setPermissions(selected.id, [...draft])
      toast.success('Role updated', `${selected.name} now has ${draft.size} permissions.`)
      await roles.reload()
    } catch (err) {
      toast.error('Could not update role', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  if (roles.error || catalogue.error) {
    return (
      <Card>
        <ErrorState message={errorMessage(roles.error ?? catalogue.error)} onRetry={() => { void roles.reload(); void catalogue.reload() }} />
      </Card>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[320px_1fr]">
      <Card className="p-3">
        {roles.loading && !roles.data
          ? Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} className="mb-2 h-16 w-full" />)
          : roles.data?.map((role) => (
              <button
                key={role.id}
                onClick={() => setSelectedId(role.id)}
                className={cn(
                  'flex w-full items-start gap-3 rounded-xl p-3 text-left transition',
                  selected?.id === role.id ? 'bg-wine-50 ring-1 ring-wine-200 dark:bg-wine-500/10 dark:ring-wine-500/20' : 'hover:bg-zinc-50 dark:hover:bg-white/[0.03]',
                )}
              >
                <span className={cn('mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg', role.scope === 'company' ? 'bg-gold-100 text-gold-600 dark:bg-gold-500/10' : 'bg-wine-100 text-wine-700 dark:bg-wine-500/15 dark:text-wine-300')}>
                  {role.code === 'super_admin' ? <Crown className="size-4" /> : <ShieldCheck className="size-4" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-zinc-900 dark:text-white">{role.name}</span>
                  <span className="mt-0.5 flex items-center gap-2 text-xs text-zinc-500">
                    <Users className="size-3" /> {role.user_count} · {role.code === 'super_admin' ? 'All' : role.permissions.length} permissions
                  </span>
                </span>
              </button>
            ))}
      </Card>

      <Card>
        {selected && (
          <CardHeader
            title={selected.name}
            description={selected.description ?? undefined}
            action={
              <div className="flex items-center gap-2">
                <Badge tone={selected.scope === 'company' ? 'gold' : 'wine'}>{selected.scope === 'company' ? 'All branches' : 'Assigned branches only'}</Badge>
                {editable && (
                  <Button size="sm" icon={<Save className="size-3.5" />} onClick={save} loading={saving} disabled={!dirty}>
                    Save
                  </Button>
                )}
              </div>
            }
          />
        )}
        <div className="p-5 sm:p-6">
          {selected?.code === 'super_admin' ? (
            <div className="flex items-start gap-3 rounded-2xl border border-gold-200 bg-gold-100/50 p-4 text-sm text-gold-600 dark:border-gold-500/20 dark:bg-gold-500/5 dark:text-gold-300">
              <Lock className="mt-0.5 size-4 shrink-0" />
              The Super Admin (company owner) always has unrestricted access to every module and branch. This role cannot be restricted.
            </div>
          ) : catalogue.loading || !catalogue.data || !selected ? (
            <div className="space-y-2">{Array.from({ length: 10 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
          ) : (
            <>
              {!editable && (
                <p className="mb-4 flex items-center gap-2 text-sm text-zinc-500">
                  <Lock className="size-4" /> View only — you can only edit roles ranked below your own.
                </p>
              )}
              <PermissionMatrix
                permissions={catalogue.data}
                isChecked={(code) => draft.has(code)}
                isDisabled={(code) => !editable || (!can(code) && !draft.has(code))}
                onToggle={(code, checked) =>
                  setDraft((current) => {
                    const next = new Set(current)
                    if (checked) next.add(code)
                    else next.delete(code)
                    return next
                  })
                }
              />
            </>
          )}
        </div>
      </Card>
    </div>
  )
}
