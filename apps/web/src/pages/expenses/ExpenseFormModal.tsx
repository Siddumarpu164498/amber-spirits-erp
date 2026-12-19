import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useBranch } from '@/context/BranchContext'
import { ApiError, errorMessage } from '@/lib/api'
import { financeService } from '@/services/finance.service'
import type { Expense, ExpenseCategory, ExpenseInput, PaymentMethod } from '@/types/finance'
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from '@/types/finance'
import { humanize } from '@/components/data/Stats'
import { todayIso } from '../finance/financeShared'

interface Props {
  open: boolean
  expense: Expense | null
  defaultBranchId?: string
  onClose: () => void
  onSaved: (expense: Expense) => void
}

export function ExpenseFormModal({ open, expense, defaultBranchId, onClose, onSaved }: Props) {
  const { branches } = useBranch()
  const [form, setForm] = useState<ExpenseInput>(() => blank(defaultBranchId || branches[0]?.id || ''))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    if (expense) {
      setForm({
        branch_id: expense.branch_id,
        category: expense.category,
        description: expense.description,
        amount: expense.amount,
        expense_date: expense.expense_date,
        payment_method: expense.payment_method,
        vendor: expense.vendor ?? '',
        reference: expense.reference ?? '',
      })
    } else {
      setForm(blank(defaultBranchId || branches[0]?.id || ''))
    }
    setErrors({})
    setFormError(null)
  }, [open, expense, defaultBranchId, branches])

  const set = <K extends keyof ExpenseInput>(key: K, value: ExpenseInput[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!form.branch_id) next.branch_id = 'Select a branch'
    if (!form.category) next.category = 'Select a category'
    if (form.description.trim().length < 3) next.description = 'Describe the expense'
    if (!(form.amount > 0)) next.amount = 'Amount must be greater than zero'
    else if (Math.abs(form.amount * 100 - Math.round(form.amount * 100)) > 1e-6) next.amount = 'Use at most 2 decimal places'
    if (!form.expense_date) next.expense_date = 'Enter the expense date'
    else if (form.expense_date > todayIso()) next.expense_date = 'Expense date cannot be in the future'
    setErrors(next)
    if (Object.keys(next).length) return

    setSaving(true)
    setFormError(null)
    try {
      const body: ExpenseInput = {
        ...form,
        description: form.description.trim(),
        vendor: form.vendor?.trim() || null,
        reference: form.reference?.trim() || null,
        payment_method: form.payment_method || null,
      }
      const saved = expense ? await financeService.updateExpense(expense.id, body) : await financeService.createExpense(body)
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
      title={expense ? 'Edit expense' : 'Record expense'}
      description={expense?.status === 'rejected' ? 'Saving a rejected expense resubmits it for approval.' : 'New expenses start as pending until approved.'}
      size="md"
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="expense-form" loading={saving}>{expense ? 'Save changes' : 'Submit expense'}</Button>
        </>
      }
    >
      <form id="expense-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={submit}>
        {formError && <p className="sm:col-span-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{formError}</p>}
        <Select label="Branch" required value={form.branch_id} error={errors.branch_id} onChange={(e) => set('branch_id', e.target.value)} wrapperClassName="sm:col-span-2">
          <option value="">Select branch</option>
          {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </Select>
        <Select label="Category" required value={form.category} error={errors.category} onChange={(e) => set('category', e.target.value as ExpenseCategory)}>
          {EXPENSE_CATEGORIES.map((category) => (
            <option key={category} value={category}>{humanize(category)}</option>
          ))}
        </Select>
        <Input label="Amount" required type="number" min={0.01} step="0.01" value={form.amount || ''} error={errors.amount} onChange={(e) => set('amount', Number(e.target.value))} />
        <Input label="Date" required type="date" max={todayIso()} value={form.expense_date} error={errors.expense_date} onChange={(e) => set('expense_date', e.target.value)} />
        <Select
          label="Payment method"
          value={form.payment_method ?? ''}
          onChange={(e) => set('payment_method', (e.target.value || null) as PaymentMethod | null)}
        >
          <option value="">Not paid yet</option>
          {PAYMENT_METHODS.map((method) => (
            <option key={method} value={method}>{method.replace(/_/g, ' ')}</option>
          ))}
        </Select>
        <Input label="Vendor" value={form.vendor ?? ''} onChange={(e) => set('vendor', e.target.value)} />
        <Input label="Reference" value={form.reference ?? ''} onChange={(e) => set('reference', e.target.value)} wrapperClassName="sm:col-span-2" />
        <Textarea label="Description" required value={form.description} error={errors.description} onChange={(e) => set('description', e.target.value)} wrapperClassName="sm:col-span-2" rows={3} />
      </form>
    </Modal>
  )
}

function blank(branchId: string): ExpenseInput {
  return {
    branch_id: branchId,
    category: 'other',
    description: '',
    amount: 0,
    expense_date: todayIso(),
    payment_method: null,
    vendor: '',
    reference: '',
  }
}
