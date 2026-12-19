import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useBranch } from '@/context/BranchContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError, errorMessage } from '@/lib/api'
import { formatCurrency, formatDate } from '@/lib/format'
import { financeService } from '@/services/finance.service'
import type {
  OpenPurchaseDocument,
  OpenSaleDocument,
  PartyType,
  Payment,
  PaymentDirection,
  PaymentInput,
  PaymentMethodCreate,
} from '@/types/finance'
import { PAYMENT_METHODS_CREATE } from '@/types/finance'
import { todayIso } from '../finance/financeShared'

interface Props {
  open: boolean
  defaultBranchId?: string
  onClose: () => void
  onSaved: (payment: Payment) => void
}

type DocMode = 'sale' | 'purchase' | 'none'

export function PaymentFormModal({ open, defaultBranchId, onClose, onSaved }: Props) {
  const { can } = useAuth()
  const { branches } = useBranch()
  const [form, setForm] = useState<PaymentInput>(() => blank(defaultBranchId || branches[0]?.id || ''))
  const [docMode, setDocMode] = useState<DocMode>('sale')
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
    open && !!form.branch_id && form.party_type === 'supplier',
  )
  const employees = useAsync(
    () => financeService.employeeOptions({ branch_id: form.branch_id }),
    [form.branch_id],
    open && !!form.branch_id && form.party_type === 'employee' && can('employees.view'),
  )
  const customers = useAsync(
    () => financeService.listCustomers({ branch_id: form.branch_id, pageSize: 100, status: 'active' }),
    [form.branch_id],
    open && !!form.branch_id && form.party_type === 'customer' && (can('customers.view') || can('sales.create')),
  )

  useEffect(() => {
    if (!open) return
    setForm(blank(defaultBranchId || branches[0]?.id || ''))
    setDocMode('sale')
    setErrors({})
    setFormError(null)
  }, [open, defaultBranchId, branches])

  const selectedSale = useMemo(
    () => docs.data?.sales.find((row) => row.id === form.sale_id) ?? null,
    [docs.data, form.sale_id],
  )
  const selectedPurchase = useMemo(
    () => docs.data?.purchases.find((row) => row.id === form.purchase_id) ?? null,
    [docs.data, form.purchase_id],
  )
  const maxAmount = selectedSale?.balance ?? selectedPurchase?.balance ?? null
  const selectedCustomer = (customers.data?.data ?? []).find((customer) => customer.id === form.customer_id) ?? null
  // Without an invoice, money received from a customer is applied to their open invoices oldest first.
  const selectedCustomerHint = selectedCustomer && !form.sale_id && form.direction === 'in'
    ? selectedCustomer.outstanding > 0
      ? `Outstanding ${formatCurrency(selectedCustomer.outstanding)} · applied to open invoices, oldest first`
      : 'No outstanding invoices · recorded as an advance'
    : undefined

  const set = <K extends keyof PaymentInput>(key: K, value: PaymentInput[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const applySale = (sale: OpenSaleDocument | null) => {
    if (!sale) {
      setForm((current) => ({ ...current, sale_id: null, customer_id: null, amount: 0 }))
      return
    }
    setForm((current) => ({
      ...current,
      direction: 'in',
      party_type: sale.customer_id ? 'customer' : 'other',
      sale_id: sale.id,
      purchase_id: null,
      customer_id: sale.customer_id,
      supplier_id: null,
      amount: sale.balance,
      received_from: sale.customer_name ?? current.received_from,
    }))
  }

  const applyPurchase = (purchase: OpenPurchaseDocument | null) => {
    if (!purchase) {
      setForm((current) => ({ ...current, purchase_id: null, supplier_id: null, amount: 0 }))
      return
    }
    setForm((current) => ({
      ...current,
      direction: 'out',
      party_type: 'supplier',
      purchase_id: purchase.id,
      sale_id: null,
      supplier_id: purchase.supplier_id,
      customer_id: null,
      amount: purchase.balance,
    }))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!form.branch_id) next.branch_id = 'Select a branch'
    if (!(form.amount > 0)) next.amount = 'Amount must be greater than zero'
    if (maxAmount !== null && form.amount > maxAmount + 0.001) next.amount = `Only ${maxAmount.toFixed(2)} is outstanding`
    if (!form.payment_date) next.payment_date = 'Enter the payment date'
    if (form.method !== 'cash' && form.method !== 'other' && !form.reference?.trim()) {
      next.reference = 'Required for card, UPI and bank transfers'
    }
    if (form.party_type === 'customer' && !form.customer_id && !form.received_from?.trim()) next.customer_id = 'Select the customer'
    if (form.party_type === 'supplier' && !form.supplier_id) next.supplier_id = 'Select the supplier'
    if (form.party_type === 'employee' && !form.employee_id) next.employee_id = 'Select the employee'
    setErrors(next)
    if (Object.keys(next).length) return

    setSaving(true)
    setFormError(null)
    try {
      const body: PaymentInput = {
        ...form,
        reference: form.reference?.trim() || null,
        notes: form.notes?.trim() || null,
        received_from: form.received_from?.trim() || null,
        sale_id: form.sale_id || null,
        purchase_id: form.purchase_id || null,
        customer_id: form.customer_id || null,
        supplier_id: form.supplier_id || null,
        employee_id: form.employee_id || null,
      }
      onSaved(await financeService.createPayment(body))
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
      title="Record payment"
      description="Cheque payments are recorded when a cheque clears — use Cheques & Receipts instead."
      size="lg"
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="payment-form" loading={saving}>Save payment</Button>
        </>
      }
    >
      <form id="payment-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={submit}>
        {formError && <p className="sm:col-span-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{formError}</p>}

        <Select label="Branch" required value={form.branch_id} error={errors.branch_id} onChange={(e) => set('branch_id', e.target.value)} wrapperClassName="sm:col-span-2">
          <option value="">Select branch</option>
          {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </Select>

        <Select
          label="Link to document"
          value={docMode}
          onChange={(e) => {
            const mode = e.target.value as DocMode
            setDocMode(mode)
            setForm((current) => ({ ...current, sale_id: null, purchase_id: null }))
          }}
          wrapperClassName="sm:col-span-2"
        >
          <option value="sale">Open customer invoice</option>
          <option value="purchase">Open supplier bill</option>
          <option value="none">No document (advance / other)</option>
        </Select>

        {docMode === 'sale' && (
          <Select
            label="Open invoice"
            value={form.sale_id ?? ''}
            error={errors.sale_id}
            onChange={(e) => applySale(docs.data?.sales.find((row) => row.id === e.target.value) ?? null)}
            wrapperClassName="sm:col-span-2"
          >
            <option value="">Select invoice</option>
            {(docs.data?.sales ?? []).map((sale) => (
              <option key={sale.id} value={sale.id}>
                {sale.invoice_number} · {sale.customer_name ?? 'Walk-in'} · due {formatCurrency(sale.balance)} ({formatDate(sale.sale_date)})
              </option>
            ))}
          </Select>
        )}

        {docMode === 'purchase' && (
          <Select
            label="Open purchase"
            value={form.purchase_id ?? ''}
            error={errors.purchase_id}
            onChange={(e) => applyPurchase(docs.data?.purchases.find((row) => row.id === e.target.value) ?? null)}
            wrapperClassName="sm:col-span-2"
          >
            <option value="">Select purchase</option>
            {(docs.data?.purchases ?? []).map((purchase) => (
              <option key={purchase.id} value={purchase.id}>
                {purchase.purchase_number} · {purchase.supplier_name} · due {formatCurrency(purchase.balance)} ({formatDate(purchase.purchase_date)})
              </option>
            ))}
          </Select>
        )}

        {docMode === 'none' && (
          <>
            <Select label="Direction" required value={form.direction} onChange={(e) => set('direction', e.target.value as PaymentDirection)}>
              <option value="in">Incoming</option>
              <option value="out">Outgoing</option>
            </Select>
            <Select label="Party type" required value={form.party_type} onChange={(e) => set('party_type', e.target.value as PartyType)}>
              <option value="customer">Customer</option>
              <option value="supplier">Supplier</option>
              <option value="employee">Employee</option>
              <option value="other">Other</option>
            </Select>
            {form.party_type === 'customer' && (
              <Select
                label="Customer"
                value={form.customer_id ?? ''}
                error={errors.customer_id}
                hint={selectedCustomerHint}
                onChange={(e) => set('customer_id', e.target.value || null)}
                wrapperClassName="sm:col-span-2"
              >
                <option value="">Select customer</option>
                {(customers.data?.data ?? []).map((customer) => (
                  <option key={customer.id} value={customer.id}>{customer.full_name}{customer.phone ? ` · ${customer.phone}` : ''}</option>
                ))}
              </Select>
            )}
            {form.party_type === 'supplier' && (
              <Select label="Supplier" required value={form.supplier_id ?? ''} error={errors.supplier_id} onChange={(e) => set('supplier_id', e.target.value || null)} wrapperClassName="sm:col-span-2">
                <option value="">Select supplier</option>
                {(suppliers.data ?? []).map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
                ))}
              </Select>
            )}
            {form.party_type === 'employee' && (
              <Select label="Employee" required value={form.employee_id ?? ''} error={errors.employee_id} onChange={(e) => set('employee_id', e.target.value || null)} wrapperClassName="sm:col-span-2">
                <option value="">Select employee</option>
                {(employees.data ?? []).map((employee) => (
                  <option key={employee.id} value={employee.id}>{employee.full_name} ({employee.employee_code})</option>
                ))}
              </Select>
            )}
            {(form.party_type === 'customer' || form.party_type === 'other') && (
              <Input label="Received from / paid to" value={form.received_from ?? ''} error={errors.received_from} onChange={(e) => set('received_from', e.target.value)} wrapperClassName="sm:col-span-2" />
            )}
          </>
        )}

        <Input
          label="Amount"
          required
          type="number"
          min={0.01}
          step="0.01"
          max={maxAmount ?? undefined}
          value={form.amount || ''}
          error={errors.amount}
          hint={maxAmount !== null ? `Outstanding balance ${formatCurrency(maxAmount)}` : undefined}
          onChange={(e) => set('amount', Number(e.target.value))}
        />
        <Input label="Payment date" required type="date" value={form.payment_date} error={errors.payment_date} onChange={(e) => set('payment_date', e.target.value)} />
        <Select label="Method" required value={form.method} error={errors.method} onChange={(e) => set('method', e.target.value as PaymentMethodCreate)}>
          {PAYMENT_METHODS_CREATE.map((method) => (
            <option key={method} value={method}>{method.replace(/_/g, ' ')}</option>
          ))}
        </Select>
        <Input
          label="Reference"
          value={form.reference ?? ''}
          error={errors.reference}
          hint="Required for card, UPI and bank transfer"
          onChange={(e) => set('reference', e.target.value)}
        />
        <Textarea label="Notes" value={form.notes ?? ''} onChange={(e) => set('notes', e.target.value)} wrapperClassName="sm:col-span-2" rows={2} />
      </form>
    </Modal>
  )
}

function blank(branchId: string): PaymentInput {
  return {
    branch_id: branchId,
    direction: 'in',
    party_type: 'customer',
    amount: 0,
    method: 'cash',
    payment_date: todayIso(),
    reference: '',
    notes: '',
    received_from: '',
    sale_id: null,
    purchase_id: null,
    customer_id: null,
    supplier_id: null,
    employee_id: null,
  }
}
