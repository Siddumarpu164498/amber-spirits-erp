import {
  ClipboardList,
  PackageCheck,
  Plus,
  Receipt,
  Wallet,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DataTable, type Column } from '@/components/data/DataTable'
import { DateRangeFilter, FilterBar, SearchInput, describeRange, rangeParams, type DateRangeValue } from '@/components/data/Filters'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { MiniStat, humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Feedback'
import { Select } from '@/components/ui/Field'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import type { ExportColumn } from '@/lib/export'
import { formatCompactCurrency, formatDate, formatNumber } from '@/lib/format'
import { purchaseService } from '@/services/purchase.service'
import { supplierService } from '@/services/supplier.service'
import type { PurchaseDetail, PurchaseListItem, PurchasePaymentStatus, PurchaseStatus } from '@/types/purchases'
import { money } from './money'
import { PurchaseDetailModal } from './PurchaseDetailModal'
import { PurchaseFormModal } from './PurchaseFormModal'

const STATUS_OPTIONS: { value: '' | PurchaseStatus | 'pending'; label: string }[] = [
  { value: '', label: 'All statuses' },
  { value: 'pending', label: 'Open (ordered / partial)' },
  { value: 'draft', label: 'Draft' },
  { value: 'ordered', label: 'Ordered' },
  { value: 'partially_received', label: 'Partially received' },
  { value: 'received', label: 'Received' },
  { value: 'cancelled', label: 'Cancelled' },
]

export function PurchasesPage() {
  const { can } = useAuth()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const deepId = params.get('id')

  const [status, setStatus] = useState<'' | PurchaseStatus | 'pending'>('pending')
  const [paymentStatus, setPaymentStatus] = useState<'' | PurchasePaymentStatus>('')
  const [supplierId, setSupplierId] = useState('')
  const [dateRange, setDateRange] = useState<DateRangeValue>({ range: 'this_month' })

  const listQuery = useListQuery([status, paymentStatus, supplierId, dateRange.range, dateRange.from, dateRange.to])

  const suppliers = useAsync(
    () => supplierService.options(listQuery.branch.branch_id),
    [listQuery.branch.branch_id],
  )

  const list = useAsync(
    () =>
      purchaseService.list({
        ...listQuery.params,
        status: status || undefined,
        payment_status: paymentStatus || undefined,
        supplier_id: supplierId || undefined,
        ...rangeParams(dateRange),
      }),
    [listQuery.params, status, paymentStatus, supplierId, dateRange.range, dateRange.from, dateRange.to],
  )

  const [detail, setDetail] = useState<PurchaseDetail | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<PurchaseDetail | null>(null)
  const [deepLoading, setDeepLoading] = useState(false)

  const canCreate = can('purchases.create')

  useEffect(() => {
    if (!deepId) return
    let cancelled = false
    setDeepLoading(true)
    void purchaseService
      .get(deepId)
      .then((row) => {
        if (cancelled) return
        setDetail(row)
        setDetailOpen(true)
      })
      .catch((err) => {
        if (!cancelled) toast.error('Purchase not found', errorMessage(err))
      })
      .finally(() => {
        if (!cancelled) setDeepLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [deepId]) // eslint-disable-line react-hooks/exhaustive-deps

  const openDetail = async (row: PurchaseListItem) => {
    try {
      const full = await purchaseService.get(row.id)
      setDetail(full)
      setDetailOpen(true)
      setParams((prev) => {
        const next = new URLSearchParams(prev)
        next.set('id', row.id)
        return next
      }, { replace: true })
    } catch (err) {
      toast.error('Could not open purchase', errorMessage(err))
    }
  }

  const closeDetail = () => {
    setDetailOpen(false)
    setDetail(null)
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('id')
      return next
    }, { replace: true })
  }

  const summary = list.data?.summary
  const rows = list.data?.data
  const pagination = list.data?.pagination

  const columns: Column<PurchaseListItem>[] = useMemo(
    () => [
      {
        key: 'purchase_number',
        header: 'Purchase',
        render: (row) => (
          <div>
            <p className="font-medium text-zinc-900 dark:text-white">{row.purchase_number}</p>
            <p className="text-xs text-zinc-500">{formatDate(row.purchase_date)}</p>
          </div>
        ),
      },
      {
        key: 'supplier_name',
        header: 'Supplier',
        render: (row) => (
          <div>
            <p>{row.supplier_name}</p>
            {row.supplier_invoice && <p className="text-xs text-zinc-500">Inv {row.supplier_invoice}</p>}
          </div>
        ),
      },
      {
        key: 'branch_name',
        header: 'Branch',
        hideOnMobile: true,
        render: (row) => (
          <span>
            {row.branch_name} <span className="text-xs text-zinc-400">({row.branch_code})</span>
          </span>
        ),
      },
      {
        key: 'status',
        header: 'Status',
        render: (row) => (
          <div className="flex flex-col gap-1">
            <Badge tone={toneFor(row.status)}>{humanize(row.status)}</Badge>
            {row.pending_receipts > 0 && (
              <span className="text-[11px] text-amber-700 dark:text-amber-300">{row.pending_receipts} to verify</span>
            )}
          </div>
        ),
      },
      {
        key: 'qty',
        header: 'Received',
        hideOnMobile: true,
        align: 'right',
        render: (row) => (
          <span className="tabular-nums">
            {row.received_quantity}/{row.ordered_quantity}
          </span>
        ),
      },
      {
        key: 'total_amount',
        header: 'Total',
        align: 'right',
        render: (row) => <span className="tabular-nums font-medium">{money(row.total_amount)}</span>,
      },
      {
        key: 'balance_due',
        header: 'Balance',
        align: 'right',
        render: (row) => (
          <div className="text-right">
            <p className="tabular-nums">{money(row.balance_due)}</p>
            <Badge tone={toneFor(row.payment_status)} className="mt-1">
              {humanize(row.payment_status)}
            </Badge>
          </div>
        ),
      },
    ],
    [],
  )

  const exportColumns: ExportColumn<PurchaseListItem>[] = [
    { key: 'purchase_number', header: 'Purchase #' },
    { key: 'purchase_date', header: 'Date', text: (r) => formatDate(r.purchase_date) },
    { key: 'supplier_name', header: 'Supplier' },
    { key: 'branch_name', header: 'Branch' },
    { key: 'status', header: 'Status', text: (r) => humanize(r.status) },
    { key: 'payment_status', header: 'Payment', text: (r) => humanize(r.payment_status) },
    { key: 'total_amount', header: 'Total', value: (r) => r.total_amount, text: (r) => money(r.total_amount), align: 'right' },
    { key: 'paid_amount', header: 'Paid', value: (r) => r.paid_amount, text: (r) => money(r.paid_amount), align: 'right' },
    { key: 'balance_due', header: 'Balance', value: (r) => r.balance_due, text: (r) => money(r.balance_due), align: 'right' },
  ]

  return (
    <>
      <PageHeader
        title="Purchases"
        description="Purchase orders, goods receipts and supplier payments. Stock increases only after a delivery is verified."
        actions={
          <div className="flex flex-wrap gap-2">
            <ImportButton type="purchases" title="purchases" />
            <ExportMenu
              meta={{
                title: 'Purchases',
                subtitle: describeRange(dateRange),
                filename: `purchases-${dateRange.range}`,
              }}
              columns={exportColumns}
              load={async () => {
                const base = {
                  ...listQuery.params,
                  pageSize: 100,
                  status: status || undefined,
                  payment_status: paymentStatus || undefined,
                  supplier_id: supplierId || undefined,
                  ...rangeParams(dateRange),
                }
                const first = await purchaseService.list({ ...base, page: 1 })
                const all = [...first.data]
                const pages = Math.ceil(first.pagination.total / 100)
                for (let page = 2; page <= pages; page += 1) {
                  const next = await purchaseService.list({ ...base, page })
                  all.push(...next.data)
                }
                return all
              }}
              disabled={list.loading}
            />
            {canCreate && (
              <Button
                icon={<Plus className="size-4" />}
                onClick={() => {
                  setEditing(null)
                  setFormOpen(true)
                }}
              >
                New purchase
              </Button>
            )}
          </div>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniStat
          label="Open orders"
          value={formatNumber(summary?.pending_count)}
          icon={<ClipboardList />}
          tone="amber"
          loading={list.loading && !list.data}
          active={status === 'pending'}
          onClick={() => setStatus((s) => (s === 'pending' ? '' : 'pending'))}
        />
        <MiniStat
          label="Awaiting verification"
          value={formatNumber(summary?.awaiting_verification)}
          icon={<PackageCheck />}
          tone="gold"
          loading={list.loading && !list.data}
          hint="Stock not yet added"
        />
        <MiniStat
          label="Received (period)"
          value={formatNumber(summary?.received_count)}
          icon={<Receipt />}
          tone="emerald"
          loading={list.loading && !list.data}
          active={status === 'received'}
          onClick={() => setStatus((s) => (s === 'received' ? '' : 'received'))}
        />
        <MiniStat
          label="Outstanding"
          value={formatCompactCurrency(summary?.outstanding)}
          icon={<Wallet />}
          tone="wine"
          loading={list.loading && !list.data}
          hint={summary ? `Value ${formatCompactCurrency(summary.total_value)}` : undefined}
        />
      </div>

      <Card className="overflow-hidden p-0">
        <FilterBar
          actions={
            deepLoading ? <span className="text-xs text-zinc-500">Opening purchase…</span> : undefined
          }
        >
          <SearchInput
            value={listQuery.search}
            onChange={listQuery.setSearch}
            placeholder="Search PO #, invoice or supplier"
          />
          <Select
            aria-label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
            wrapperClassName="sm:w-48"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value || 'all'} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Payment status"
            value={paymentStatus}
            onChange={(e) => setPaymentStatus(e.target.value as typeof paymentStatus)}
            wrapperClassName="sm:w-40"
          >
            <option value="">All payments</option>
            <option value="unpaid">Unpaid</option>
            <option value="partial">Partial</option>
            <option value="paid">Paid</option>
          </Select>
          <Select
            aria-label="Supplier"
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            wrapperClassName="sm:w-52"
          >
            <option value="">All suppliers</option>
            {(suppliers.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <DateRangeFilter value={dateRange} onChange={setDateRange} />
        </FilterBar>

        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          onRowClick={(row) => void openDetail(row)}
          empty={{
            icon: <ClipboardList />,
            title: listQuery.debouncedSearch || status || paymentStatus || supplierId ? 'No purchases match your filters' : 'No purchases yet',
            description: canCreate ? 'Create a purchase order to start receiving stock from suppliers.' : 'Purchases for your branches will appear here.',
            action:
              canCreate && !listQuery.debouncedSearch && !status && !paymentStatus && !supplierId ? (
                <Button
                  icon={<Plus className="size-4" />}
                  onClick={() => {
                    setEditing(null)
                    setFormOpen(true)
                  }}
                >
                  New purchase
                </Button>
              ) : undefined,
          }}
          pagination={
            pagination
              ? {
                  page: pagination.page,
                  pageSize: pagination.pageSize,
                  total: pagination.total,
                  onChange: listQuery.setPage,
                }
              : undefined
          }
        />
      </Card>

      <PurchaseFormModal
        open={formOpen}
        purchase={editing}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          setFormOpen(false)
          toast.success(editing ? 'Purchase updated' : 'Purchase created', saved.purchase_number)
          await list.reload()
          setDetail(saved)
          setDetailOpen(true)
          setParams((prev) => {
            const next = new URLSearchParams(prev)
            next.set('id', saved.id)
            return next
          }, { replace: true })
        }}
      />

      <PurchaseDetailModal
        open={detailOpen}
        purchase={detail}
        onClose={closeDetail}
        onChanged={async (updated) => {
          setDetail(updated)
          await list.reload()
        }}
        onEdit={(row) => {
          setDetailOpen(false)
          setEditing(row)
          setFormOpen(true)
        }}
      />
    </>
  )
}
