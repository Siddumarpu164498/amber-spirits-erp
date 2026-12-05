import { Copy } from 'lucide-react'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Switch } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useAsync } from '@/hooks/useAsync'
import { ApiError, errorMessage } from '@/lib/api'
import { branchService } from '@/services/branch.service'
import type { Branch, BranchInput, OperatingHours, Weekday } from '@/types'

const DAYS: { key: Weekday; label: string }[] = [
  { key: 'mon', label: 'Monday' },
  { key: 'tue', label: 'Tuesday' },
  { key: 'wed', label: 'Wednesday' },
  { key: 'thu', label: 'Thursday' },
  { key: 'fri', label: 'Friday' },
  { key: 'sat', label: 'Saturday' },
  { key: 'sun', label: 'Sunday' },
]

const defaultHours = (): OperatingHours =>
  Object.fromEntries(DAYS.map(({ key }) => [key, { closed: false, open: '10:00', close: '22:00' }])) as OperatingHours

function toInput(branch: Branch | null): BranchInput {
  const hours = defaultHours()
  if (branch) {
    for (const { key } of DAYS) {
      const day = branch.operating_hours?.[key]
      if (day) hours[key] = day
    }
  }
  return {
    name: branch?.name ?? '',
    code: branch?.code ?? '',
    address_line: branch?.address_line ?? '',
    city: branch?.city ?? '',
    state: branch?.state ?? '',
    postal_code: branch?.postal_code ?? '',
    phone: branch?.phone ?? '',
    email: branch?.email ?? '',
    license_number: branch?.license_number ?? '',
    manager_user_id: branch?.manager_user_id ?? '',
    opening_date: branch?.opening_date ?? '',
    status: branch?.status ?? 'active',
    operating_hours: hours,
  }
}

function validate(form: BranchInput) {
  const errors: Record<string, string> = {}
  if (form.name.trim().length < 2) errors.name = 'Branch name is required'
  if (!/^[A-Za-z0-9-]{2,20}$/.test(form.code.trim())) errors.code = 'Use 2-20 letters, digits or hyphens'
  if (form.address_line.trim().length < 3) errors.address_line = 'Address is required'
  if (!/^[0-9+\-\s()]{6,20}$/.test(form.phone.trim())) errors.phone = 'Enter a valid contact number'
  if (form.email && !/^\S+@\S+\.\S+$/.test(form.email)) errors.email = 'Enter a valid email'
  return errors
}

interface BranchFormModalProps {
  open: boolean
  branch: Branch | null
  /** Company-wide admins can change code, manager and status; branch managers cannot. */
  canManageStructure: boolean
  onClose: () => void
  onSaved: (branch: Branch) => void
}

export function BranchFormModal({ open, branch, canManageStructure, onClose, onSaved }: BranchFormModalProps) {
  const [form, setForm] = useState<BranchInput>(() => toInput(branch))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const managers = useAsync(() => branchService.managerOptions(), [], open && canManageStructure)

  useEffect(() => {
    if (open) {
      setForm(toInput(branch))
      setErrors({})
      setFormError(null)
    }
  }, [open, branch])

  const set = <K extends keyof BranchInput>(key: K, value: BranchInput[K]) => setForm((current) => ({ ...current, [key]: value }))
  const setDay = (day: Weekday, patch: Partial<OperatingHours[Weekday]>) =>
    setForm((current) => ({
      ...current,
      operating_hours: { ...current.operating_hours, [day]: { ...current.operating_hours[day], ...patch } },
    }))
  const copyMondayToAll = () =>
    setForm((current) => ({
      ...current,
      operating_hours: Object.fromEntries(DAYS.map(({ key }) => [key, { ...current.operating_hours.mon }])) as OperatingHours,
    }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const found = validate(form)
    setErrors(found)
    if (Object.keys(found).length) return

    setSaving(true)
    setFormError(null)
    const payload: BranchInput = { ...form, code: form.code.trim().toUpperCase() }
    try {
      const saved = branch ? await branchService.update(branch.id, payload) : await branchService.create(payload)
      onSaved(saved)
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) setErrors(error.fields)
      setFormError(error instanceof ApiError && error.code === 'DUPLICATE' ? 'A branch with this code already exists.' : errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="xl"
      title={branch ? `Edit ${branch.name}` : 'Add new branch'}
      description={branch ? `Branch code ${branch.code}` : 'Each branch keeps its own sales, stock, staff, expenses and reports.'}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="branch-form" loading={saving}>
            {branch ? 'Save changes' : 'Create branch'}
          </Button>
        </>
      }
    >
      <form id="branch-form" onSubmit={submit} noValidate className="space-y-8">
        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </div>
        )}

        <Section title="Branch details">
          <Input label="Branch name" required value={form.name} onChange={(e) => set('name', e.target.value)} error={errors.name} placeholder="e.g. Downtown Cellar" />
          <Input
            label="Branch code"
            required
            value={form.code}
            onChange={(e) => set('code', e.target.value.toUpperCase())}
            error={errors.code}
            placeholder="e.g. DT-01"
            disabled={!!branch && !canManageStructure}
            hint="Unique short code used on invoices and reports"
          />
          <Select label="Status" value={form.status} onChange={(e) => set('status', e.target.value as BranchInput['status'])} disabled={!canManageStructure} error={errors.status}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="closed">Closed</option>
          </Select>
          <Input label="Opening date" type="date" value={form.opening_date ?? ''} onChange={(e) => set('opening_date', e.target.value)} error={errors.opening_date} />
        </Section>

        <Section title="Contact & licensing">
          <Input label="Contact number" required value={form.phone} onChange={(e) => set('phone', e.target.value)} error={errors.phone} placeholder="+91 98765 43210" />
          <Input label="Email" type="email" value={form.email ?? ''} onChange={(e) => set('email', e.target.value)} error={errors.email} placeholder="branch@company.com" />
          <Input label="Liquor license number" value={form.license_number ?? ''} onChange={(e) => set('license_number', e.target.value)} error={errors.license_number} wrapperClassName="sm:col-span-2" />
        </Section>

        <Section title="Address">
          <Input label="Street address" required value={form.address_line} onChange={(e) => set('address_line', e.target.value)} error={errors.address_line} wrapperClassName="sm:col-span-2" />
          <Input label="City" value={form.city ?? ''} onChange={(e) => set('city', e.target.value)} error={errors.city} />
          <Input label="State" value={form.state ?? ''} onChange={(e) => set('state', e.target.value)} error={errors.state} />
          <Input label="Postal code" value={form.postal_code ?? ''} onChange={(e) => set('postal_code', e.target.value)} error={errors.postal_code} />
        </Section>

        <Section title="Management">
          <Select
            label="Branch manager"
            value={form.manager_user_id ?? ''}
            onChange={(e) => set('manager_user_id', e.target.value)}
            disabled={!canManageStructure || managers.loading}
            error={errors.manager_user_id}
            hint={
              canManageStructure
                ? managers.data && managers.data.length === 0
                  ? 'No Branch Manager accounts yet. Create one in Settings > Users.'
                  : 'The manager is automatically given access to this branch.'
                : 'Only company administrators can change the manager.'
            }
            wrapperClassName="sm:col-span-2"
          >
            <option value="">{canManageStructure ? 'No manager assigned' : (branch?.manager_name ?? 'No manager assigned')}</option>
            {managers.data?.map((manager) => (
              <option key={manager.id} value={manager.id}>
                {manager.full_name} · {manager.email}
              </option>
            ))}
          </Select>
        </Section>

        <div>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Operating hours</h3>
            <Button variant="ghost" size="sm" icon={<Copy className="size-3.5" />} onClick={copyMondayToAll}>
              Copy Monday to all days
            </Button>
          </div>
          <div className="divide-y divide-zinc-100 rounded-2xl border border-zinc-200 dark:divide-white/5 dark:border-zinc-800">
            {DAYS.map(({ key, label }) => {
              const day = form.operating_hours[key]
              return (
                <div key={key} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="w-24 text-sm font-medium text-zinc-700 dark:text-zinc-200">{label}</span>
                  <Switch checked={!day.closed} onChange={(openDay) => setDay(key, { closed: !openDay })} label={day.closed ? 'Closed' : 'Open'} />
                  {!day.closed && (
                    <div className="ml-auto flex items-center gap-2">
                      <input type="time" value={day.open} onChange={(e) => setDay(key, { open: e.target.value })} className="field w-auto py-1.5" aria-label={`${label} opening time`} />
                      <span className="text-xs text-zinc-400">to</span>
                      <input type="time" value={day.close} onChange={(e) => setDay(key, { close: e.target.value })} className="field w-auto py-1.5" aria-label={`${label} closing time`} />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          {Object.keys(errors).some((key) => key.startsWith('operating_hours')) && (
            <p className="mt-2 text-xs text-red-600">Check the operating hours: times must be in HH:MM format.</p>
          )}
        </div>
      </form>
    </Modal>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-white">{title}</h3>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
    </div>
  )
}
