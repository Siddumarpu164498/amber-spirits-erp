import { Check, MoreVertical, Paperclip, Plus, ThumbsDown, Trash2, WalletCards, X } from 'lucide-react'
import { useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { DataTable, type Column } from '@/components/data/DataTable'
import { DocumentsPanel } from '@/components/data/DocumentsPanel'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { DateRangeFilter, describeRange, FilterBar, rangeParams, SearchInput, type DateRangeValue } from '@/components/data/Filters'
import { humanize, MiniStat, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader, PageHeader } from '@/components/ui/Card'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import type { ExportColumn } from '@/lib/export'
import { formatCurrency, formatDate } from '@/lib/format'
import { financeService } from '@/services/finance.service'
import type { Expense, ExpenseCategory, ExpenseStatus, PaymentMethod } from '@/types/finance'
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from '@/types/finance'
import { ChartEmpty, PIE_COLORS, useChartColors } from '../finance/financeShared'
import { ExpenseFormModal } from './ExpenseFormModal'

export function ExpensesPage() {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const { branches, selectedBranchId, selectedBranch, allLabel } = useBranch()
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_month' })
  const [status, setStatus] = useState<ExpenseStatus | ''>('')
  const [category, setCategory] = useState<ExpenseCategory | ''>('')
  const list = useListQuery([range.range, range.from, range.to, status, category])
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Expense | null>(null)
  const [attachTarget, setAttachTarget] = useState<Expense | null>(null)
  const [payTarget, setPayTarget] = useState<Expense | null>(null)
  const [rejectTarget, setRejectTarget] = useState<Expense | null>(null)
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash')
  const [payReference, setPayReference] = useState('')
  const [rejectReason, setRejectReason] = useState('')
  const [decisionBusy, setDecisionBusy] = useState(false)
  const colors = useChartColors()

  const query = useAsync(
    () =>
      financeService.listExpenses({
        ...list.params,
        ...rangeParams(range),
        status: status || undefined,
        category: category || undefined,
      }),
    [list.params.page, list.params.search, list.params.branch_id, range.range, range.from, range.to, status, category],
  )

  const scopeLabel = selectedBranchId === ALL_BRANCHES ? allLabel : (selectedBranch?.name ?? 'Branch')
  const canCreate = can('expenses.create')
  const canUpdate = can('expenses.update')
  const canDelete = can('expenses.delete')
  const isSuperAdmin = session.user.role.code === 'super_admin'

  const canApprove = (row: Expense) =>
    canUpdate && row.status === 'pending' && (isSuperAdmin || row.created_by !== session.user.id)

  const decide = async (row: Expense, decision: 'approve' | 'reject' | 'pay', extra?: { reason?: string; payment_method?: PaymentMethod; reference?: string }) => {
    setDecisionBusy(true)
    try {
      await financeService.decideExpense(row.id, {
        decision,
        reason: extra?.reason,
        payment_method: extra?.payment_method,
        reference: extra?.reference,
      })
      toast.success(`Expense ${decision === 'pay' ? 'marked paid' : decision === 'approve' ? 'approved' : 'rejected'}`)
      setPayTarget(null)
      setRejectTarget(null)
      await query.reload()
    } catch (err) {
      toast.error('Action failed', errorMessage(err))
    } finally {
      setDecisionBusy(false)
    }
  }

  const approve = async (row: Expense) => {
    const ok = await confirm({
      title: `Approve ${formatCurrency(row.amount)}?`,
      message: `${humanize(row.category)} — ${row.description}`,
      confirmLabel: 'Approve',
    })
    if (!ok) return
    await decide(row, 'approve')
  }

  const remove = async (row: Expense) => {
    const ok = await confirm({
      title: 'Delete expense?',
      message: 'Only pending or rejected expenses can be deleted.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await financeService.deleteExpense(row.id)
      toast.success('Expense deleted')
      await query.reload()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  const columns: Column<Expense>[] = [
    {
      key: 'expense_date',
      header: 'Expense',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{humanize(row.category)}</p>
          <p className="text-xs text-zinc-500 line-clamp-1">{row.description}</p>
          <p className="text-xs text-zinc-400">{formatDate(row.expense_date)} · {row.branch_name}</p>
        </div>
      ),
    },
    {
      key: 'vendor',
      header: 'Vendor',
      hideOnMobile: true,
      render: (row) => row.vendor || '—',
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
          {row.rejection_reason && <p className="mt-1 text-[11px] text-red-600">{row.rejection_reason}</p>}
        </div>
      ),
    },
    {
      key: 'created_by_name',
      header: 'Recorded by',
      hideOnMobile: true,
      render: (row) => row.created_by_name || '—',
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => {
        const editable = ['pending', 'rejected'].includes(row.status)
        if (!(canUpdate || canDelete)) return null
        return (
          <Dropdown
            className="w-52"
            trigger={({ toggle }) => (
              <button type="button" onClick={toggle} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5" aria-label="Expense actions">
                <MoreVertical className="size-4" />
              </button>
            )}
          >
            {(close) => (
              <div className="py-1.5">
                {canUpdate && editable && (
                  <MenuItem onClick={() => { close(); setEditing(row); setFormOpen(true) }}>Edit</MenuItem>
                )}
                {canApprove(row) && (
                  <MenuItem icon={<Check />} onClick={() => { close(); void approve(row) }}>Approve</MenuItem>
                )}
                {canUpdate && row.status === 'pending' && row.created_by === session.user.id && !isSuperAdmin && (
                  <MenuItem disabled onClick={close}>Approve (needs another user)</MenuItem>
                )}
                {canUpdate && row.status === 'pending' && (
                  <MenuItem icon={<ThumbsDown />} onClick={() => { close(); setRejectTarget(row); setRejectReason('') }}>Reject</MenuItem>
                )}
                {canUpdate && row.status === 'approved' && (
                  <MenuItem icon={<WalletCards />} onClick={() => { close(); setPayTarget(row); setPayMethod('cash'); setPayReference('') }}>Mark paid</MenuItem>
                )}
                {canUpdate && (
                  <MenuItem icon={<Paperclip />} onClick={() => { close(); setAttachTarget(row) }}>Attachments</MenuItem>
                )}
                {canDelete && editable && (
                  <>
                    <div className="my-1 h-px bg-zinc-100 dark:bg-white/5" />
                    <MenuItem icon={<Trash2 />} danger onClick={() => { close(); void remove(row) }}>Delete</MenuItem>
                  </>
                )}
              </div>
            )}
          </Dropdown>
        )
      },
    },
  ]

  const exportColumns: ExportColumn<Expense>[] = [
    { key: 'expense_date', header: 'Date', text: (row) => formatDate(row.expense_date) },
    { key: 'category', header: 'Category' },
    { key: 'description', header: 'Description' },
    { key: 'vendor', header: 'Vendor' },
    { key: 'amount', header: 'Amount', value: (row) => row.amount, text: (row) => formatCurrency(row.amount), align: 'right' },
    { key: 'status', header: 'Status' },
    { key: 'branch_name', header: 'Branch' },
    { key: 'created_by_name', header: 'Recorded by' },
  ]

  const byCategory = query.data?.summary?.by_category ?? []

  return (
    <>
      <PageHeader
        eyebrow={<Badge tone="wine" dot>{scopeLabel}</Badge>}
        title="Expenses"
        description={`Branch expenses for ${describeRange(range)}. Approved and paid amounts feed profit & loss.`}
        actions={
          <>
            <DateRangeFilter value={range} onChange={setRange} />
            {canCreate && (
              <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>
                Add expense
              </Button>
            )}
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <MiniStat label="Approved / paid" value={formatCurrency(query.data?.summary?.approved_total)} icon={<Check />} tone="emerald" loading={query.loading && !query.data} />
        <MiniStat label="Pending" value={formatCurrency(query.data?.summary?.pending_total)} icon={<WalletCards />} tone="amber" loading={query.loading && !query.data} hint={`${query.data?.summary?.pending_count ?? 0} awaiting approval`} />
        <MiniStat label="Categories" value={String(byCategory.length)} icon={<WalletCards />} tone="wine" loading={query.loading && !query.data} />
      </div>

      <div className="mb-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="By category" description="Approved and paid in this filter" />
          <div className="h-56 p-4 pt-0">
            {!byCategory.length ? (
              <ChartEmpty icon={<WalletCards />} title="No approved expenses" description="Category totals appear after approval." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={byCategory} dataKey="amount" nameKey="category" innerRadius="55%" outerRadius="85%" paddingAngle={3} stroke="none">
                    {byCategory.map((row, index) => (
                      <Cell key={row.category} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }}
                    formatter={(value, name) => [formatCurrency(Number(value)), humanize(String(name))]}
                  />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader title="Category amounts" />
          <div className="h-56 p-4 pt-0">
            {!byCategory.length ? (
              <ChartEmpty icon={<WalletCards />} title="Nothing to chart" description="Approve expenses to see the breakdown." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byCategory} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={colors.grid} vertical={false} />
                  <XAxis dataKey="category" tickFormatter={(v) => humanize(String(v))} tick={{ fill: colors.axis, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={(v: number) => formatCurrency(v).replace('₹', '')} tick={{ fill: colors.axis, fontSize: 11 }} axisLine={false} tickLine={false} width={56} />
                  <Tooltip formatter={(value) => [formatCurrency(Number(value)), 'Amount']} contentStyle={{ background: colors.tooltipBg, border: `1px solid ${colors.tooltipBorder}`, borderRadius: 12, color: colors.text }} />
                  <Bar dataKey="amount" fill="#d4af37" radius={[6, 6, 0, 0]} maxBarSize={48} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <FilterBar
          actions={
            <>
            <ImportButton type="expenses" title="expenses" />
            <ExportMenu
              meta={{ title: 'Expenses', subtitle: describeRange(range), filename: `expenses-${range.range}` }}
              columns={exportColumns}
              load={async () => {
                const result = await financeService.listExpenses({
                  ...list.params,
                  ...rangeParams(range),
                  status: status || undefined,
                  category: category || undefined,
                  page: 1,
                  pageSize: 5000,
                })
                return result.data
              }}
            />
            </>
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search description, vendor, reference" />
          <Select value={status} onChange={(e) => setStatus(e.target.value as ExpenseStatus | '')} wrapperClassName="sm:w-40" aria-label="Status">
            <option value="">All statuses</option>
            {(['pending', 'approved', 'rejected', 'paid'] as ExpenseStatus[]).map((item) => (
              <option key={item} value={item}>{humanize(item)}</option>
            ))}
          </Select>
          <Select value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory | '')} wrapperClassName="sm:w-44" aria-label="Category">
            <option value="">All categories</option>
            {EXPENSE_CATEGORIES.map((item) => (
              <option key={item} value={item}>{humanize(item)}</option>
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
          empty={{
            icon: <WalletCards />,
            title: 'No expenses found',
            description: 'Record rent, utilities and other branch costs for approval.',
            action: canCreate && <Button icon={<Plus className="size-4" />} onClick={() => { setEditing(null); setFormOpen(true) }}>Add expense</Button>,
          }}
        />
      </Card>

      <ExpenseFormModal
        open={formOpen}
        expense={editing}
        defaultBranchId={selectedBranchId === ALL_BRANCHES ? branches[0]?.id : selectedBranchId}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          setFormOpen(false)
          toast.success(editing ? 'Expense updated' : 'Expense submitted', humanize(saved.category))
          await query.reload()
        }}
      />

      <Modal
        open={!!rejectTarget}
        onClose={() => !decisionBusy && setRejectTarget(null)}
        title="Reject expense"
        description={rejectTarget ? `${formatCurrency(rejectTarget.amount)} — ${rejectTarget.description}` : undefined}
        locked={decisionBusy}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRejectTarget(null)} disabled={decisionBusy}>Cancel</Button>
            <Button
              variant="danger"
              icon={<X className="size-4" />}
              loading={decisionBusy}
              onClick={() => {
                if (!rejectTarget) return
                if (rejectReason.trim().length < 1) {
                  toast.error('Reason required')
                  return
                }
                void decide(rejectTarget, 'reject', { reason: rejectReason.trim() })
              }}
            >
              Reject
            </Button>
          </>
        }
      >
        <Textarea label="Reason" required value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={3} />
      </Modal>

      <Modal
        open={!!payTarget}
        onClose={() => !decisionBusy && setPayTarget(null)}
        title="Mark expense as paid"
        description={payTarget ? `${formatCurrency(payTarget.amount)} — ${payTarget.description}` : undefined}
        locked={decisionBusy}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPayTarget(null)} disabled={decisionBusy}>Cancel</Button>
            <Button
              loading={decisionBusy}
              onClick={() => {
                if (!payTarget) return
                void decide(payTarget, 'pay', { payment_method: payMethod, reference: payReference.trim() || undefined })
              }}
            >
              Mark paid
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select label="Payment method" required value={payMethod} onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}>
            {PAYMENT_METHODS.map((method) => (
              <option key={method} value={method}>{method.replace(/_/g, ' ')}</option>
            ))}
          </Select>
          <Input label="Reference" value={payReference} onChange={(e) => setPayReference(e.target.value)} />
        </div>
      </Modal>

      <Modal
        open={!!attachTarget}
        onClose={() => setAttachTarget(null)}
        title={attachTarget ? `Bills · ${humanize(attachTarget.category)}` : 'Attachments'}
        description="Upload vendor bills or receipts."
        size="lg"
      >
        {attachTarget && (
          <DocumentsPanel entityType="expense" entityId={attachTarget.id} canEdit={canUpdate} docType="bill" title="Bills & receipts" />
        )}
      </Modal>
    </>
  )
}
