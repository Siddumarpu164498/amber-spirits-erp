import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useSession } from '@/context/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError, errorMessage } from '@/lib/api'
import { attendanceService } from '@/services/attendance.service'
import { employeeService } from '@/services/employee.service'
import type { Employee, EmployeeInput, LinkableUser } from '@/types/people'

function emptyForm(branchId = ''): EmployeeInput {
  return {
    branch_id: branchId,
    employee_code: '',
    full_name: '',
    phone: '',
    email: '',
    designation: '',
    department: '',
    date_of_joining: '',
    monthly_salary: 0,
    address: '',
    emergency_contact: '',
    shift_id: '',
    user_id: '',
  }
}

function toForm(employee: Employee | null, fallbackBranch: string): EmployeeInput {
  if (!employee) return emptyForm(fallbackBranch)
  return {
    branch_id: employee.branch_id,
    employee_code: employee.employee_code,
    full_name: employee.full_name,
    phone: employee.phone ?? '',
    email: employee.email ?? '',
    designation: employee.designation ?? '',
    department: employee.department ?? '',
    date_of_joining: employee.date_of_joining ?? '',
    monthly_salary: typeof employee.monthly_salary === 'number' ? employee.monthly_salary : 0,
    address: employee.address ?? '',
    emergency_contact: employee.emergency_contact ?? '',
    shift_id: employee.shift_id ?? '',
    user_id: employee.user_id ?? '',
  }
}

function nullIfEmpty(value: string | null | undefined) {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

interface Props {
  open: boolean
  employee: Employee | null
  onClose: () => void
  onSaved: (employee: Employee) => void
}

export function EmployeeFormModal({ open, employee, onClose, onSaved }: Props) {
  const session = useSession()
  const defaultBranch = session.branches[0]?.id ?? ''
  const [form, setForm] = useState<EmployeeInput>(() => toForm(employee, defaultBranch))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const shifts = useAsync(
    () => attendanceService.shifts(form.branch_id ? { branch_id: form.branch_id } : {}),
    [form.branch_id],
    open && !!form.branch_id,
  )
  const linkable = useAsync(
    () => employeeService.linkableUsers(form.branch_id),
    [form.branch_id],
    open && !!form.branch_id,
  )

  useEffect(() => {
    if (open) {
      setForm(toForm(employee, defaultBranch))
      setErrors({})
      setFormError(null)
    }
  }, [open, employee, defaultBranch])

  const set = <K extends keyof EmployeeInput>(key: K, value: EmployeeInput[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const linkedOptions: LinkableUser[] = (() => {
    const rows = linkable.data ?? []
    if (employee?.user_id && employee.username) {
      const already = rows.some((u) => u.id === employee.user_id)
      if (!already) {
        return [
          {
            id: employee.user_id,
            full_name: employee.full_name,
            username: employee.username,
            role_name: employee.role_name ?? 'Linked',
          },
          ...rows,
        ]
      }
    }
    return rows
  })()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!form.branch_id) next.branch_id = 'Select a branch'
    if (!/^[A-Z0-9-]{2,20}$/i.test(form.employee_code.trim())) next.employee_code = 'Use 2-20 letters, numbers or hyphens'
    if (form.full_name.trim().length < 2) next.full_name = 'Name is required'
    if (form.monthly_salary < 0) next.monthly_salary = 'Salary cannot be negative'
    setErrors(next)
    if (Object.keys(next).length) return

    setSaving(true)
    setFormError(null)
    const payload: EmployeeInput = {
      branch_id: form.branch_id,
      employee_code: form.employee_code.trim().toUpperCase(),
      full_name: form.full_name.trim(),
      phone: nullIfEmpty(form.phone),
      email: nullIfEmpty(form.email),
      designation: nullIfEmpty(form.designation),
      department: nullIfEmpty(form.department),
      date_of_joining: nullIfEmpty(form.date_of_joining),
      monthly_salary: Number(form.monthly_salary) || 0,
      address: nullIfEmpty(form.address),
      emergency_contact: nullIfEmpty(form.emergency_contact),
      shift_id: nullIfEmpty(form.shift_id as string),
      user_id: nullIfEmpty(form.user_id as string),
    }
    try {
      const saved = employee
        ? await employeeService.update(employee.id, payload)
        : await employeeService.create(payload)
      onSaved(saved)
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) setErrors(error.fields)
      setFormError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const branchShifts = (shifts.data ?? []).filter(
    (s) => s.is_active && (!s.branch_id || s.branch_id === form.branch_id),
  )

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="xl"
      title={employee ? `Edit ${employee.full_name}` : 'Add employee'}
      description={employee ? `Code ${employee.employee_code}` : 'Staff record for a branch — optionally link a login account.'}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="employee-form" loading={saving}>
            {employee ? 'Save changes' : 'Create employee'}
          </Button>
        </>
      }
    >
      <form id="employee-form" onSubmit={submit} noValidate className="space-y-6">
        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label="Branch"
            required
            value={form.branch_id}
            onChange={(e) => setForm((c) => ({ ...c, branch_id: e.target.value, shift_id: '', user_id: employee?.user_id && employee.branch_id === e.target.value ? employee.user_id : '' }))}
            error={errors.branch_id}
          >
            <option value="">Select branch</option>
            {session.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
          <Input
            label="Employee code"
            required
            value={form.employee_code}
            onChange={(e) => set('employee_code', e.target.value.toUpperCase())}
            error={errors.employee_code}
            placeholder="e.g. E-101"
          />
          <Input
            label="Full name"
            required
            value={form.full_name}
            onChange={(e) => set('full_name', e.target.value)}
            error={errors.full_name}
            wrapperClassName="sm:col-span-2"
          />
          <Input label="Phone" value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} error={errors.phone} />
          <Input label="Email" type="email" value={form.email ?? ''} onChange={(e) => set('email', e.target.value)} error={errors.email} />
          <Input label="Designation" value={form.designation ?? ''} onChange={(e) => set('designation', e.target.value)} error={errors.designation} />
          <Input label="Department" value={form.department ?? ''} onChange={(e) => set('department', e.target.value)} error={errors.department} />
          <Input
            label="Date of joining"
            type="date"
            value={form.date_of_joining ?? ''}
            onChange={(e) => set('date_of_joining', e.target.value)}
            error={errors.date_of_joining}
          />
          <Input
            label="Monthly salary"
            type="number"
            min={0}
            step="1"
            value={form.monthly_salary}
            onChange={(e) => set('monthly_salary', Number(e.target.value))}
            error={errors.monthly_salary}
          />
          <Select
            label="Shift"
            value={(form.shift_id as string) ?? ''}
            onChange={(e) => set('shift_id', e.target.value)}
            error={errors.shift_id}
          >
            <option value="">No shift</option>
            {branchShifts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({String(s.start_time).slice(0, 5)}–{String(s.end_time).slice(0, 5)})
              </option>
            ))}
          </Select>
          <Select
            label="Linked login"
            value={(form.user_id as string) ?? ''}
            onChange={(e) => set('user_id', e.target.value)}
            error={errors.user_id}
            hint={!form.branch_id ? 'Select a branch first' : linkable.loading ? 'Loading accounts…' : undefined}
          >
            <option value="">Not linked</option>
            {linkedOptions.map((u) => (
              <option key={u.id} value={u.id}>
                {u.full_name} ({u.username}) — {u.role_name}
              </option>
            ))}
          </Select>
          <Input
            label="Emergency contact"
            value={form.emergency_contact ?? ''}
            onChange={(e) => set('emergency_contact', e.target.value)}
            error={errors.emergency_contact}
            wrapperClassName="sm:col-span-2"
          />
          <Textarea
            label="Address"
            value={form.address ?? ''}
            onChange={(e) => set('address', e.target.value)}
            error={errors.address}
            rows={2}
            wrapperClassName="sm:col-span-2"
          />
        </div>
      </form>
    </Modal>
  )
}
