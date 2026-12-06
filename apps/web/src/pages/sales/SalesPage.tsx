import { History, IndianRupee, Receipt, ShoppingCart, TriangleAlert } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DataTable, type Column } from '@/components/data/DataTable'
import { DateRangeFilter, FilterBar, SearchInput, describeRange, rangeParams, type DateRangeValue } from '@/components/data/Filters'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { MiniStat, humanize, toneFor } from '@/components/data/Stats'
import { PageHeader, Card } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Tabs } from '@/components/ui/Misc'
import { useAuth } from '@/context/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam, useListQuery } from '@/hooks/useListQuery'
import { formatCompactCurrency, formatCurrency, formatDateTime, formatNumber } from '@/lib/format'
import { paymentMethods, salesService } from '@/services/sales.service'
import type { SaleListItem, SalePaymentMethod, SalePaymentStatus, SaleStatus } from '@/types/sales'
import { PosPanel } from './PosPanel'
import { SaleDetailDrawer } from './SaleDetailDrawer'

export function SalesPage() {
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const highlightId = params.get('id')
  const settings = useAsync(() => salesService.settings(), [])
  const branch = useBranchParam()

  const tabs = [
    ...(can('sales.create') ? [{ id: 'pos', label: 'POS / New sale', icon: <ShoppingCart /> }] : []),
    ...(can('sales.view') ? [{ id: 'history', label: 'Sales history', icon: <History /> }] : []),
  ]
  const requested = params.get('tab')
  const defaultTab = highlightId && can('sales.view') ? 'history' : can('sales.create') ? 'pos' : 'history'
  const tab = requested === 'history' || requested === 'pos' ? requested : defaultTab
  const active = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id ?? 'history'

  const setTab = (id: string) => {
    const next = new URLSearchParams(params)
    next.set('tab', id)
    if (id !== 'history') next.delete('id')
    setParams(next, { replace: true })
  }

  return (
    <>
      <PageHeader
        title="Sales"
        description="Point of sale, invoices, payments, returns and voids across your branches."
      />
      {tabs.length > 1 && (
        <div className="mb-5">
          <Tabs tabs={tabs} active={active} onChange={setTab} />
        </div>
      )}

      {active === 'pos' && can('sales.create') && (
        <PosPanel
          settings={settings.data}
          canCreate={can('sales.create')}
          canCreateCustomer={can('customers.create')}
        />
      )}

      {active === 'history' && can('sales.view') && (
        <SalesHistory
          receiptFooter={settings.data?.rules.receipt_footer}
          initialSaleId={highlightId}
          onOpenSale={(id) => {
            const next = new URLSearchParams(params)
            next.set('tab', 'history')
            if (id) next.set('id', id)
            else next.delete('id')
            setParams(next, { replace: true })
          }}
          branchKey={branch.branch_id ?? 'all'}
        />
      )}
    </>
  )
}

function SalesHistory({
  receiptFooter,
  initialSaleId,
  onOpenSale,
  branchKey,
}: {
  receiptFooter?: string | null
  initialSaleId: string | null
  onOpenSale: (id: string | null) => void
  branchKey: string
}) {
  const [dateRange, setDateRange] = useState<DateRangeValue>({ range: 'last_30_days' })
  const [status, setStatus] = useState<SaleStatus | ''>('')
  const [paymentStatus, setPaymentStatus] = useState<SalePaymentStatus | ''>('')
  const [paymentMethod, setPaymentMethod] = useState<SalePaymentMethod | ''>('')
  const list = useListQuery([dateRange.range, dateRange.from, dateRange.to, status, paymentStatus, paymentMethod, branchKey])
  const branch = useBranchParam()

  const query = useMemo(
    () => ({
      ...list.params,
      ...rangeParams(dateRange),
      status: status || undefined,
      payment_status: paymentStatus || undefined,
      payment_method: paymentMethod || undefined,
    }),
    [list.params, dateRange, status, paymentStatus, paymentMethod],
  )

  const { data, loading, error, reload } = useAsync(() => salesService.list(query), [JSON.stringify(query)])
  const selectedId = initialSaleId

  const columns: Column<SaleListItem>[] = [
    {
      key: 'invoice_number',
      header: 'Invoice',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.invoice_number}</p>
          <p className="text-xs text-zinc-500">{formatDateTime(row.sale_date)}</p>
        </div>
      ),
    },
    {
      key: 'branch_name',
      header: 'Branch',
      hideOnMobile: true,
      render: (row) => (
        <span>
          {row.branch_name}
          <span className="block text-xs text-zinc-500">{row.branch_code}</span>
        </span>
      ),
    },
    {
      key: 'customer_name',
      header: 'Customer',
      render: (row) => row.customer_name ?? <span className="text-zinc-400 italic">Walk-in</span>,
    },
    {
      key: 'total_amount',
      header: 'Total',
      align: 'right',
      render: (row) => formatCurrency(row.total_amount),
    },
    {
      key: 'balance_due',
      header: 'Balance',
      align: 'right',
      hideOnMobile: true,
      render: (row) => (row.balance_due > 0 ? formatCurrency(row.balance_due) : '—'),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <div className="flex flex-col gap-1">
          <Badge tone={toneFor(row.status)}>{humanize(row.status)}</Badge>
          <Badge tone={toneFor(row.payment_status)}>{humanize(row.payment_status)}</Badge>
        </div>
      ),
    },
    {
      key: 'payment_method',
      header: 'Method',
      hideOnMobile: true,
      render: (row) => humanize(row.payment_method),
    },
    {
      key: 'cashier_name',
      header: 'Cashier',
      hideOnMobile: true,
      render: (row) => row.cashier_name ?? '—',
    },
  ]

  const summary = data?.summary
  const exportColumns = [
    { key: 'invoice_number', header: 'Invoice' },
    { key: 'sale_date', header: 'Date', text: (row: SaleListItem) => formatDateTime(row.sale_date) },
    { key: 'branch_name', header: 'Branch' },
    { key: 'customer_name', header: 'Customer', value: (row: SaleListItem) => row.customer_name ?? 'Walk-in' },
    { key: 'total_amount', header: 'Total', value: (row: SaleListItem) => row.total_amount, text: (row: SaleListItem) => formatCurrency(row.total_amount) },
    { key: 'paid_amount', header: 'Paid', value: (row: SaleListItem) => row.paid_amount, text: (row: SaleListItem) => formatCurrency(row.paid_amount) },
    { key: 'balance_due', header: 'Balance', value: (row: SaleListItem) => row.balance_due, text: (row: SaleListItem) => formatCurrency(row.balance_due) },
    { key: 'status', header: 'Status' },
    { key: 'payment_status', header: 'Payment status' },
    { key: 'payment_method', header: 'Method' },
  ]

  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniStat label="Sales" value={formatNumber(summary?.count ?? 0)} icon={<Receipt />} loading={loading && !data} tone="wine" />
        <MiniStat label="Net total" value={formatCompactCurrency(summary?.net_total ?? 0)} icon={<IndianRupee />} loading={loading && !data} tone="gold" />
        <MiniStat label="Outstanding" value={formatCompactCurrency(summary?.outstanding ?? 0)} icon={<ShoppingCart />} loading={loading && !data} tone="amber" />
        <MiniStat label="Voided" value={formatNumber(summary?.void_count ?? 0)} icon={<TriangleAlert />} loading={loading && !data} tone="red" />
      </div>

      <Card className="overflow-hidden p-0">
        <FilterBar
          actions={
            <>
            <ImportButton type="sales" title="sales" />
            <ExportMenu
              meta={{ title: 'Sales', subtitle: describeRange(dateRange), filename: `sales-${dateRange.range}` }}
              columns={exportColumns}
              load={() =>
                salesService.listAll({
                  ...branch,
                  search: list.debouncedSearch || undefined,
                  ...rangeParams(dateRange),
                  status: status || undefined,
                  payment_status: paymentStatus || undefined,
                  payment_method: paymentMethod || undefined,
                })
              }
              disabled={loading}
            />
            </>
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search invoice, customer, phone" />
          <DateRangeFilter value={dateRange} onChange={(value) => { setDateRange(value); list.setPage(1) }} />
          <Select aria-label="Sale status" value={status} onChange={(e) => setStatus(e.target.value as SaleStatus | '')} className="sm:w-40">
            <option value="">All statuses</option>
            <option value="completed">Completed</option>
            <option value="partially_returned">Partially returned</option>
            <option value="returned">Returned</option>
            <option value="void">Void</option>
          </Select>
          <Select aria-label="Payment status" value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value as SalePaymentStatus | '')} className="sm:w-40">
            <option value="">All payment statuses</option>
            <option value="paid">Paid</option>
            <option value="partial">Partial</option>
            <option value="unpaid">Unpaid</option>
            <option value="refunded">Refunded</option>
          </Select>
          <Select aria-label="Payment method" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as SalePaymentMethod | '')} className="sm:w-40">
            <option value="">All methods</option>
            {paymentMethods.map((method) => (
              <option key={method.value} value={method.value}>{method.label}</option>
            ))}
          </Select>
        </FilterBar>

        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(row) => row.id}
          loading={loading}
          error={error}
          onRetry={reload}
          onRowClick={(row) => onOpenSale(row.id)}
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
            icon: <Receipt />,
            title: 'No sales in this range',
            description: 'Try a wider date range or clear filters.',
          }}
          rowClassName={(row) => (row.id === selectedId ? 'bg-wine-50/60 dark:bg-wine-500/10' : undefined)}
        />
      </Card>

      <SaleDetailDrawer
        saleId={selectedId}
        receiptFooter={receiptFooter}
        onClose={() => onOpenSale(null)}
        onChanged={() => void reload()}
      />
    </>
  )
}
