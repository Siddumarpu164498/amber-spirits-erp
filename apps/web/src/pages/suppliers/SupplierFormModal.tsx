import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useSession } from '@/context/AuthContext'
import { ApiError, errorMessage } from '@/lib/api'
import { supplierService } from '@/services/supplier.service'
import type { SupplierDetail, SupplierInput, SupplierListItem } from '@/types/purchases'

type FormState = {
  scope: 'company' | 'branch'
  branch_id: string
  name: string
  contact_person: string
  phone: string
  email: string
  address: string
  city: string
  state: string
  tax_number: string
  license_number: string
  payment_terms_days: string
  opening_balance: number
  notes: string
  status: 'active' | 'inactive'
}

function toForm(supplier: SupplierListItem | SupplierDetail | null, defaultBranchId: string, canCompanyWide: boolean): FormState {
  if (!supplier) {
    return {
      scope: canCompanyWide ? 'company' : 'branch',
      branch_id: defaultBranchId,
      name: '',
      contact_person: '',
      phone: '',
      email: '',
      address: '',
      city: '',
      state: '',
      tax_number: '',
      license_number: '',
      payment_terms_days: '',
      opening_balance: 0,
      notes: '',
      status: 'active',
    }
  }
  return {
    scope: supplier.branch_id ? 'branch' : 'company',
    branch_id: supplier.branch_id ?? defaultBranchId,
    name: supplier.name,
    contact_person: supplier.contact_person ?? '',
    phone: supplier.phone ?? '',
    email: supplier.email ?? '',
    address: supplier.address ?? '',
    city: supplier.city ?? '',
    state: supplier.state ?? '',
    tax_number: supplier.tax_number ?? '',
    license_number: supplier.license_number ?? '',
    payment_terms_days: supplier.payment_terms_days != null ? String(supplier.payment_terms_days) : '',
    opening_balance: supplier.opening_balance,
    notes: supplier.notes ?? '',
    status: supplier.status,
  }
}

export function SupplierFormModal({
  open,
  supplier,
  onClose,
  onSaved,
}: {
  open: boolean
  supplier: SupplierListItem | SupplierDetail | null
  onClose: () => void
  onSaved: (saved: SupplierDetail) => void
}) {
  const session = useSession()
  const canCompanyWide = session.isCompanyWide
  const defaultBranch = session.branches.find((b) => b.status === 'active')?.id ?? session.branches[0]?.id ?? ''
  const [form, setForm] = useState<FormState>(() => toForm(supplier, defaultBranch, canCompanyWide))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm(toForm(supplier, defaultBranch, canCompanyWide))
    setErrors({})
    setFormError(null)
  }, [open, supplier, defaultBranch, canCompanyWide])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((c) => ({ ...c, [key]: value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const found: Record<string, string> = {}
    if (form.name.trim().length < 2) found.name = 'Supplier name is required'
    if (form.scope === 'branch' && !form.branch_id) found.branch_id = 'Select a branch'
    if (form.scope === 'company' && !canCompanyWide) found.scope = 'Only company administrators can manage company-wide suppliers'
    if (form.phone && !/^[0-9+\-\s()]{6,20}$/.test(form.phone.trim())) found.phone = 'Enter a valid contact number'
    if (form.email && !/^\S+@\S+\.\S+$/.test(form.email)) found.email = 'Enter a valid email'
    setErrors(found)
    if (Object.keys(found).length) return

    const body: SupplierInput = {
      branch_id: form.scope === 'company' ? null : form.branch_id,
      name: form.name.trim(),
      contact_person: form.contact_person.trim() || null,
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      address: form.address.trim() || null,
      city: form.city.trim() || null,
      state: form.state.trim() || null,
      tax_number: form.tax_number.trim() || null,
      license_number: form.license_number.trim() || null,
      payment_terms_days: form.payment_terms_days === '' ? null : Number(form.payment_terms_days),
      opening_balance: form.opening_balance || 0,
      notes: form.notes.trim() || null,
      status: form.status,
    }

    setSaving(true)
    setFormError(null)
    try {
      const saved = supplier ? await supplierService.update(supplier.id, body) : await supplierService.create(body)
      onSaved(saved)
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
      size="lg"
      title={supplier ? `Edit ${supplier.name}` : 'Add supplier'}
      description={
        canCompanyWide
          ? 'Company-wide suppliers are available to every branch; branch suppliers stay local.'
          : 'Suppliers you create are linked to a branch you can access.'
      }
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button form="supplier-form" type="submit" loading={saving}>
            {supplier ? 'Save changes' : 'Create supplier'}
          </Button>
        </div>
      }
    >
      <form id="supplier-form" onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {formError && (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2 dark:bg-red-500/10 dark:text-red-300">{formError}</p>
        )}

        {canCompanyWide ? (
          <Select
            label="Scope"
            value={form.scope}
            error={errors.scope}
            onChange={(e) => set('scope', e.target.value as 'company' | 'branch')}
          >
            <option value="company">Company-wide</option>
            <option value="branch">Branch supplier</option>
          </Select>
        ) : (
          <div className="sm:col-span-2 text-sm text-zinc-500">Branch supplier (company-wide suppliers require a company administrator).</div>
        )}

        {form.scope === 'branch' && (
          <Select
            label="Branch"
            required
            value={form.branch_id}
            error={errors.branch_id}
            onChange={(e) => set('branch_id', e.target.value)}
          >
            <option value="">Select branch</option>
            {session.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        )}

        <Input label="Name" required value={form.name} error={errors.name} onChange={(e) => set('name', e.target.value)} />
        <Input label="Contact person" value={form.contact_person} onChange={(e) => set('contact_person', e.target.value)} />
        <Input label="Phone" value={form.phone} error={errors.phone} onChange={(e) => set('phone', e.target.value)} />
        <Input label="Email" type="email" value={form.email} error={errors.email} onChange={(e) => set('email', e.target.value)} />
        <Input label="GSTIN" value={form.tax_number} error={errors.tax_number} onChange={(e) => set('tax_number', e.target.value.toUpperCase())} hint="15-character GSTIN" />
        <Input label="License number" value={form.license_number} onChange={(e) => set('license_number', e.target.value)} />
        <Input label="City" value={form.city} onChange={(e) => set('city', e.target.value)} />
        <Input label="State" value={form.state} onChange={(e) => set('state', e.target.value)} />
        <Input
          label="Payment terms (days)"
          type="number"
          min={0}
          max={365}
          value={form.payment_terms_days}
          error={errors.payment_terms_days}
          onChange={(e) => set('payment_terms_days', e.target.value)}
        />
        <Input
          label="Opening balance"
          type="number"
          step="0.01"
          value={form.opening_balance}
          error={errors.opening_balance}
          onChange={(e) => set('opening_balance', Number(e.target.value) || 0)}
          hint="Positive = you owe the supplier"
        />
        <Select label="Status" value={form.status} onChange={(e) => set('status', e.target.value as 'active' | 'inactive')}>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </Select>
        <Textarea
          label="Address"
          rows={2}
          value={form.address}
          onChange={(e) => set('address', e.target.value)}
          wrapperClassName="sm:col-span-2"
        />
        <Textarea
          label="Notes"
          rows={2}
          value={form.notes}
          onChange={(e) => set('notes', e.target.value)}
          wrapperClassName="sm:col-span-2"
        />
      </form>
    </Modal>
  )
}
