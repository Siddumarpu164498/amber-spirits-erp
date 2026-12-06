import { ArrowDownLeft, ArrowUpRight, MoreVertical, Plus, Printer, Wallet } from 'lucide-react'
import { useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { DateRangeFilter, describeRange, FilterBar, rangeParams, SearchInput, type DateRangeValue } from '@/components/data/Filters'
import { humanize, MiniStat, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Select, Textarea } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import type { ExportColumn } from '@/lib/export'
import { formatCurrency, formatDate } from '@/lib/format'
import { financeService } from '@/services/finance.service'
import type { Payment, PaymentDirection, PaymentMethod, PaymentStatus } from '@/types/finance'
import { PAYMENT_METHODS } from '@/types/finance'
import { printReceipt } from '../finance/financeShared'
import { PaymentFormModal } from './PaymentFormModal'

export function PaymentsPage() {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const { branches, selectedBranchId, selectedBranch, allLabel } = useBranch()
  const [range, setRange] = useState<DateRangeValue>({ range: 'last_30_days' })
  const [direction, setDirection] = useState<PaymentDirection | ''>('')
  const [method, setMethod] = useState<PaymentMethod | ''>('')
  const [status, setStatus] = useState<PaymentStatus | ''>('')
  const list = useListQuery([range.range, range.from, range.to, direction, method, status])
  const [formOpen, setFormOpen] = useState(false)
  const [voidTarget, setVoidTarget] = useState<Payment | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [voiding, setVoiding] = useState(false)

  const query = useAsync(
    () =>
      financeService.listPayments({
        ...list.params,
        ...rangeParams(range),
        direction: direction || undefined,
        method: method || undefined,
        status: status || undefined,
      }),
    [list.params.page, list.params.search, list.params.branch_id, range.range, range.from, range.to, direction, method, status],
  )

  const scopeLabel = selectedBranchId === ALL_BRANCHES ? allLabel : (selectedBranch?.name ?? 'Branch')
  const canCreate = can('payments.create')
  const canUpdate = can('payments.update')

  const partyLabel = (row: Payment) =>
    row.customer_name || row.supplier_name || row.employee_name || row.invoice_number || row.purchase_number || '—'

  const columns: Column<Payment>[] = [
    {
      key: 'payment_date',
      header: 'Date',
      render: (row) => formatDate(row.payment_date),
    },
    {
      key: 'direction',
      header: 'Flow',
      render: (row) => (
        <Badge tone={row.direction === 'in' ? 'success' : 'warning'} dot>
          {row.direction === 'in' ? 'In' : 'Out'}
        </Badge>
      ),
    },
    {
      key: 'party',
      header: 'Party / document',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{partyLabel(row)}</p>
          <p className="text-xs text-zinc-500">
            {[row.invoice_number, row.purchase_number, row.receipt_number, row.branch_name].filter(Boolean).join(' · ')}
          </p>
        </div>
      ),
    },
    {
      key: 'method',
      header: 'Method',
      hideOnMobile: true,
      render: (row) => <span className="capitalize">{row.method.replace(/_/g, ' ')}</span>,
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (row) => formatCurrency(row.amount),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <Badge tone={toneFor(row.status)} dot>{humanize(row.status)}</Badge>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) =>
        canUpdate ? (
          <Dropdown
            className="w-52"
            trigger={({ toggle }) => (
              <button type="button" onClick={toggle} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5" aria-label="Payment actions">
                <MoreVertical className="size-4" />
              </button>
            )}
          >
            {(close) => (
              <div className="py-1.5">
                {row.status === 'completed' && !row.receipt_id && (
                  <MenuItem icon={<Printer />} onClick={() => { close(); void issueReceipt(row) }}>Generate receipt</MenuItem>
                )}
                {row.receipt_id && (
                  <MenuItem icon={<Printer />} onClick={() => { close(); void printExisting(row.receipt_id!) }}>Print receipt</MenuItem>
                )}
                {row.status === 'completed' && !row.cheque_id && (
                  <MenuItem danger onClick={() => { close(); setVoidTarget(row); setVoidReason('') }}>Void payment</MenuItem>
                )}
              </div>
            )}
          </Dropdown>
        ) : null,
    },
  ]

  const exportColumns: ExportColumn<Payment>[] = [
    { key: 'payment_date', header: 'Date', text: (row) => formatDate(row.payment_date) },
    { key: 'direction', header: 'Direction' },
    { key: 'party', header: 'Party', value: partyLabel, text: partyLabel },
    { key: 'method', header: 'Method' },
    { key: 'reference', header: 'Reference' },
    { key: 'amount', header: 'Amount', value: (row) => row.amount, text: (row) => formatCurrency(row.amount), align: 'right' },
    { key: 'status', header: 'Status' },
    { key: 'branch_name', header: 'Branch' },
    { key: 'receipt_number', header: 'Receipt' },
  ]

  const issueReceipt = async (row: Payment) => {
    try {
      const receipt = await financeService.issueReceipt(row.id)
      toast.success('Receipt issued', receipt.receipt_number)
      await query.reload()
      const detail = await financeService.getReceipt(receipt.id)
      printReceipt(detail)
    } catch (err) {
      toast.error('Could not issue receipt', errorMessage(err))
    }
  }

  const printExisting = async (receiptId: string) => {
    try {
      printReceipt(await financeService.getReceipt(receiptId))
    } catch (err) {
      toast.error('Could not load receipt', errorMessage(err))
    }
  }

  const submitVoid = async () => {
    if (!voidTarget) return
    if (voidReason.trim().length < 5) {
      toast.error('Reason required', 'Enter at least 5 characters.')
      return
    }
    const ok = await confirm({
      title: `Void ${formatCurrency(voidTarget.amount)}?`,
      message: 'This reverses the payment against any linked invoice or purchase. Cheque payments must be bounced from the Cheques page.',
      confirmLabel: 'Void payment',
      danger: true,
    })
    if (!ok) return
    setVoiding(true)
    try {
      await financeService.voidPayment(voidTarget.id, voidReason.trim())
      toast.success('Payment voided')
      setVoidTarget(null)
      await query.reload()
    } catch (err) {
      toast.error('Could not void payment', errorMessage(err))
    } finally {
      setVoiding(false)
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={<Badge tone="wine" dot>{scopeLabel}</Badge>}
        title="Payments"
        description={`Cash, card, UPI and bank transfers for ${describeRange(range)}. Use Cheques for cheque clearance.`}
        actions={
          <>
            <DateRangeFilter value={range} onChange={setRange} />
            {canCreate && (
              <Button icon={<Plus className="size-4" />} onClick={() => setFormOpen(true)}>
                Record payment
              </Button>
            )}
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <MiniStat label="Cash in" value={formatCurrency(query.data?.summary?.total_in)} icon={<ArrowDownLeft />} tone="emerald" loading={query.loading && !query.data} />
        <MiniStat label="Cash out" value={formatCurrency(query.data?.summary?.total_out)} icon={<ArrowUpRight />} tone="amber" loading={query.loading && !query.data} />
        <MiniStat label="Payments" value={String(query.data?.summary?.count ?? 0)} icon={<Wallet />} tone="wine" loading={query.loading && !query.data} />
      </div>

      <Card className="overflow-hidden">
        <FilterBar
          actions={
            <>
            <ImportButton type="payments" title="payments" />
            <ExportMenu
              meta={{ title: 'Payments', subtitle: describeRange(range), filename: `payments-${range.range}` }}
              columns={exportColumns}
              load={async () => {
                const result = await financeService.listPayments({
                  ...list.params,
                  ...rangeParams(range),
                  direction: direction || undefined,
                  method: method || undefined,
                  status: status || undefined,
                  page: 1,
                  pageSize: 5000,
                })
                return result.data
              }}
            />
            </>
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search reference, invoice, party, receipt" />
          <Select value={direction} onChange={(e) => setDirection(e.target.value as PaymentDirection | '')} wrapperClassName="sm:w-36" aria-label="Direction">
            <option value="">All directions</option>
            <option value="in">Incoming</option>
            <option value="out">Outgoing</option>
          </Select>
          <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod | '')} wrapperClassName="sm:w-40" aria-label="Method">
            <option value="">All methods</option>
            {PAYMENT_METHODS.map((item) => (
              <option key={item} value={item}>{item.replace(/_/g, ' ')}</option>
            ))}
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value as PaymentStatus | '')} wrapperClassName="sm:w-36" aria-label="Status">
            <option value="">All statuses</option>
            <option value="completed">Completed</option>
            <option value="void">Void</option>
          </Select>
        </FilterBar>

        <DataTable
          columns={columns}
          rows={query.data?.data}
          rowKey={(row) => row.id}
          loading={query.loading}
          error={query.error}
          onRetry={query.reload}
          pagination={
            query.data
              ? { page: query.data.pagination.page, pageSize: query.data.pagination.pageSize, total: query.data.pagination.total, onChange: list.setPage }
              : undefined
          }
          empty={{
            icon: <Wallet />,
            title: 'No payments found',
            description: 'Adjust filters or record a payment against an open invoice or bill.',
            action: canCreate && <Button icon={<Plus className="size-4" />} onClick={() => setFormOpen(true)}>Record payment</Button>,
          }}
        />
      </Card>

      <PaymentFormModal
        open={formOpen}
        defaultBranchId={selectedBranchId === ALL_BRANCHES ? branches[0]?.id : selectedBranchId}
        onClose={() => setFormOpen(false)}
        onSaved={async (payment) => {
          setFormOpen(false)
          toast.success('Payment recorded', formatCurrency(payment.amount))
          await query.reload()
        }}
      />

      <Modal
        open={!!voidTarget}
        onClose={() => !voiding && setVoidTarget(null)}
        title="Void payment"
        description={voidTarget ? `${formatCurrency(voidTarget.amount)} · ${partyLabel(voidTarget)}` : undefined}
        locked={voiding}
        footer={
          <>
            <Button variant="ghost" onClick={() => setVoidTarget(null)} disabled={voiding}>Cancel</Button>
            <Button variant="danger" loading={voiding} onClick={() => void submitVoid()}>Void payment</Button>
          </>
        }
      >
        <Textarea
          label="Reason"
          required
          value={voidReason}
          onChange={(e) => setVoidReason(e.target.value)}
          rows={3}
          placeholder="Why is this payment being voided?"
        />
      </Modal>
    </>
  )
}
