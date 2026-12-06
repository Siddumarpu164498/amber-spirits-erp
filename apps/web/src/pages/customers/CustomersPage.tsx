import { Pencil, Plus, Search, Trash2, UserRound, Wallet } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { FilterBar, SearchInput } from '@/components/data/Filters'
import { MiniStat, humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Badge, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam, useListQuery } from '@/hooks/useListQuery'
import { ApiError, errorMessage } from '@/lib/api'
import { formatCompactCurrency, formatCurrency, formatDate, formatDateTime, formatNumber } from '@/lib/format'
import { customerService } from '@/services/customer.service'
import type { Customer, CustomerDetail, CustomerInput, CustomerStatus } from '@/types/customers'

export function CustomersPage() {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const { branches, selectedBranchId } = useBranch()
  const [status, setStatus] = useState<CustomerStatus | ''>('')
  const [withBalance, setWithBalance] = useState(false)
  const list = useListQuery([status, withBalance])
  const branch = useBranchParam()

  const query = useMemo(
    () => ({
      ...list.params,
      status: status || undefined,
      with_balance: withBalance ? ('true' as const) : undefined,
    }),
    [list.params, status, withBalance],
  )

  const { data, loading, error, reload } = useAsync(() => customerService.list(query), [JSON.stringify(query)])
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Customer | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)

  const canCreate = can('customers.create')
  const canUpdate = can('customers.update')
  const canDelete = can('customers.delete')

  const remove = async (customer: Customer) => {
    const ok = await confirm({
      title: `Delete ${customer.full_name}?`,
      message: 'Customers with sales or payments cannot be deleted — mark them inactive instead.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await customerService.remove(customer.id)
      toast.success('Customer deleted')
      await reload()
    } catch (err) {
      toast.error('Could not delete customer', errorMessage(err))
    }
  }

  const deactivate = async (customer: Customer) => {
    const ok = await confirm({
      title: `Deactivate ${customer.full_name}?`,
      message: 'They will no longer appear in active customer searches.',
      confirmLabel: 'Deactivate',
      danger: true,
    })
    if (!ok) return
    try {
      await customerService.update(customer.id, {
        branch_id: customer.branch_id,
        full_name: customer.full_name,
        phone: customer.phone,
        email: customer.email,
        address: customer.address,
        date_of_birth: customer.date_of_birth,
        credit_limit: customer.credit_limit,
        notes: customer.notes,
        status: 'inactive',
      })
      toast.success('Customer deactivated')
      await reload()
    } catch (err) {
      toast.error('Could not update customer', errorMessage(err))
    }
  }

  const columns: Column<Customer>[] = [
    {
      key: 'full_name',
      header: 'Customer',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.full_name}</p>
          <p className="text-xs text-zinc-500">{row.phone ?? 'No phone'}</p>
        </div>
      ),
    },
    {
      key: 'branch_name',
      header: 'Branch',
      hideOnMobile: true,
    },
    {
      key: 'sales_count',
      header: 'Sales',
      align: 'right',
      hideOnMobile: true,
      render: (row) => formatNumber(row.sales_count),
    },
    {
      key: 'total_spent',
      header: 'Spent',
      align: 'right',
      render: (row) => formatCurrency(row.total_spent),
    },
    {
      key: 'outstanding',
      header: 'Outstanding',
      align: 'right',
      render: (row) => (row.outstanding > 0 ? formatCurrency(row.outstanding) : '—'),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <Badge tone={toneFor(row.status)}>{humanize(row.status)}</Badge>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {canUpdate && (
            <button
              type="button"
              className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/5"
              aria-label={`Edit ${row.full_name}`}
              onClick={() => { setEditing(row); setFormOpen(true) }}
            >
              <Pencil className="size-4" />
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              className="rounded-lg p-2 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"
              aria-label={`Delete ${row.full_name}`}
              onClick={() => void remove(row)}
            >
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
      ),
    },
  ]

  const totals = useMemo(() => {
    const rows = data?.data ?? []
    return {
      count: data?.pagination.total ?? 0,
      outstanding: rows.reduce((sum, row) => sum + row.outstanding, 0),
      spent: rows.reduce((sum, row) => sum + row.total_spent, 0),
    }
  }, [data])

  const exportColumns = [
    { key: 'full_name', header: 'Name' },
    { key: 'phone', header: 'Phone' },
    { key: 'email', header: 'Email' },
    { key: 'branch_name', header: 'Branch' },
    { key: 'status', header: 'Status' },
    { key: 'credit_limit', header: 'Credit limit', value: (row: Customer) => row.credit_limit },
    { key: 'sales_count', header: 'Sales', value: (row: Customer) => row.sales_count },
    { key: 'total_spent', header: 'Spent', value: (row: Customer) => row.total_spent, text: (row: Customer) => formatCurrency(row.total_spent) },
    { key: 'outstanding', header: 'Outstanding', value: (row: Customer) => row.outstanding, text: (row: Customer) => formatCurrency(row.outstanding) },
  ]

  return (
    <>
      <PageHeader
        title="Customers"
        description="Customer profiles, credit limits, purchase history and outstanding balances."
        actions={
          canCreate && (
            <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>
              Add customer
            </Button>
          )
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <MiniStat label="Customers" value={formatNumber(totals.count)} icon={<UserRound />} loading={loading && !data} />
        <MiniStat label="Spent (page)" value={formatCompactCurrency(totals.spent)} icon={<Search />} loading={loading && !data} tone="gold" />
        <MiniStat label="Outstanding (page)" value={formatCompactCurrency(totals.outstanding)} icon={<Wallet />} loading={loading && !data} tone="amber" />
      </div>

      <Card className="overflow-hidden p-0">
        <FilterBar
          actions={
            <>
            <ImportButton type="customers" title="customers" />
            <ExportMenu
              meta={{ title: 'Customers', filename: 'customers' }}
              columns={exportColumns}
              load={() =>
                customerService.listAll({
                  ...branch,
                  search: list.debouncedSearch || undefined,
                  status: status || undefined,
                  with_balance: withBalance ? 'true' : undefined,
                })
              }
              disabled={loading}
            />
            </>
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search name, phone or email" />
          <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as CustomerStatus | '')} className="sm:w-40">
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="blocked">Blocked</option>
          </Select>
          <label className="inline-flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300">
            <input
              type="checkbox"
              className="size-4 rounded border-zinc-300 accent-wine-600"
              checked={withBalance}
              onChange={(e) => setWithBalance(e.target.checked)}
            />
            With balance
          </label>
        </FilterBar>

        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(row) => row.id}
          loading={loading}
          error={error}
          onRetry={reload}
          onRowClick={(row) => setDetailId(row.id)}
          pagination={
            data
              ? {
                  page: data.pagination.page,
                  pageSize: data.pagination.pageSize,
                  total: data.pagination.total,
                  onChange: list.setPage,
                }
              : undefined
          }
          empty={{
            icon: <UserRound />,
            title: list.debouncedSearch || status || withBalance ? 'No customers match' : 'No customers yet',
            description: canCreate ? 'Add a customer to attach credit sales and history.' : undefined,
            action: canCreate && !list.debouncedSearch && !status && !withBalance && (
              <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>Add customer</Button>
            ),
          }}
        />
      </Card>

      <CustomerFormModal
        open={formOpen}
        customer={editing}
        branches={branches}
        defaultBranchId={selectedBranchId === ALL_BRANCHES ? branches[0]?.id ?? '' : selectedBranchId}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          setFormOpen(false)
          toast.success(editing ? 'Customer updated' : 'Customer created', saved.full_name)
          await reload()
        }}
      />

      <CustomerDetailModal
        customerId={detailId}
        canUpdate={canUpdate}
        canDelete={canDelete}
        onClose={() => setDetailId(null)}
        onEdit={(customer) => {
          setDetailId(null)
          setEditing(customer)
          setFormOpen(true)
        }}
        onDeactivate={(customer) => void deactivate(customer).then(() => setDetailId(null))}
        onDelete={(customer) => void remove(customer).then(() => setDetailId(null))}
      />
    </>
  )
}

function CustomerFormModal({
  open,
  customer,
  branches,
  defaultBranchId,
  onClose,
  onSaved,
}: {
  open: boolean
  customer: Customer | null
  branches: { id: string; name: string }[]
  defaultBranchId: string
  onClose: () => void
  onSaved: (customer: Customer) => void
}) {
  const blank = (): CustomerInput => ({
    branch_id: customer?.branch_id ?? defaultBranchId,
    full_name: customer?.full_name ?? '',
    phone: customer?.phone ?? '',
    email: customer?.email ?? '',
    address: customer?.address ?? '',
    date_of_birth: customer?.date_of_birth ?? '',
    credit_limit: customer?.credit_limit ?? 0,
    notes: customer?.notes ?? '',
    status: customer?.status ?? 'active',
  })
  const [form, setForm] = useState<CustomerInput>(blank)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) {
      setForm(blank())
      setErrors({})
      setFormError(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, customer, defaultBranchId])

  const set = <K extends keyof CustomerInput>(key: K, value: CustomerInput[K]) => setForm((current) => ({ ...current, [key]: value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!form.branch_id) next.branch_id = 'Select a branch'
    if (form.full_name.trim().length < 2) next.full_name = 'Name is required'
    if (form.phone && !/^[0-9+\-\s()]{6,20}$/.test(form.phone.trim())) next.phone = 'Enter a valid phone number'
    if (form.email && !/^\S+@\S+\.\S+$/.test(form.email)) next.email = 'Enter a valid email'
    setErrors(next)
    if (Object.keys(next).length) return

    setSaving(true)
    setFormError(null)
    const body: CustomerInput = {
      ...form,
      phone: form.phone?.trim() || null,
      email: form.email?.trim() || null,
      address: form.address?.trim() || null,
      date_of_birth: form.date_of_birth || null,
      notes: form.notes?.trim() || null,
      credit_limit: Number(form.credit_limit) || 0,
    }
    try {
      const saved = customer ? await customerService.update(customer.id, body) : await customerService.create(body)
      onSaved(saved)
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields)
      setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={customer ? 'Edit customer' : 'Add customer'}
      locked={saving}
      size="lg"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button form="customer-form" type="submit" loading={saving}>{customer ? 'Save changes' : 'Create customer'}</Button>
        </div>
      }
    >
      <form id="customer-form" onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        {formError && <p className="sm:col-span-2 text-sm text-red-600">{formError}</p>}
        <Select label="Branch" required value={form.branch_id} onChange={(e) => set('branch_id', e.target.value)} error={errors.branch_id}>
          {branches.map((branch) => (
            <option key={branch.id} value={branch.id}>{branch.name}</option>
          ))}
        </Select>
        <Select label="Status" value={form.status ?? 'active'} onChange={(e) => set('status', e.target.value as CustomerStatus)}>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
          <option value="blocked">Blocked</option>
        </Select>
        <Input label="Full name" required value={form.full_name} onChange={(e) => set('full_name', e.target.value)} error={errors.full_name} wrapperClassName="sm:col-span-2" />
        <Input label="Phone" value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} error={errors.phone} />
        <Input label="Email" type="email" value={form.email ?? ''} onChange={(e) => set('email', e.target.value)} error={errors.email} />
        <Input label="Date of birth" type="date" value={form.date_of_birth ?? ''} onChange={(e) => set('date_of_birth', e.target.value)} />
        <Input label="Credit limit" type="number" min={0} step="1" value={form.credit_limit ?? 0} onChange={(e) => set('credit_limit', Number(e.target.value) || 0)} error={errors.credit_limit} />
        <Textarea label="Address" value={form.address ?? ''} onChange={(e) => set('address', e.target.value)} wrapperClassName="sm:col-span-2" rows={2} />
        <Textarea label="Notes" value={form.notes ?? ''} onChange={(e) => set('notes', e.target.value)} wrapperClassName="sm:col-span-2" rows={2} />
      </form>
    </Modal>
  )
}

function CustomerDetailModal({
  customerId,
  canUpdate,
  canDelete,
  onClose,
  onEdit,
  onDeactivate,
  onDelete,
}: {
  customerId: string | null
  canUpdate: boolean
  canDelete: boolean
  onClose: () => void
  onEdit: (customer: Customer) => void
  onDeactivate: (customer: Customer) => void
  onDelete: (customer: Customer) => void
}) {
  const [detail, setDetail] = useState<CustomerDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<unknown>(null)

  useEffect(() => {
    if (!customerId) {
      setDetail(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setError(null)
    void customerService
      .get(customerId)
      .then((row) => {
        if (!cancelled) setDetail(row)
      })
      .catch((err) => {
        if (!cancelled) setError(err)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [customerId])

  return (
    <Modal
      open={!!customerId}
      onClose={onClose}
      title={detail?.full_name ?? 'Customer'}
      description={detail ? detail.branch_name : undefined}
      size="lg"
      footer={
        detail && (
          <div className="flex flex-wrap justify-end gap-2">
            {canUpdate && (
              <Button variant="outline" icon={<Pencil className="size-4" />} onClick={() => onEdit(detail)}>Edit</Button>
            )}
            {canUpdate && detail.status === 'active' && (
              <Button variant="outline" onClick={() => onDeactivate(detail)}>Deactivate</Button>
            )}
            {canDelete && (
              <Button variant="danger" icon={<Trash2 className="size-4" />} onClick={() => onDelete(detail)}>Delete</Button>
            )}
          </div>
        )
      }
    >
      {loading && !detail ? (
        <div className="space-y-3">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : error && !detail ? (
        <ErrorState message={errorMessage(error)} />
      ) : detail ? (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2">
            <Badge tone={toneFor(detail.status)}>{humanize(detail.status)}</Badge>
            {detail.outstanding > 0 && <Badge tone="warning">Outstanding {formatCurrency(detail.outstanding)}</Badge>}
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-zinc-500">Phone</dt><dd>{detail.phone ?? '—'}</dd></div>
            <div><dt className="text-xs text-zinc-500">Email</dt><dd>{detail.email ?? '—'}</dd></div>
            <div><dt className="text-xs text-zinc-500">Credit limit</dt><dd>{formatCurrency(detail.credit_limit)}</dd></div>
            <div><dt className="text-xs text-zinc-500">Sales</dt><dd>{formatNumber(detail.sales_count)}</dd></div>
            <div><dt className="text-xs text-zinc-500">Total spent</dt><dd>{formatCurrency(detail.total_spent)}</dd></div>
            <div><dt className="text-xs text-zinc-500">Last purchase</dt><dd>{detail.last_purchase_at ? formatDateTime(detail.last_purchase_at) : '—'}</dd></div>
            <div className="sm:col-span-3"><dt className="text-xs text-zinc-500">Address</dt><dd>{detail.address ?? '—'}</dd></div>
            {detail.notes && <div className="sm:col-span-3"><dt className="text-xs text-zinc-500">Notes</dt><dd>{detail.notes}</dd></div>}
          </dl>

          <section>
            <h3 className="mb-2 text-sm font-semibold">Purchase history</h3>
            {!detail.sales.length ? (
              <p className="text-sm text-zinc-500">No sales yet.</p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-white/5">
                {detail.sales.map((sale) => (
                  <li key={sale.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <div>
                      <p className="font-medium">{sale.invoice_number}</p>
                      <p className="text-xs text-zinc-500">{formatDate(sale.sale_date)} · {humanize(sale.status)} · {humanize(sale.payment_status)}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-medium">{formatCurrency(sale.total_amount - sale.refunded_amount)}</p>
                      {sale.total_amount - sale.refunded_amount - sale.paid_amount > 0 && (
                        <p className="text-xs text-amber-600">Due {formatCurrency(sale.total_amount - sale.refunded_amount - sale.paid_amount)}</p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </Modal>
  )
}
