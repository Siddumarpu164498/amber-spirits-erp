import { Ban, CalendarCheck, CalendarClock, CalendarX, Check, MapPin, MoreVertical, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { FilterBar, SearchInput } from '@/components/data/Filters'
import { humanize, MiniStat } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useDebounce } from '@/hooks/useDebounce'
import { ApiError, errorMessage } from '@/lib/api'
import { formatDate, formatDateTime } from '@/lib/format'
import { salesTargetsService } from '@/services/sales-targets.service'
import type { BeatVisit, SalesTargetsMeta, VisitStatus } from '@/types/sales-targets'
import { VISIT_STATUSES } from '@/types/sales-targets'
import { currentPeriod, DepotSelect, FormError, localIso, monthBounds, VISIT_TONES } from './salesTargetsShared'

const PAGE_SIZE = 50

export function BeatPlanTab({ meta, canPlan, canManage }: { meta: SalesTargetsMeta | null; canPlan: boolean; canManage: boolean }) {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const me = session.user.id
  const canDeleteOthers = canManage || can('sales_targets.delete')
  const [range, setRange] = useState(() => monthBounds(currentPeriod()))
  const [status, setStatus] = useState<VisitStatus | ''>('')
  const [depotId, setDepotId] = useState('')
  const [userId, setUserId] = useState('')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounce(search.trim())
  const [page, setPage] = useState(1)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<BeatVisit | null>(null)
  const [completing, setCompleting] = useState<BeatVisit | null>(null)

  useEffect(() => setPage(1), [range.from, range.to, status, depotId, userId, debouncedSearch])

  const query = useAsync(
    () =>
      salesTargetsService.visits({
        from: range.from || undefined,
        to: range.to || undefined,
        status: status || undefined,
        depot_id: depotId || undefined,
        user_id: userId || undefined,
        search: debouncedSearch || undefined,
        page,
        pageSize: PAGE_SIZE,
      }),
    [range.from, range.to, status, depotId, userId, debouncedSearch, page],
  )
  const seesAll = query.data?.scope === 'all'
  const today = localIso()

  const canChange = (row: BeatVisit) => canPlan && (row.user_id === me || canManage)
  const canDelete = (row: BeatVisit) => canPlan && row.status === 'planned' && (row.user_id === me || canDeleteOthers)

  const setVisitStatus = async (row: BeatVisit, next: 'missed' | 'cancelled' | 'planned') => {
    const labels = { missed: 'Mark visit as missed?', cancelled: 'Cancel this visit?', planned: 'Re-plan this visit?' }
    const ok = await confirm({
      title: labels[next],
      message: `${row.depot_name}${row.outlet_name ? ` · ${row.outlet_name}` : ''} — ${formatDate(row.planned_date)}`,
      confirmLabel: next === 'missed' ? 'Mark missed' : next === 'cancelled' ? 'Cancel visit' : 'Re-plan',
      cancelLabel: 'Back',
      danger: next !== 'planned',
    })
    if (!ok) return
    try {
      await salesTargetsService.updateVisit(row.id, { status: next })
      toast.success(next === 'missed' ? 'Marked as missed' : next === 'cancelled' ? 'Visit cancelled' : 'Visit re-planned')
      await query.reload()
    } catch (err) {
      toast.error('Could not update the visit', errorMessage(err))
    }
  }

  const remove = async (row: BeatVisit) => {
    const ok = await confirm({
      title: 'Delete planned visit?',
      message: `${row.depot_name}${row.outlet_name ? ` · ${row.outlet_name}` : ''} — ${formatDate(row.planned_date)}`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await salesTargetsService.removeVisit(row.id)
      toast.success('Visit deleted')
      await query.reload()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  const columns: Column<BeatVisit>[] = [
    {
      key: 'planned_date',
      header: 'Date',
      render: (row) => (
        <div className="whitespace-nowrap">
          <p className="font-medium text-zinc-900 dark:text-white">{formatDate(row.planned_date)}</p>
          {row.planned_date === today && <Badge tone="wine">Today</Badge>}
        </div>
      ),
    },
    {
      key: 'depot',
      header: 'Depot / outlet',
      render: (row) => (
        <div className="min-w-0">
          <p className="font-medium text-zinc-900 dark:text-white">{row.depot_name}</p>
          <p className="text-xs text-zinc-500">{row.outlet_name || 'Depot visit'}</p>
          {seesAll && <p className="text-xs text-zinc-400 md:hidden">{row.user_name}</p>}
          <div className="mt-1 md:hidden"><Badge tone={VISIT_TONES[row.status]} dot>{humanize(row.status)}</Badge></div>
        </div>
      ),
    },
    ...(seesAll ? [{ key: 'user', header: 'Sales person', hideOnMobile: true, render: (row: BeatVisit) => row.user_name }] : []),
    {
      key: 'status',
      header: 'Status',
      hideOnMobile: true,
      render: (row) => (
        <div>
          <Badge tone={VISIT_TONES[row.status]} dot>{humanize(row.status)}</Badge>
          {row.visited_at && <p className="mt-1 text-[11px] text-zinc-400">{formatDateTime(row.visited_at)}</p>}
        </div>
      ),
    },
    {
      key: 'outcome',
      header: 'Outcome',
      hideOnMobile: true,
      render: (row) => (
        <div className="max-w-xs">
          <p className="line-clamp-2 text-xs text-zinc-600 dark:text-zinc-300">{row.outcome || '—'}</p>
          {row.follow_up_date && <p className="mt-0.5 text-[11px] text-wine-600 dark:text-wine-300">Follow up {formatDate(row.follow_up_date)}</p>}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => {
        if (!canChange(row) && !canDelete(row)) return null
        const open = row.status === 'planned' || row.status === 'missed'
        return (
          <div className="flex items-center justify-end gap-1">
            {canChange(row) && open && row.planned_date <= today && (
              <Button size="sm" variant="outline" icon={<Check className="size-3.5" />} onClick={() => setCompleting(row)} className="hidden sm:inline-flex">
                Visited
              </Button>
            )}
            <Dropdown
              className="w-48"
              trigger={({ toggle }) => (
                <button type="button" onClick={toggle} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5" aria-label="Visit actions">
                  <MoreVertical className="size-4" />
                </button>
              )}
            >
              {(close) => (
                <div className="py-1.5">
                  {canChange(row) && open && row.planned_date <= today && (
                    <MenuItem icon={<Check />} onClick={() => { close(); setCompleting(row) }}>Mark visited</MenuItem>
                  )}
                  {canChange(row) && row.status === 'visited' && (
                    <MenuItem icon={<Pencil />} onClick={() => { close(); setCompleting(row) }}>Edit outcome</MenuItem>
                  )}
                  {canChange(row) && row.status === 'planned' && row.planned_date <= today && (
                    <MenuItem icon={<CalendarX />} onClick={() => { close(); void setVisitStatus(row, 'missed') }}>Mark missed</MenuItem>
                  )}
                  {canChange(row) && row.status !== 'visited' && (
                    <MenuItem icon={<Pencil />} onClick={() => { close(); setEditing(row); setFormOpen(true) }}>Edit / reschedule</MenuItem>
                  )}
                  {canChange(row) && (row.status === 'missed' || row.status === 'cancelled') && (
                    <MenuItem icon={<CalendarClock />} onClick={() => { close(); void setVisitStatus(row, 'planned') }}>Re-plan</MenuItem>
                  )}
                  {canChange(row) && row.status === 'planned' && (
                    <MenuItem icon={<Ban />} onClick={() => { close(); void setVisitStatus(row, 'cancelled') }}>Cancel visit</MenuItem>
                  )}
                  {canDelete(row) && (
                    <>
                      <div className="my-1 h-px bg-zinc-100 dark:bg-white/5" />
                      <MenuItem icon={<Trash2 />} danger onClick={() => { close(); void remove(row) }}>Delete</MenuItem>
                    </>
                  )}
                </div>
              )}
            </Dropdown>
          </div>
        )
      },
    },
  ]

  const summary = query.data?.summary
  const loading = query.loading && !query.data

  return (
    <>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {seesAll ? 'Visits planned by the sales team.' : 'Your planned depot and outlet visits.'}
        </p>
        {canPlan && (
          <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>Plan visit</Button>
        )}
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniStat label="Planned" value={String(summary?.planned ?? 0)} icon={<CalendarClock />} tone="sky" loading={loading} onClick={() => setStatus(status === 'planned' ? '' : 'planned')} active={status === 'planned'} />
        <MiniStat label="Visited" value={String(summary?.visited ?? 0)} icon={<CalendarCheck />} tone="emerald" loading={loading} onClick={() => setStatus(status === 'visited' ? '' : 'visited')} active={status === 'visited'} />
        <MiniStat label="Missed" value={String(summary?.missed ?? 0)} icon={<CalendarX />} tone="red" loading={loading} onClick={() => setStatus(status === 'missed' ? '' : 'missed')} active={status === 'missed'} />
        <MiniStat label="Cancelled" value={String(summary?.cancelled ?? 0)} icon={<Ban />} tone="amber" loading={loading} onClick={() => setStatus(status === 'cancelled' ? '' : 'cancelled')} active={status === 'cancelled'} />
      </div>

      <Card className="overflow-hidden">
        <FilterBar>
          <SearchInput value={search} onChange={setSearch} placeholder="Search outlet, depot, outcome" />
          <Input type="date" aria-label="From date" value={range.from} max={range.to || undefined} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} wrapperClassName="sm:w-40" className="w-full" />
          <Input type="date" aria-label="To date" value={range.to} min={range.from || undefined} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} wrapperClassName="sm:w-40" className="w-full" />
          <Select value={status} onChange={(e) => setStatus(e.target.value as VisitStatus | '')} wrapperClassName="sm:w-36" aria-label="Status">
            <option value="">All statuses</option>
            {VISIT_STATUSES.map((item) => <option key={item} value={item}>{humanize(item)}</option>)}
          </Select>
          <DepotSelect regions={meta?.regions ?? []} value={depotId} onChange={setDepotId} allowAll wrapperClassName="sm:w-44" />
          {seesAll && (meta?.people.length ?? 0) > 1 && (
            <Select value={userId} onChange={(e) => setUserId(e.target.value)} wrapperClassName="sm:w-44" aria-label="Sales person">
              <option value="">Everyone</option>
              {meta?.people.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}
            </Select>
          )}
        </FilterBar>
        <DataTable
          columns={columns}
          rows={query.data?.data}
          rowKey={(row) => row.id}
          loading={query.loading}
          error={query.error}
          onRetry={query.reload}
          rowClassName={(row) => (row.status === 'planned' && row.planned_date < today ? 'bg-amber-50/60 dark:bg-amber-500/5' : undefined)}
          pagination={
            query.data
              ? { page: query.data.pagination.page, pageSize: query.data.pagination.pageSize, total: query.data.pagination.total, onChange: setPage }
              : undefined
          }
          empty={{
            icon: <MapPin />,
            title: 'No visits in this period',
            description: canPlan ? 'Plan depot and retail outlet visits for the days ahead.' : 'Visits planned by the sales team appear here.',
            action: canPlan && <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>Plan visit</Button>,
          }}
        />
      </Card>

      <VisitFormModal
        open={formOpen}
        visit={editing}
        meta={meta}
        canAssign={canManage}
        me={me}
        onClose={() => setFormOpen(false)}
        onSaved={async () => {
          setFormOpen(false)
          toast.success(editing ? 'Visit updated' : 'Visit planned')
          await query.reload()
        }}
      />

      <CompleteVisitModal
        visit={completing}
        onClose={() => setCompleting(null)}
        onSaved={async () => {
          setCompleting(null)
          toast.success('Visit recorded')
          await query.reload()
        }}
      />
    </>
  )
}

function VisitFormModal({
  open,
  visit,
  meta,
  canAssign,
  me,
  onClose,
  onSaved,
}: {
  open: boolean
  visit: BeatVisit | null
  meta: SalesTargetsMeta | null
  canAssign: boolean
  me: string
  onClose: () => void
  onSaved: () => void | Promise<void>
}) {
  const [form, setForm] = useState({ user_id: me, depot_id: '', outlet_name: '', planned_date: localIso(), follow_up_date: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm(
      visit
        ? {
            user_id: visit.user_id,
            depot_id: visit.depot_id,
            outlet_name: visit.outlet_name ?? '',
            planned_date: visit.planned_date,
            follow_up_date: visit.follow_up_date ?? '',
          }
        : { user_id: me, depot_id: '', outlet_name: '', planned_date: localIso(), follow_up_date: '' },
    )
    setErrors({})
    setFormError(null)
  }, [open, visit, me])

  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!form.depot_id) next.depot_id = 'Select a depot'
    if (!form.planned_date) next.planned_date = 'Enter the visit date'
    if (canAssign && !form.user_id) next.user_id = 'Select a sales person'
    setErrors(next)
    if (Object.keys(next).length) return

    const body = {
      ...(canAssign ? { user_id: form.user_id } : {}),
      depot_id: form.depot_id,
      outlet_name: form.outlet_name.trim() || null,
      planned_date: form.planned_date,
      follow_up_date: form.follow_up_date || null,
    }
    setSaving(true)
    setFormError(null)
    try {
      if (visit) await salesTargetsService.updateVisit(visit.id, visit.status === 'planned' ? body : { ...body, status: 'planned' })
      else await salesTargetsService.createVisit(body)
      await onSaved()
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      else setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={visit ? 'Edit visit' : 'Plan visit'}
      description="Depot or retail outlet to visit on a given day."
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="beat-visit-form" loading={saving}>{visit ? 'Save changes' : 'Plan visit'}</Button>
        </>
      }
    >
      <form id="beat-visit-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={submit}>
        <FormError>{formError}</FormError>
        {canAssign && (
          <Select label="Sales person" required value={form.user_id} error={errors.user_id} onChange={(e) => set('user_id', e.target.value)} wrapperClassName="sm:col-span-2">
            <option value="">Select sales person</option>
            {meta?.people.map((person) => (
              <option key={person.id} value={person.id}>{person.id === me ? `${person.full_name} (me)` : person.full_name}</option>
            ))}
          </Select>
        )}
        <DepotSelect label="Depot" required regions={meta?.regions ?? []} value={form.depot_id} error={errors.depot_id} onChange={(value) => set('depot_id', value)} wrapperClassName="sm:col-span-2" />
        <Input label="Retail outlet" placeholder="Optional — shop / outlet name" value={form.outlet_name} error={errors.outlet_name} onChange={(e) => set('outlet_name', e.target.value)} wrapperClassName="sm:col-span-2" maxLength={200} />
        <Input label="Visit date" required type="date" value={form.planned_date} error={errors.planned_date} onChange={(e) => set('planned_date', e.target.value)} />
        <Input label="Follow-up date" type="date" value={form.follow_up_date} min={form.planned_date || undefined} error={errors.follow_up_date} onChange={(e) => set('follow_up_date', e.target.value)} />
      </form>
    </Modal>
  )
}

function CompleteVisitModal({ visit, onClose, onSaved }: { visit: BeatVisit | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [outcome, setOutcome] = useState('')
  const [outlet, setOutlet] = useState('')
  const [followUp, setFollowUp] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!visit) return
    setOutcome(visit.outcome ?? '')
    setOutlet(visit.outlet_name ?? '')
    setFollowUp(visit.follow_up_date ?? '')
    setErrors({})
    setFormError(null)
  }, [visit])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!visit) return
    if (outcome.trim().length < 2) {
      setErrors({ outcome: 'Describe the outcome of the visit' })
      return
    }
    setSaving(true)
    setFormError(null)
    try {
      await salesTargetsService.completeVisit(visit.id, { outcome: outcome.trim(), outlet_name: outlet.trim() || null, follow_up_date: followUp || null })
      await onSaved()
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      else setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={!!visit}
      onClose={onClose}
      title={visit?.status === 'visited' ? 'Edit visit outcome' : 'Mark visited'}
      description={visit ? `${visit.depot_name} — ${formatDate(visit.planned_date)}` : undefined}
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="beat-complete-form" icon={<Check className="size-4" />} loading={saving}>Save visit</Button>
        </>
      }
    >
      <form id="beat-complete-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={submit}>
        <FormError>{formError}</FormError>
        <Textarea
          label="Outcome"
          required
          rows={4}
          placeholder="Stock position, orders discussed, display, competitor activity…"
          value={outcome}
          error={errors.outcome}
          onChange={(e) => setOutcome(e.target.value)}
          wrapperClassName="sm:col-span-2"
          maxLength={2000}
        />
        <Input label="Retail outlet" value={outlet} error={errors.outlet_name} onChange={(e) => setOutlet(e.target.value)} maxLength={200} />
        <Input label="Follow-up date" type="date" value={followUp} min={visit?.planned_date} error={errors.follow_up_date} onChange={(e) => setFollowUp(e.target.value)} />
      </form>
    </Modal>
  )
}
