import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useBranch } from '@/context/BranchContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError, errorMessage } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/format'
import { financeService } from '@/services/finance.service'
import type { Cheque, ChequeDirection, ChequeInput } from '@/types/finance'
import { todayIso } from '../finance/financeShared'

interface Props {
  open: boolean
  cheque: Cheque | null
  defaultBranchId?: string
  onClose: () => void
  onSaved: (cheque: Cheque) => void
}

export function ChequeFormModal({ open, cheque, defaultBranchId, onClose, onSaved }: Props) {
  const { can } = useAuth()
  const { branches } = useBranch()
  const [form, setForm] = useState<ChequeInput>(() => blank(defaultBranchId || branches[0]?.id || ''))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const docs = useAsync(
    () => financeService.openDocuments({ branch_id: form.branch_id }),
    [form.branch_id],
    open && !!form.branch_id && can('payments.create'),
  )
  const suppliers = useAsync(
    () => financeService.supplierOptions({ branch_id: form.branch_id }),
    [form.branch_id],
    open && !!form.branch_id && form.direction === 'issued',
  )

  useEffect(() => {
    if (!open) return
    if (cheque) {
      setForm({
        branch_id: cheque.branch_id,
        direction: cheque.direction,
        cheque_number: cheque.cheque_number,
        bank_name: cheque.bank_name,
        account_holder: cheque.account_holder ?? '',
        account_number: '',
        ifsc_code: cheque.ifsc_code ?? '',
        amount: cheque.amount,
        cheque_date: cheque.cheque_date,
        party_name: cheque.party_name,
        customer_id: cheque.customer_id,
        supplier_id: cheque.supplier_id,
        sale_id: cheque.sale_id,
        purchase_id: cheque.purchase_id,
        notes: cheque.notes ?? '',
      })
    } else {
      setForm(blank(defaultBranchId || branches[0]?.id || ''))
    }
    setErrors({})
    setFormError(null)
  }, [open, cheque, defaultBranchId, branches])

  const set = <K extends keyof ChequeInput>(key: K, value: ChequeInput[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!form.branch_id) next.branch_id = 'Select a branch'
    if (!/^[0-9]{6,12}$/.test(form.cheque_number.trim())) next.cheque_number = 'Cheque numbers have 6-12 digits'
    if (form.bank_name.trim().length < 2) next.bank_name = 'Bank name is required'
    if (!(form.amount > 0)) next.amount = 'Amount must be greater than zero'
    if (!form.cheque_date) next.cheque_date = 'Enter the cheque date'
    if (form.party_name.trim().length < 2) next.party_name = 'Enter who the cheque is from / to'
    if (form.ifsc_code && !/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(form.ifsc_code.trim())) next.ifsc_code = 'Enter a valid IFSC code'
    if (form.account_number && !/^[0-9]{6,20}$/.test(form.account_number.replace(/\s/g, ''))) next.account_number = 'Account numbers have 6-20 digits'
    setErrors(next)
    if (Object.keys(next).length) return

    setSaving(true)
    setFormError(null)
    try {
      const body: ChequeInput = {
        ...form,
        cheque_number: form.cheque_number.trim(),
        bank_name: form.bank_name.trim(),
        party_name: form.party_name.trim(),
        account_holder: form.account_holder?.trim() || null,
        account_number: form.account_number?.replace(/\s/g, '') || null,
        ifsc_code: form.ifsc_code?.trim().toUpperCase() || null,
        notes: form.notes?.trim() || null,
        customer_id: form.customer_id || null,
        supplier_id: form.supplier_id || null,
        sale_id: form.sale_id || null,
        purchase_id: form.purchase_id || null,
      }
      const saved = cheque
        ? await financeService.updateCheque(cheque.id, {
            cheque_number: body.cheque_number,
            bank_name: body.bank_name,
            account_holder: body.account_holder,
            account_number: body.account_number,
            ifsc_code: body.ifsc_code,
            amount: body.amount,
            cheque_date: body.cheque_date,
            party_name: body.party_name,
            customer_id: body.customer_id,
            supplier_id: body.supplier_id,
            notes: body.notes,
          })
        : await financeService.createCheque(body)
      onSaved(saved)
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      else setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const editing = !!cheque

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Edit cheque' : 'Record cheque'}
      description="A cheque is never treated as income or a payment until the bank clears it."
      size="lg"
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="cheque-form" loading={saving}>{editing ? 'Save changes' : 'Record cheque'}</Button>
        </>
      }
    >
      <form id="cheque-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={submit}>
        {formError && <p className="sm:col-span-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{formError}</p>}
        <p className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
          Pending and deposited cheques do not affect cash, sales paid amounts or profit until status is <strong>cleared</strong>.
        </p>

        {!editing && (
          <>
            <Select label="Branch" required value={form.branch_id} error={errors.branch_id} onChange={(e) => set('branch_id', e.target.value)}>
              <option value="">Select branch</option>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </Select>
            <Select
              label="Direction"
              required
              value={form.direction}
              onChange={(e) => {
                const direction = e.target.value as ChequeDirection
                setForm((current) => ({
                  ...current,
                  direction,
                  sale_id: direction === 'received' ? current.sale_id : null,
                  purchase_id: direction === 'issued' ? current.purchase_id : null,
                  customer_id: direction === 'received' ? current.customer_id : null,
                  supplier_id: direction === 'issued' ? current.supplier_id : null,
                }))
              }}
            >
              <option value="received">Incoming (received)</option>
              <option value="issued">Outgoing (issued)</option>
            </Select>
          </>
        )}

        <Input label="Cheque number" required value={form.cheque_number} error={errors.cheque_number} onChange={(e) => set('cheque_number', e.target.value)} />
        <Input label="Bank name" required value={form.bank_name} error={errors.bank_name} onChange={(e) => set('bank_name', e.target.value)} />
        <Input label="Amount" required type="number" min={0.01} step="0.01" value={form.amount || ''} error={errors.amount} onChange={(e) => set('amount', Number(e.target.value))} />
        <Input label="Cheque date" required type="date" value={form.cheque_date} error={errors.cheque_date} onChange={(e) => set('cheque_date', e.target.value)} />
        <Input label="Party name" required value={form.party_name} error={errors.party_name} onChange={(e) => set('party_name', e.target.value)} wrapperClassName="sm:col-span-2" />
        <Input label="Account holder" value={form.account_holder ?? ''} onChange={(e) => set('account_holder', e.target.value)} />
        <Input
          label="Account number"
          value={form.account_number ?? ''}
          error={errors.account_number}
          hint={cheque?.account_masked ? `Currently stored as ${cheque.account_masked}` : 'Only the last 4 digits are stored'}
          onChange={(e) => set('account_number', e.target.value)}
        />
        <Input label="IFSC" value={form.ifsc_code ?? ''} error={errors.ifsc_code} onChange={(e) => set('ifsc_code', e.target.value.toUpperCase())} />

        {!editing && form.direction === 'received' && (
          <Select
            label="Link to open invoice (optional)"
            value={form.sale_id ?? ''}
            onChange={(e) => {
              const sale = docs.data?.sales.find((row) => row.id === e.target.value)
              setForm((current) => ({
                ...current,
                sale_id: e.target.value || null,
                customer_id: sale?.customer_id ?? null,
                party_name: sale?.customer_name || current.party_name,
                amount: sale ? sale.balance : current.amount,
              }))
            }}
            wrapperClassName="sm:col-span-2"
          >
            <option value="">No invoice link</option>
            {(docs.data?.sales ?? []).map((sale) => (
              <option key={sale.id} value={sale.id}>
                {sale.invoice_number} · {sale.customer_name ?? 'Walk-in'} · {formatCurrency(sale.balance)} ({formatDate(sale.sale_date)})
              </option>
            ))}
          </Select>
        )}

        {!editing && form.direction === 'issued' && (
          <>
            <Select
              label="Link to open purchase (optional)"
              value={form.purchase_id ?? ''}
              onChange={(e) => {
                const purchase = docs.data?.purchases.find((row) => row.id === e.target.value)
                setForm((current) => ({
                  ...current,
                  purchase_id: e.target.value || null,
                  supplier_id: purchase?.supplier_id ?? current.supplier_id,
                  party_name: purchase?.supplier_name || current.party_name,
                  amount: purchase ? purchase.balance : current.amount,
                }))
              }}
              wrapperClassName="sm:col-span-2"
            >
              <option value="">No purchase link</option>
              {(docs.data?.purchases ?? []).map((purchase) => (
                <option key={purchase.id} value={purchase.id}>
                  {purchase.purchase_number} · {purchase.supplier_name} · {formatCurrency(purchase.balance)}
                </option>
              ))}
            </Select>
            {!form.purchase_id && (
              <Select label="Supplier (optional)" value={form.supplier_id ?? ''} onChange={(e) => set('supplier_id', e.target.value || null)} wrapperClassName="sm:col-span-2">
                <option value="">No supplier</option>
                {(suppliers.data ?? []).map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
                ))}
              </Select>
            )}
          </>
        )}

        <Textarea label="Notes" value={form.notes ?? ''} onChange={(e) => set('notes', e.target.value)} wrapperClassName="sm:col-span-2" rows={2} />
      </form>
    </Modal>
  )
}

function blank(branchId: string): ChequeInput {
  return {
    branch_id: branchId,
    direction: 'received',
    cheque_number: '',
    bank_name: '',
    account_holder: '',
    account_number: '',
    ifsc_code: '',
    amount: 0,
    cheque_date: todayIso(),
    party_name: '',
    notes: '',
    sale_id: null,
    purchase_id: null,
    customer_id: null,
    supplier_id: null,
  }
}
