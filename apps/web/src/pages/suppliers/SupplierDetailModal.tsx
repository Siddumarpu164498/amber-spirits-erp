import { Pencil, Power, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { DocumentsPanel } from '@/components/data/DocumentsPanel'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Badge, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { Tabs } from '@/components/ui/Misc'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { getPage } from '@/lib/api'
import { purchaseService } from '@/services/purchase.service'
import { supplierService } from '@/services/supplier.service'
import type { SupplierDetail } from '@/types/purchases'
import { money } from '../purchases/money'

type TabId = 'ledger' | 'purchases' | 'payments' | 'products' | 'attachments'

interface SupplierPaymentRow {
  id: string
  amount: number
  method: string
  reference: string | null
  payment_date: string
  status: string
  branch_name: string
  purchase_number: string | null
  direction: string
}

export function SupplierDetailModal({
  open,
  supplier,
  onClose,
  onChanged,
  onEdit,
  onDeleted,
}: {
  open: boolean
  supplier: SupplierDetail | null
  onClose: () => void
  onChanged: (supplier: SupplierDetail) => void
  onEdit: (supplier: SupplierDetail) => void
  onDeleted: () => void
}) {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const branch = useBranchParam()
  const [tab, setTab] = useState<TabId>('ledger')

  useEffect(() => {
    if (open) setTab('ledger')
  }, [open, supplier?.id])

  const ledger = useAsync(
    () => supplierService.ledger(supplier!.id, branch.branch_id),
    [supplier?.id, branch.branch_id],
    open && !!supplier,
  )

  const purchases = useAsync(
    () =>
      purchaseService.list({
        supplier_id: supplier!.id,
        pageSize: 50,
        ...branch,
      }),
    [supplier?.id, branch.branch_id],
    open && !!supplier && tab === 'purchases',
  )

  const payments = useAsync(
    () =>
      getPage<SupplierPaymentRow>('/payments', {
        supplier_id: supplier!.id,
        party_type: 'supplier',
        pageSize: 50,
        range: 'this_year',
        ...branch,
      }),
    [supplier?.id, branch.branch_id],
    open && !!supplier && tab === 'payments',
  )

  if (!supplier) return null

  const canManage =
    can('suppliers.update') && (supplier.branch_id ? true : session.isCompanyWide)
  const canDelete =
    can('suppliers.delete') && (supplier.branch_id ? true : session.isCompanyWide)

  const toggleStatus = async () => {
    const next = supplier.status === 'active' ? 'inactive' : 'active'
    const ok = await confirm({
      title: `${next === 'active' ? 'Activate' : 'Deactivate'} ${supplier.name}?`,
      message:
        next === 'active'
          ? 'This supplier can be selected on new purchases again.'
          : 'Historical purchases stay. The supplier will no longer appear for new orders.',
      confirmLabel: next === 'active' ? 'Activate' : 'Deactivate',
      danger: next === 'inactive',
    })
    if (!ok) return
    try {
      const updated = await supplierService.update(supplier.id, {
        branch_id: supplier.branch_id,
        name: supplier.name,
        contact_person: supplier.contact_person,
        phone: supplier.phone,
        email: supplier.email,
        address: supplier.address,
        city: supplier.city,
        state: supplier.state,
        tax_number: supplier.tax_number,
        license_number: supplier.license_number,
        payment_terms_days: supplier.payment_terms_days,
        opening_balance: supplier.opening_balance,
        notes: supplier.notes,
        status: next,
      })
      toast.success(`${supplier.name} is now ${next}`)
      onChanged(updated)
    } catch (err) {
      toast.error('Could not update status', errorMessage(err))
    }
  }

  const remove = async () => {
    const ok = await confirm({
      title: `Delete ${supplier.name}?`,
      message: 'Suppliers with purchases, payments or cheques cannot be deleted — deactivate them instead.',
      confirmLabel: 'Delete supplier',
      danger: true,
    })
    if (!ok) return
    try {
      await supplierService.remove(supplier.id)
      toast.success('Supplier deleted')
      onDeleted()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={supplier.name}
      description={
        supplier.branch_id
          ? `${supplier.branch_name ?? 'Branch supplier'}`
          : 'Company-wide supplier'
      }
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {canManage && (
              <Button size="sm" variant="outline" icon={<Pencil className="size-3.5" />} onClick={() => onEdit(supplier)}>
                Edit
              </Button>
            )}
            {canManage && (
              <Button size="sm" variant="outline" icon={<Power className="size-3.5" />} onClick={() => void toggleStatus()}>
                {supplier.status === 'active' ? 'Deactivate' : 'Activate'}
              </Button>
            )}
            {canDelete && (
              <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => void remove()}>
                Delete
              </Button>
            )}
          </div>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={toneFor(supplier.status)} dot>
          {humanize(supplier.status)}
        </Badge>
        {supplier.tax_number && <Badge tone="neutral">GSTIN {supplier.tax_number}</Badge>}
        {supplier.payment_terms_days != null && (
          <Badge tone="info">{supplier.payment_terms_days} day terms</Badge>
        )}
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          supplier.balance < 0
            ? { label: 'Advance paid', value: money(-supplier.balance) }
            : { label: 'Balance owed', value: money(supplier.balance) },
          { label: 'Goods received', value: money(supplier.received_total) },
          { label: 'Paid', value: money(supplier.paid_total) },
          { label: 'Open orders', value: String(supplier.open_orders) },
        ].map((stat) => (
          <div key={stat.label} className="rounded-xl bg-zinc-50 px-3 py-2 dark:bg-white/[0.03]">
            <p className="text-[11px] tracking-wide text-zinc-500 uppercase">{stat.label}</p>
            <p className="mt-0.5 text-sm font-semibold text-zinc-900 dark:text-white">{stat.value}</p>
          </div>
        ))}
      </div>

      <dl className="mb-5 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-zinc-500">Contact</dt>
          <dd className="text-zinc-800 dark:text-zinc-100">
            {[supplier.contact_person, supplier.phone, supplier.email].filter(Boolean).join(' · ') || '—'}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-zinc-500">Address</dt>
          <dd className="text-zinc-800 dark:text-zinc-100">
            {[supplier.address, supplier.city, supplier.state].filter(Boolean).join(', ') || '—'}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-zinc-500">Last purchase</dt>
          <dd>{supplier.last_purchase_date ? formatDate(supplier.last_purchase_date) : '—'}</dd>
        </div>
        <div>
          <dt className="text-xs text-zinc-500">Opening balance</dt>
          <dd className="tabular-nums">{money(supplier.opening_balance)}</dd>
        </div>
      </dl>

      <Tabs
        tabs={[
          { id: 'ledger', label: 'Ledger' },
          { id: 'purchases', label: 'Purchases' },
          { id: 'payments', label: 'Payments' },
          { id: 'products', label: `Products (${supplier.products.length})` },
          { id: 'attachments', label: 'Attachments' },
        ]}
        active={tab}
        onChange={(id) => setTab(id as TabId)}
      />

      <div className="mt-4">
        {tab === 'ledger' && (
          <>
            {ledger.error && !ledger.data ? (
              <ErrorState message={errorMessage(ledger.error)} onRetry={ledger.reload} />
            ) : ledger.loading && !ledger.data ? (
              <div className="space-y-2">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-zinc-100 dark:border-white/5">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 bg-zinc-50/70 text-left text-xs text-zinc-500 uppercase dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Type</th>
                      <th className="px-3 py-2">Reference</th>
                      <th className="px-3 py-2 text-right">Debit</th>
                      <th className="px-3 py-2 text-right">Credit</th>
                      <th className="px-3 py-2 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-zinc-50 dark:border-white/5">
                      <td className="px-3 py-2 text-zinc-500" colSpan={3}>
                        Opening balance
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums" colSpan={2} />
                      <td className="px-3 py-2 text-right font-medium tabular-nums">
                        {money(ledger.data?.opening_balance)}
                      </td>
                    </tr>
                    {(ledger.data?.entries ?? []).map((entry) => (
                      <tr key={`${entry.entry_type}-${entry.source_id}-${entry.entry_date}`} className="border-b border-zinc-50 dark:border-white/5">
                        <td className="px-3 py-2">{formatDate(entry.entry_date)}</td>
                        <td className="px-3 py-2">
                          <Badge tone={entry.entry_type === 'purchase' ? 'warning' : 'success'}>{humanize(entry.entry_type)}</Badge>
                        </td>
                        <td className="px-3 py-2">
                          <p className="font-medium">{entry.reference}</p>
                          <p className="text-xs text-zinc-500">
                            {entry.branch_name}
                            {entry.description ? ` · ${entry.description}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{entry.debit ? money(entry.debit) : '—'}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{entry.credit ? money(entry.credit) : '—'}</td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">{money(entry.balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-zinc-50/70 dark:bg-white/[0.02]">
                      <td className="px-3 py-2 font-medium" colSpan={5}>
                        Closing balance
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{money(ledger.data?.closing_balance)}</td>
                    </tr>
                  </tfoot>
                </table>
                {!ledger.data?.entries.length && (
                  <p className="px-3 py-4 text-sm text-zinc-500">No ledger movements yet.</p>
                )}
              </div>
            )}
          </>
        )}

        {tab === 'purchases' && (
          <>
            {purchases.error && !purchases.data ? (
              <ErrorState message={errorMessage(purchases.error)} onRetry={purchases.reload} />
            ) : purchases.loading && !purchases.data ? (
              <Skeleton className="h-24 w-full" />
            ) : !purchases.data?.data.length ? (
              <p className="text-sm text-zinc-500">No purchases from this supplier in the current branch scope.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-zinc-100 dark:border-white/5">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 bg-zinc-50/70 text-left text-xs text-zinc-500 uppercase dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-3 py-2">Purchase</th>
                      <th className="px-3 py-2">Branch</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Total</th>
                      <th className="px-3 py-2 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchases.data.data.map((row) => (
                      <tr key={row.id} className="border-b border-zinc-50 dark:border-white/5">
                        <td className="px-3 py-2">
                          <p className="font-medium">{row.purchase_number}</p>
                          <p className="text-xs text-zinc-500">{formatDate(row.purchase_date)}</p>
                        </td>
                        <td className="px-3 py-2">{row.branch_name}</td>
                        <td className="px-3 py-2">
                          <Badge tone={toneFor(row.status)}>{humanize(row.status)}</Badge>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(row.total_amount)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(row.balance_due)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {tab === 'payments' && (
          <>
            {payments.error && !payments.data ? (
              <ErrorState message={errorMessage(payments.error)} onRetry={payments.reload} />
            ) : payments.loading && !payments.data ? (
              <Skeleton className="h-24 w-full" />
            ) : !payments.data?.data.length ? (
              <p className="text-sm text-zinc-500">No supplier payments this year in the current branch scope.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-zinc-100 dark:border-white/5">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 bg-zinc-50/70 text-left text-xs text-zinc-500 uppercase dark:border-white/5 dark:bg-white/[0.02]">
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Method</th>
                      <th className="px-3 py-2">Purchase</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.data.data.map((row) => (
                      <tr key={row.id} className="border-b border-zinc-50 dark:border-white/5">
                        <td className="px-3 py-2">{formatDate(row.payment_date)}</td>
                        <td className="px-3 py-2">
                          {humanize(row.method)}
                          {row.reference ? <span className="block text-xs text-zinc-500">{row.reference}</span> : null}
                        </td>
                        <td className="px-3 py-2">{row.purchase_number ?? '—'}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(row.amount)}</td>
                        <td className="px-3 py-2">
                          <Badge tone={toneFor(row.status)}>{humanize(row.status)}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {tab === 'products' && (
          !supplier.products.length ? (
            <p className="text-sm text-zinc-500">No products linked or purchased from this supplier yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-zinc-100 dark:border-white/5">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-100 bg-zinc-50/70 text-left text-xs text-zinc-500 uppercase dark:border-white/5 dark:bg-white/[0.02]">
                    <th className="px-3 py-2">Product</th>
                    <th className="px-3 py-2">Listed</th>
                    <th className="px-3 py-2 text-right">Cost</th>
                    <th className="px-3 py-2">Last purchased</th>
                  </tr>
                </thead>
                <tbody>
                  {supplier.products.map((p) => (
                    <tr key={p.id} className="border-b border-zinc-50 dark:border-white/5">
                      <td className="px-3 py-2">
                        <p className="font-medium">{p.name}</p>
                        <p className="text-xs text-zinc-500">
                          {p.sku}
                          {p.volume_ml ? ` · ${p.volume_ml} ml` : ''}
                        </p>
                      </td>
                      <td className="px-3 py-2">{p.listed ? 'Yes' : 'From purchases'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(p.cost_price)}</td>
                      <td className="px-3 py-2">{p.last_purchased ? formatDate(p.last_purchased) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'attachments' && (
          <DocumentsPanel entityType="supplier" entityId={supplier.id} canEdit={canManage} docType="other" />
        )}
      </div>
    </Modal>
  )
}
