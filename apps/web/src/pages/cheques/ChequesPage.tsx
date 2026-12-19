import {
  Banknote,
  MoreVertical,
  Paperclip,
  Plus,
  Printer,
  Receipt as ReceiptIcon,
  Trash2,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { DocumentsPanel } from '@/components/data/DocumentsPanel'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { DateRangeFilter, describeRange, FilterBar, rangeParams, SearchInput, type DateRangeValue } from '@/components/data/Filters'
import { humanize, MiniStat, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Dropdown, MenuItem, Tabs } from '@/components/ui/Misc'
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
import type {
  Cheque,
  ChequeDirection,
  ChequeStatus,
  PaymentMethod,
  Receipt,
} from '@/types/finance'
import { CHEQUE_TRANSITIONS, PAYMENT_METHODS } from '@/types/finance'
import { printReceipt, todayIso } from '../finance/financeShared'
import { ChequeFormModal } from './ChequeFormModal'

type StatusNext = Exclude<ChequeStatus, 'received'>

/** Standalone Checks page (sidebar → Checks). */
export function ChequesPage() {
  const { selectedBranchId, selectedBranch, allLabel } = useBranch()
  const scopeLabel = selectedBranchId === ALL_BRANCHES ? allLabel : (selectedBranch?.name ?? 'Branch')

  return (
    <>
      <PageHeader
        eyebrow={<Badge tone="wine" dot>{scopeLabel}</Badge>}
        title="Checks"
        description="Track check clearance separately from cash. A check is never income until the bank clears it."
      />
      <ChecksPanel />
    </>
  )
}

/** Checks + Receipts panel — reused inside the Finance portal. */
export function ChecksPanel() {
  const [tab, setTab] = useState('cheques')

  return (
    <>
      <div className="mb-5">
        <Tabs
          tabs={[
            { id: 'cheques', label: 'Checks', icon: <Banknote /> },
            { id: 'receipts', label: 'Receipts', icon: <ReceiptIcon /> },
          ]}
          active={tab}
          onChange={setTab}
        />
      </div>
      {tab === 'cheques' ? <ChequesTab /> : <ReceiptsTab />}
    </>
  )
}

function ChequesTab() {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const { branches, selectedBranchId } = useBranch()
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_month' })
  const [useRange, setUseRange] = useState(false)
  const [status, setStatus] = useState<ChequeStatus | ''>('')
  const [direction, setDirection] = useState<ChequeDirection | ''>('')
  const [pendingOnly, setPendingOnly] = useState(false)
  const list = useListQuery([status, direction, pendingOnly, useRange ? range.range : '', useRange ? range.from : '', useRange ? range.to : ''])
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Cheque | null>(null)
  const [statusTarget, setStatusTarget] = useState<Cheque | null>(null)
  const [pendingNext, setPendingNext] = useState<StatusNext | null>(null)
  const [statusDate, setStatusDate] = useState(todayIso())
  const [statusReason, setStatusReason] = useState('')
  const [statusSaving, setStatusSaving] = useState(false)
  const [attachTarget, setAttachTarget] = useState<Cheque | null>(null)

  const query = useAsync(
    () =>
      financeService.listCheques({
        ...list.params,
        status: status || undefined,
        direction: direction || undefined,
        pending: pendingOnly ? 'true' : undefined,
        ...(useRange ? rangeParams(range) : {}),
      }),
    [list.params.page, list.params.search, list.params.branch_id, status, direction, pendingOnly, useRange, range.range, range.from, range.to],
  )

  const summaryTiles = useMemo(() => {
    const rows = query.data?.summary ?? []
    const pick = (statuses: ChequeStatus[], dir?: ChequeDirection) =>
      rows
        .filter((row) => statuses.includes(row.status) && (!dir || row.direction === dir))
        .reduce((acc, row) => ({ count: acc.count + row.count, amount: acc.amount + Number(row.amount) }), { count: 0, amount: 0 })
    return {
      pending: pick(['received', 'deposited']),
      cleared: pick(['cleared']),
      bounced: pick(['bounced']),
      received: pick(['received', 'deposited', 'cleared', 'bounced', 'cancelled'], 'received'),
      issued: pick(['received', 'deposited', 'cleared', 'bounced', 'cancelled'], 'issued'),
    }
  }, [query.data?.summary])

  const canCreate = can('cheques.create')
  const canUpdate = can('cheques.update')
  const canDelete = can('cheques.delete')

  const openStatus = (row: Cheque, next: StatusNext) => {
    setStatusTarget(row)
    setPendingNext(next)
    setStatusDate(todayIso())
    setStatusReason('')
  }

  const removeCheque = async (row: Cheque) => {
    const ok = await confirm({
      title: `Delete cheque #${row.cheque_number}?`,
      message: 'Only cheques that were never deposited can be deleted.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await financeService.deleteCheque(row.id)
      toast.success('Cheque deleted')
      await query.reload()
    } catch (err) {
      toast.error('Could not delete cheque', errorMessage(err))
    }
  }

  const submitStatus = async () => {
    if (!statusTarget || !pendingNext) return
    if ((pendingNext === 'bounced' || pendingNext === 'cancelled') && !statusReason.trim()) {
      toast.error('Reason required', 'Give a reason for bounce or cancellation.')
      return
    }
    const ok = await confirm({
      title: `Mark cheque #${statusTarget.cheque_number} as ${pendingNext}?`,
      message:
        pendingNext === 'cleared'
          ? 'Clearing creates the actual payment and recognises income/expense. If the bank later returns it, mark it bounced.'
          : pendingNext === 'bounced' && statusTarget.status === 'cleared'
            ? 'The payment recorded when this cheque cleared will be voided and the linked invoice or bill balance reopens.'
            : `Update status from ${statusTarget.status} to ${pendingNext}.`,
      confirmLabel: humanize(pendingNext),
      danger: pendingNext === 'bounced' || pendingNext === 'cancelled',
    })
    if (!ok) return
    setStatusSaving(true)
    try {
      await financeService.setChequeStatus(statusTarget.id, {
        status: pendingNext,
        date: statusDate,
        reason: statusReason.trim() || null,
      })
      toast.success(`Cheque marked ${pendingNext}`)
      setStatusTarget(null)
      setPendingNext(null)
      await query.reload()
    } catch (err) {
      toast.error('Could not update status', errorMessage(err))
    } finally {
      setStatusSaving(false)
    }
  }

  const columns: Column<Cheque>[] = [
    {
      key: 'cheque_date',
      header: 'Cheque',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">#{row.cheque_number}</p>
          <p className="text-xs text-zinc-500">{row.bank_name} · {formatDate(row.cheque_date)}</p>
        </div>
      ),
    },
    {
      key: 'party_name',
      header: 'Party',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.party_name}</p>
          <p className="text-xs text-zinc-500">
            {[row.invoice_number, row.purchase_number, row.account_masked, row.branch_name].filter(Boolean).join(' · ')}
          </p>
        </div>
      ),
    },
    {
      key: 'direction',
      header: 'Direction',
      hideOnMobile: true,
      render: (row) => <Badge tone={row.direction === 'received' ? 'info' : 'neutral'}>{humanize(row.direction)}</Badge>,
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
      render: (row) => (
        <div>
          <Badge tone={toneFor(row.status)} dot>{humanize(row.status)}</Badge>
          {row.status !== 'cleared' && row.status !== 'cancelled' && (
            <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">Not income yet</p>
          )}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => {
        const transitions = CHEQUE_TRANSITIONS[row.status].filter(
          (next) => !(next === 'deposited' && row.direction === 'issued'),
        ) as StatusNext[]
        if (!(canUpdate || canDelete)) return null
        return (
          <Dropdown
            className="w-56"
            trigger={({ toggle }) => (
              <button type="button" onClick={toggle} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5" aria-label="Cheque actions">
                <MoreVertical className="size-4" />
              </button>
            )}
          >
            {(close) => (
              <div className="py-1.5">
                {canUpdate && row.status === 'received' && (
                  <MenuItem onClick={() => { close(); setEditing(row); setFormOpen(true) }}>Edit</MenuItem>
                )}
                {canUpdate && transitions.map((next) => (
                  <MenuItem key={next} onClick={() => { close(); openStatus(row, next) }}>
                    Mark {humanize(next)}
                  </MenuItem>
                ))}
                {canUpdate && (
                  <MenuItem icon={<Paperclip />} onClick={() => { close(); setAttachTarget(row) }}>Attachments</MenuItem>
                )}
                {canDelete && ['received', 'cancelled'].includes(row.status) && !row.payment_id && (
                  <>
                    <div className="my-1 h-px bg-zinc-100 dark:bg-white/5" />
                    <MenuItem icon={<Trash2 />} danger onClick={() => { close(); void removeCheque(row) }}>Delete</MenuItem>
                  </>
                )}
              </div>
            )}
          </Dropdown>
        )
      },
    },
  ]

  const exportColumns: ExportColumn<Cheque>[] = [
    { key: 'cheque_date', header: 'Date', text: (row) => formatDate(row.cheque_date) },
    { key: 'cheque_number', header: 'Number' },
    { key: 'bank_name', header: 'Bank' },
    { key: 'party_name', header: 'Party' },
    { key: 'direction', header: 'Direction' },
    { key: 'status', header: 'Status' },
    { key: 'amount', header: 'Amount', value: (row) => row.amount, text: (row) => formatCurrency(row.amount), align: 'right' },
    { key: 'account_masked', header: 'Account' },
    { key: 'branch_name', header: 'Branch' },
  ]

  return (
    <>
      <div className="mb-5 rounded-2xl border border-amber-200/80 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100">
        Cheques in <strong>received</strong>, <strong>deposited</strong> or <strong>bounced</strong> status are not cash and do not count as sales income. Only <strong>cleared</strong> cheques create a payment.
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniStat label="Pending clearance" value={formatCurrency(summaryTiles.pending.amount)} icon={<Banknote />} tone="amber" loading={query.loading && !query.data} hint={`${summaryTiles.pending.count} cheques`} />
        <MiniStat label="Cleared" value={formatCurrency(summaryTiles.cleared.amount)} icon={<Banknote />} tone="emerald" loading={query.loading && !query.data} hint={`${summaryTiles.cleared.count} cheques`} />
        <MiniStat label="Bounced" value={formatCurrency(summaryTiles.bounced.amount)} icon={<Banknote />} tone="red" loading={query.loading && !query.data} hint={`${summaryTiles.bounced.count} cheques`} />
        <MiniStat label="Incoming / outgoing" value={`${summaryTiles.received.count} / ${summaryTiles.issued.count}`} icon={<Banknote />} tone="wine" loading={query.loading && !query.data} />
      </div>

      <Card className="overflow-hidden">
        <FilterBar
          actions={
            <>
              <ImportButton type="cheques" title="cheques" />
              <ExportMenu
                meta={{ title: 'Cheques', subtitle: useRange ? describeRange(range) : 'All dates', filename: 'cheques' }}
                columns={exportColumns}
                load={async () => {
                  const result = await financeService.listCheques({
                    ...list.params,
                    status: status || undefined,
                    direction: direction || undefined,
                    pending: pendingOnly ? 'true' : undefined,
                    ...(useRange ? rangeParams(range) : {}),
                    page: 1,
                    pageSize: 5000,
                  })
                  return result.data
                }}
              />
              {canCreate && (
                <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>
                  Record cheque
                </Button>
              )}
            </>
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search number, bank or party" />
          <Select value={status} onChange={(e) => setStatus(e.target.value as ChequeStatus | '')} wrapperClassName="sm:w-40" aria-label="Status">
            <option value="">All statuses</option>
            {(['received', 'deposited', 'cleared', 'bounced', 'cancelled'] as ChequeStatus[]).map((item) => (
              <option key={item} value={item}>{humanize(item)}</option>
            ))}
          </Select>
          <Select value={direction} onChange={(e) => setDirection(e.target.value as ChequeDirection | '')} wrapperClassName="sm:w-40" aria-label="Direction">
            <option value="">All directions</option>
            <option value="received">Received</option>
            <option value="issued">Issued</option>
          </Select>
          <label className="inline-flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300">
            <input type="checkbox" checked={pendingOnly} onChange={(e) => setPendingOnly(e.target.checked)} className="size-4 rounded border-zinc-300" />
            Pending only
          </label>
          <label className="inline-flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300">
            <input type="checkbox" checked={useRange} onChange={(e) => setUseRange(e.target.checked)} className="size-4 rounded border-zinc-300" />
            Filter by date
          </label>
          {useRange && <DateRangeFilter value={range} onChange={setRange} />}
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
            icon: <Banknote />,
            title: 'No cheques found',
            description: 'Record incoming or outgoing cheques. They stay off the books until cleared.',
            action: canCreate && <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>Record cheque</Button>,
          }}
        />
      </Card>

      <ChequeFormModal
        open={formOpen}
        cheque={editing}
        defaultBranchId={selectedBranchId === ALL_BRANCHES ? branches[0]?.id : selectedBranchId}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          setFormOpen(false)
          toast.success(editing ? 'Cheque updated' : 'Cheque recorded', `#${saved.cheque_number}`)
          await query.reload()
        }}
      />

      <Modal
        open={!!statusTarget && !!pendingNext}
        onClose={() => {
          if (!statusSaving) {
            setStatusTarget(null)
            setPendingNext(null)
          }
        }}
        title={pendingNext ? `Mark as ${humanize(pendingNext)}` : 'Update status'}
        description={statusTarget ? `Cheque #${statusTarget.cheque_number} · ${formatCurrency(statusTarget.amount)}` : undefined}
        locked={statusSaving}
        footer={
          <>
            <Button variant="ghost" onClick={() => { setStatusTarget(null); setPendingNext(null) }} disabled={statusSaving}>Cancel</Button>
            <Button loading={statusSaving} onClick={() => void submitStatus()}>Confirm</Button>
          </>
        }
      >
        <div className="space-y-4">
          {pendingNext === 'cleared' && (
            <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-200">
              Clearing creates the payment ledger entry. Until then this cheque is not income.
            </p>
          )}
          <Input label="Date" type="date" required value={statusDate} onChange={(e) => setStatusDate(e.target.value)} />
          <Textarea
            label={pendingNext === 'bounced' || pendingNext === 'cancelled' ? 'Reason (required)' : 'Reason / notes'}
            required={pendingNext === 'bounced' || pendingNext === 'cancelled'}
            value={statusReason}
            onChange={(e) => setStatusReason(e.target.value)}
            rows={3}
          />
        </div>
      </Modal>

      <Modal
        open={!!attachTarget}
        onClose={() => setAttachTarget(null)}
        title={attachTarget ? `Attachments · #${attachTarget.cheque_number}` : 'Attachments'}
        description="Upload the cheque image or bank slip."
        size="lg"
      >
        {attachTarget && (
          <DocumentsPanel entityType="cheque" entityId={attachTarget.id} canEdit={canUpdate} docType="cheque_image" title="Cheque images" />
        )}
      </Modal>
    </>
  )
}

function ReceiptsTab() {
  const toast = useToast()
  const [range, setRange] = useState<DateRangeValue>({ range: 'last_30_days' })
  const [method, setMethod] = useState<PaymentMethod | ''>('')
  const list = useListQuery([range.range, range.from, range.to, method])

  const query = useAsync(
    () =>
      financeService.listReceipts({
        ...list.params,
        ...rangeParams(range),
        method: method || undefined,
      }),
    [list.params.page, list.params.search, list.params.branch_id, range.range, range.from, range.to, method],
  )

  const viewReceipt = async (id: string) => {
    try {
      printReceipt(await financeService.getReceipt(id))
    } catch (err) {
      toast.error('Could not load receipt', errorMessage(err))
    }
  }

  const columns: Column<Receipt>[] = [
    {
      key: 'receipt_number',
      header: 'Receipt',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.receipt_number}</p>
          <p className="text-xs text-zinc-500">{formatDate(row.issued_date)}</p>
        </div>
      ),
    },
    {
      key: 'issued_to',
      header: 'Issued to',
      render: (row) => (
        <div>
          <p>{row.issued_to || row.party_name || '—'}</p>
          <p className="text-xs text-zinc-500">{[row.invoice_number, row.branch_name].filter(Boolean).join(' · ')}</p>
        </div>
      ),
    },
    {
      key: 'payment_method',
      header: 'Method',
      hideOnMobile: true,
      render: (row) => <span className="capitalize">{(row.payment_method ?? '—').replace(/_/g, ' ')}</span>,
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (row) => formatCurrency(row.amount),
    },
    {
      key: 'payment_status',
      header: 'Payment',
      render: (row) => (row.payment_status ? <Badge tone={toneFor(row.payment_status)} dot>{humanize(row.payment_status)}</Badge> : '—'),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => (
        <Button variant="outline" size="sm" icon={<Printer className="size-3.5" />} onClick={() => void viewReceipt(row.id)}>
          Print
        </Button>
      ),
    },
  ]

  const exportColumns: ExportColumn<Receipt>[] = [
    { key: 'receipt_number', header: 'Receipt' },
    { key: 'issued_date', header: 'Date', text: (row) => formatDate(row.issued_date) },
    { key: 'issued_to', header: 'Issued to', value: (row) => row.issued_to || row.party_name },
    { key: 'payment_method', header: 'Method' },
    { key: 'amount', header: 'Amount', value: (row) => row.amount, text: (row) => formatCurrency(row.amount), align: 'right' },
    { key: 'invoice_number', header: 'Invoice' },
    { key: 'branch_name', header: 'Branch' },
  ]

  return (
    <Card className="overflow-hidden">
      <FilterBar
        actions={
          <>
            <DateRangeFilter value={range} onChange={setRange} />
            <ExportMenu
              meta={{ title: 'Receipts', subtitle: describeRange(range), filename: `receipts-${range.range}` }}
              columns={exportColumns}
              load={async () => {
                const result = await financeService.listReceipts({
                  ...list.params,
                  ...rangeParams(range),
                  method: method || undefined,
                  page: 1,
                  pageSize: 5000,
                })
                return result.data
              }}
            />
          </>
        }
      >
        <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search receipt, party, invoice" />
        <Select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod | '')} wrapperClassName="sm:w-40" aria-label="Method">
          <option value="">All methods</option>
          {PAYMENT_METHODS.map((item) => (
            <option key={item} value={item}>{item.replace(/_/g, ' ')}</option>
          ))}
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
        empty={{ icon: <ReceiptIcon />, title: 'No receipts', description: 'Receipts appear when payments are recorded or receipts are issued.' }}
      />
    </Card>
  )
}
