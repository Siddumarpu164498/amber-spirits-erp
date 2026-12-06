import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useSession } from '@/context/AuthContext'
import { useBranch } from '@/context/BranchContext'
import { ApiError, errorMessage } from '@/lib/api'
import { complianceService } from '@/services/compliance.service'
import type { ComplianceDocType, ComplianceDocument, ComplianceInput, ComplianceRenewInput } from '@/types/compliance'
import { COMPLIANCE_DOC_TYPES } from '@/types/compliance'
import { docTypeLabel, localToday } from './complianceShared'

const COMPANY = '__company__'

interface FormProps {
  open: boolean
  doc: ComplianceDocument | null
  defaultBranchId?: string
  onClose: () => void
  onSaved: (doc: ComplianceDocument) => void
}

function blank(branchId: string | null): ComplianceInput {
  return {
    branch_id: branchId,
    doc_type: 'excise_licence',
    title: '',
    reference_number: '',
    issuing_authority: '',
    issued_on: '',
    valid_from: '',
    expires_on: '',
    renewal_lead_days: 30,
    notes: '',
  }
}

const orNull = (value: string | null | undefined) => (value && value.trim() ? value.trim() : null)

function FormError({ message }: { message: string | null }) {
  if (!message) return null
  return <p className="sm:col-span-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{message}</p>
}

export function ComplianceFormModal({ open, doc, defaultBranchId, onClose, onSaved }: FormProps) {
  const session = useSession()
  const { branches } = useBranch()
  const companyWide = session.isCompanyWide
  const fallbackBranch = companyWide ? null : (defaultBranchId || branches[0]?.id || null)
  const [form, setForm] = useState<ComplianceInput>(() => blank(fallbackBranch))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    if (doc) {
      setForm({
        branch_id: doc.branch_id,
        doc_type: doc.doc_type,
        title: doc.title,
        reference_number: doc.reference_number ?? '',
        issuing_authority: doc.issuing_authority ?? '',
        issued_on: doc.issued_on ?? '',
        valid_from: doc.valid_from ?? '',
        expires_on: doc.expires_on ?? '',
        renewal_lead_days: doc.renewal_lead_days,
        notes: doc.notes ?? '',
      })
    } else {
      setForm(blank(companyWide ? (defaultBranchId ?? null) : (defaultBranchId || branches[0]?.id || null)))
    }
    setErrors({})
    setFormError(null)
  }, [open, doc, defaultBranchId, branches, companyWide])

  const set = <K extends keyof ComplianceInput>(key: K, value: ComplianceInput[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!companyWide && !form.branch_id) next.branch_id = 'Select a branch'
    if (form.title.trim().length < 2) next.title = 'Enter a title'
    if (!(form.renewal_lead_days >= 1 && form.renewal_lead_days <= 365)) next.renewal_lead_days = 'Between 1 and 365 days'
    if (form.valid_from && form.expires_on && form.expires_on < form.valid_from) next.expires_on = 'Expiry must be on or after the valid-from date'
    setErrors(next)
    if (Object.keys(next).length) return

    setSaving(true)
    setFormError(null)
    try {
      const body: ComplianceInput = {
        ...form,
        title: form.title.trim(),
        reference_number: orNull(form.reference_number),
        issuing_authority: orNull(form.issuing_authority),
        issued_on: orNull(form.issued_on),
        valid_from: orNull(form.valid_from),
        expires_on: orNull(form.expires_on),
        notes: orNull(form.notes),
      }
      const saved = doc ? await complianceService.update(doc.id, body) : await complianceService.create(body)
      onSaved(saved)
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
      title={doc ? 'Edit licence' : 'Add licence / registration'}
      description="Leave the expiry date empty for registrations that never expire."
      size="lg"
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="compliance-form" loading={saving}>{doc ? 'Save changes' : 'Add licence'}</Button>
        </>
      }
    >
      <form id="compliance-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={submit}>
        <FormError message={formError} />
        <Select label="Type" required value={form.doc_type} error={errors.doc_type} onChange={(e) => set('doc_type', e.target.value as ComplianceDocType)}>
          {COMPLIANCE_DOC_TYPES.map((type) => <option key={type} value={type}>{docTypeLabel(type)}</option>)}
        </Select>
        <Select
          label="Applies to"
          required={!companyWide}
          value={form.branch_id ?? (companyWide ? COMPANY : '')}
          error={errors.branch_id}
          onChange={(e) => set('branch_id', e.target.value === COMPANY || e.target.value === '' ? null : e.target.value)}
        >
          {companyWide ? <option value={COMPANY}>Company-level (all branches)</option> : <option value="">Select branch</option>}
          {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </Select>
        <Input label="Title" required value={form.title} error={errors.title} onChange={(e) => set('title', e.target.value)} placeholder="e.g. IML Manufacturing Licence (Form A)" wrapperClassName="sm:col-span-2" maxLength={200} />
        <Input label="Licence / reference number" value={form.reference_number ?? ''} error={errors.reference_number} onChange={(e) => set('reference_number', e.target.value)} maxLength={100} />
        <Input label="Issuing authority" value={form.issuing_authority ?? ''} error={errors.issuing_authority} onChange={(e) => set('issuing_authority', e.target.value)} placeholder="e.g. Prohibition & Excise Dept." maxLength={200} />
        <Input label="Issued on" type="date" value={form.issued_on ?? ''} error={errors.issued_on} onChange={(e) => set('issued_on', e.target.value)} />
        <Input label="Valid from" type="date" value={form.valid_from ?? ''} error={errors.valid_from} onChange={(e) => set('valid_from', e.target.value)} />
        <Input label="Expires on" type="date" value={form.expires_on ?? ''} error={errors.expires_on} hint="Empty = no expiry" min={form.valid_from || undefined} onChange={(e) => set('expires_on', e.target.value)} />
        <Input
          label="Remind before (days)"
          type="number"
          min={1}
          max={365}
          step={1}
          required
          value={form.renewal_lead_days || ''}
          error={errors.renewal_lead_days}
          onChange={(e) => set('renewal_lead_days', Math.trunc(Number(e.target.value)))}
        />
        <Textarea label="Notes" value={form.notes ?? ''} error={errors.notes} onChange={(e) => set('notes', e.target.value)} wrapperClassName="sm:col-span-2" rows={3} />
      </form>
    </Modal>
  )
}

interface RenewProps {
  doc: ComplianceDocument | null
  onClose: () => void
  onRenewed: (doc: ComplianceDocument) => void
}

export function ComplianceRenewModal({ doc, onClose, onRenewed }: RenewProps) {
  const [form, setForm] = useState<ComplianceRenewInput>({ reference_number: '', issuing_authority: '', issued_on: '', valid_from: '', expires_on: '', notes: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!doc) return
    const today = localToday()
    setForm({
      reference_number: doc.reference_number ?? '',
      issuing_authority: doc.issuing_authority ?? '',
      issued_on: today,
      // Continue validity from the day after the current expiry when it is still in the future.
      valid_from: doc.expires_on && doc.expires_on >= today ? nextDay(doc.expires_on) : today,
      expires_on: '',
      renewal_lead_days: doc.renewal_lead_days,
      notes: doc.notes ?? '',
    })
    setErrors({})
    setFormError(null)
  }, [doc])

  const set = <K extends keyof ComplianceRenewInput>(key: K, value: ComplianceRenewInput[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!doc) return
    const next: Record<string, string> = {}
    if (!form.valid_from) next.valid_from = 'Enter the new validity start date'
    if (form.valid_from && form.expires_on && form.expires_on < form.valid_from) next.expires_on = 'Expiry must be on or after the valid-from date'
    if (doc.expires_on && form.expires_on && form.expires_on <= doc.expires_on) next.expires_on = `Must be after the current expiry (${doc.expires_on})`
    setErrors(next)
    if (Object.keys(next).length) return
    setSaving(true)
    setFormError(null)
    try {
      const renewed = await complianceService.renew(doc.id, {
        ...form,
        reference_number: orNull(form.reference_number),
        issuing_authority: orNull(form.issuing_authority),
        issued_on: orNull(form.issued_on),
        expires_on: orNull(form.expires_on),
        notes: orNull(form.notes),
      })
      onRenewed(renewed)
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      else setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={!!doc}
      onClose={onClose}
      title="Renew licence"
      description={doc ? `${doc.title} — the current record is archived and linked to the renewal.` : undefined}
      size="md"
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="compliance-renew-form" loading={saving}>Renew</Button>
        </>
      }
    >
      <form id="compliance-renew-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={submit}>
        <FormError message={formError} />
        <Input label="New licence / reference number" value={form.reference_number ?? ''} error={errors.reference_number} onChange={(e) => set('reference_number', e.target.value)} wrapperClassName="sm:col-span-2" maxLength={100} />
        <Input label="Issuing authority" value={form.issuing_authority ?? ''} error={errors.issuing_authority} onChange={(e) => set('issuing_authority', e.target.value)} wrapperClassName="sm:col-span-2" maxLength={200} />
        <Input label="Issued on" type="date" value={form.issued_on ?? ''} error={errors.issued_on} onChange={(e) => set('issued_on', e.target.value)} />
        <Input label="Valid from" type="date" required value={form.valid_from} error={errors.valid_from} onChange={(e) => set('valid_from', e.target.value)} />
        <Input label="New expiry" type="date" value={form.expires_on ?? ''} error={errors.expires_on} hint="Empty = no expiry" min={form.valid_from || undefined} onChange={(e) => set('expires_on', e.target.value)} />
        <Input
          label="Remind before (days)"
          type="number"
          min={1}
          max={365}
          step={1}
          value={form.renewal_lead_days ?? ''}
          error={errors.renewal_lead_days}
          onChange={(e) => set('renewal_lead_days', e.target.value ? Math.trunc(Number(e.target.value)) : undefined)}
        />
        <Textarea label="Notes" value={form.notes ?? ''} error={errors.notes} onChange={(e) => set('notes', e.target.value)} wrapperClassName="sm:col-span-2" rows={2} />
      </form>
    </Modal>
  )
}

function nextDay(date: string) {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + 1)
  return value.toISOString().slice(0, 10)
}
