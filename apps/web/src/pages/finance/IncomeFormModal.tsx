import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useBranch } from '@/context/BranchContext'
import { ApiError, errorMessage } from '@/lib/api'
import { financeService } from '@/services/finance.service'
import type { OtherIncome, OtherIncomeInput, PaymentMethod } from '@/types/finance'
import { PAYMENT_METHODS } from '@/types/finance'
import { todayIso } from './financeShared'

interface Props {
  open: boolean
  income: OtherIncome | null
  categories: string[]
  defaultBranchId?: string
  onClose: () => void
  onSaved: (row: OtherIncome) => void
}

function blank(branchId: string): OtherIncomeInput {
  return {
    branch_id: branchId,
    category: '',
    description: '',
    amount: 0,
    income_date: todayIso(),
    payment_method: 'cash',
    reference: '',
  }
}

export function IncomeFormModal({ open, income, categories, defaultBranchId, onClose, onSaved }: Props) {
  const { branches } = useBranch()
  const [form, setForm] = useState<OtherIncomeInput>(() => blank(defaultBranchId || branches[0]?.id || ''))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    if (income) {
      setForm({
        branch_id: income.branch_id,
        category: income.category,
        description: income.description,
        amount: income.amount,
        income_date: income.income_date,
        payment_method: income.payment_method,
        reference: income.reference ?? '',
      })
    } else {
      setForm(blank(defaultBranchId || branches[0]?.id || ''))
    }
    setErrors({})
    setFormError(null)
  }, [open, income, defaultBranchId, branches])

  const set = <K extends keyof OtherIncomeInput>(key: K, value: OtherIncomeInput[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!form.branch_id) next.branch_id = 'Select a branch'
    if (form.category.trim().length < 2) next.category = 'Enter a category'
    if (form.description.trim().length < 3) next.description = 'Describe the income'
    if (!(form.amount > 0)) next.amount = 'Amount must be greater than zero'
    else if (Math.abs(form.amount * 100 - Math.round(form.amount * 100)) > 1e-6) next.amount = 'Use at most 2 decimal places'
    if (!form.income_date) next.income_date = 'Enter the date'
    else if (form.income_date > todayIso()) next.income_date = 'Income cannot be dated in the future'
    setErrors(next)
    if (Object.keys(next).length) return

    setSaving(true)
    setFormError(null)
    try {
      const body: OtherIncomeInput = {
        ...form,
        category: form.category.trim(),
        description: form.description.trim(),
        reference: form.reference?.trim() || null,
      }
      const saved = income ? await financeService.updateIncome(income.id, body) : await financeService.createIncome(body)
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
      title={income ? 'Edit other income' : 'Record other income'}
      description="Commissions, scrap sales, rent received and similar authorised income."
      size="md"
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="income-form" loading={saving}>{income ? 'Save changes' : 'Record income'}</Button>
        </>
      }
    >
      <form id="income-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={submit}>
        {formError && <p className="sm:col-span-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{formError}</p>}
        <Select label="Branch" required value={form.branch_id} error={errors.branch_id} onChange={(e) => set('branch_id', e.target.value)} wrapperClassName="sm:col-span-2">
          <option value="">Select branch</option>
          {branches.map((branch) => (
            <option key={branch.id} value={branch.id}>{branch.name}</option>
          ))}
        </Select>
        <Input
          label="Category"
          required
          list="income-categories"
          value={form.category}
          error={errors.category}
          onChange={(e) => set('category', e.target.value)}
          placeholder="e.g. Scrap sale"
        />
        <datalist id="income-categories">
          {categories.map((category) => (
            <option key={category} value={category} />
          ))}
        </datalist>
        <Input
          label="Amount"
          required
          type="number"
          min={0.01}
          step="0.01"
          value={form.amount || ''}
          error={errors.amount}
          onChange={(e) => set('amount', Number(e.target.value))}
        />
        <Input label="Date" required type="date" max={todayIso()} value={form.income_date} error={errors.income_date} onChange={(e) => set('income_date', e.target.value)} />
        <Select
          label="Payment method"
          required
          value={form.payment_method}
          error={errors.payment_method}
          onChange={(e) => set('payment_method', e.target.value as PaymentMethod)}
        >
          {PAYMENT_METHODS.map((method) => (
            <option key={method} value={method}>{method.replace(/_/g, ' ')}</option>
          ))}
        </Select>
        <Input label="Reference" value={form.reference ?? ''} error={errors.reference} onChange={(e) => set('reference', e.target.value)} placeholder="Optional" />
        <Textarea
          label="Description"
          required
          value={form.description}
          error={errors.description}
          onChange={(e) => set('description', e.target.value)}
          wrapperClassName="sm:col-span-2"
          rows={3}
        />
      </form>
    </Modal>
  )
}
