import { Building2, Plus, Scale, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { FilterBar, SearchInput } from '@/components/data/Filters'
import { MiniStat, humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Feedback'
import { Select } from '@/components/ui/Field'
import { useAuth, useSession } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import type { ExportColumn } from '@/lib/export'
import { formatCompactCurrency, formatDate, formatNumber } from '@/lib/format'
import { supplierService } from '@/services/supplier.service'
import type { SupplierDetail, SupplierListItem, SupplierStatus } from '@/types/purchases'
import { money } from '../purchases/money'
import { SupplierDetailModal } from './SupplierDetailModal'
import { SupplierFormModal } from './SupplierFormModal'

export function SuppliersPage() {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()

  const [status, setStatus] = useState<SupplierStatus | ''>('active')
  const [withBalance, setWithBalance] = useState(false)
  const listQuery = useListQuery([status, withBalance])

  const list = useAsync(
    () =>
      supplierService.list({
        ...listQuery.params,
        status: status || undefined,
        with_balance: withBalance ? 'true' : undefined,
      }),
    [listQuery.params, status, withBalance],
  )

  const [detail, setDetail] = useState<SupplierDetail | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<SupplierListItem | SupplierDetail | null>(null)

  const canCreate = can('suppliers.create')

  const openDetail = async (row: SupplierListItem) => {
    try {
      const full = await supplierService.get(row.id)
      setDetail(full)
      setDetailOpen(true)
    } catch (err) {
      toast.error('Could not open supplier', errorMessage(err))
    }
  }

  const rows = list.data?.data
  const pagination = list.data?.pagination

  const kpi = useMemo(() => {
    const data = rows ?? []
    return {
      count: pagination?.total ?? data.length,
      withBalance: data.filter((s) => s.balance > 0).length,
      balance: data.reduce((sum, s) => sum + (s.balance > 0 ? s.balance : 0), 0),
      openOrders: data.reduce((sum, s) => sum + s.open_orders, 0),
    }
  }, [rows, pagination?.total])

  const columns: Column<SupplierListItem>[] = useMemo(
    () => [
      {
        key: 'name',
        header: 'Supplier',
        render: (row) => (
          <div>
            <p className="font-medium text-zinc-900 dark:text-white">{row.name}</p>
            <p className="text-xs text-zinc-500">
              {row.contact_person || row.phone || 'No contact'}
              {row.tax_number ? ` · ${row.tax_number}` : ''}
            </p>
          </div>
        ),
      },
      {
        key: 'branch',
        header: 'Scope',
        hideOnMobile: true,
        render: (row) =>
          row.branch_id ? (
            <span>{row.branch_name}</span>
          ) : (
            <Badge tone="wine">Company-wide</Badge>
          ),
      },
      {
        key: 'status',
        header: 'Status',
        render: (row) => (
          <Badge tone={toneFor(row.status)} dot>
            {humanize(row.status)}
          </Badge>
        ),
      },
      {
        key: 'open_orders',
        header: 'Open POs',
        align: 'right',
        hideOnMobile: true,
        render: (row) => <span className="tabular-nums">{row.open_orders}</span>,
      },
      {
        key: 'balance',
        header: 'Balance',
        align: 'right',
        render: (row) => (
          <div className="text-right">
            <p className={`tabular-nums font-medium ${row.balance > 0 ? 'text-wine-700 dark:text-wine-300' : ''}`}>
              {money(row.balance)}
            </p>
            {row.balance < 0 && <p className="text-[11px] text-emerald-600 dark:text-emerald-400">Advance paid</p>}
            {row.last_purchase_date && (
              <p className="text-[11px] text-zinc-500">Last {formatDate(row.last_purchase_date)}</p>
            )}
          </div>
        ),
      },
    ],
    [],
  )

  const exportColumns: ExportColumn<SupplierListItem>[] = [
    { key: 'name', header: 'Name' },
    { key: 'branch_name', header: 'Branch', text: (r) => r.branch_name ?? 'Company-wide' },
    { key: 'phone', header: 'Phone' },
    { key: 'tax_number', header: 'GSTIN' },
    { key: 'status', header: 'Status', text: (r) => humanize(r.status) },
    { key: 'balance', header: 'Balance', value: (r) => r.balance, text: (r) => money(r.balance), align: 'right' },
    { key: 'open_orders', header: 'Open orders', value: (r) => r.open_orders },
    { key: 'last_purchase_date', header: 'Last purchase', text: (r) => (r.last_purchase_date ? formatDate(r.last_purchase_date) : '') },
  ]

  return (
    <>
      <PageHeader
        title="Suppliers"
        description={
          session.isCompanyWide
            ? 'Company-wide and branch suppliers, balances and purchase history.'
            : 'Suppliers available to your branches.'
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <ImportButton type="suppliers" title="suppliers" />
            <ExportMenu
              meta={{ title: 'Suppliers', filename: 'suppliers' }}
              columns={exportColumns}
              load={async () => {
                const base = {
                  ...listQuery.params,
                  pageSize: 100 as const,
                  status: status || undefined,
                  with_balance: (withBalance ? 'true' : undefined) as 'true' | undefined,
                }
                const first = await supplierService.list({ ...base, page: 1 })
                const all = [...first.data]
                const pages = Math.ceil(first.pagination.total / 100)
                for (let page = 2; page <= pages; page += 1) {
                  const next = await supplierService.list({ ...base, page })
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
                Add supplier
              </Button>
            )}
          </div>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniStat
          label="Suppliers"
          value={formatNumber(kpi.count)}
          icon={<Users />}
          tone="wine"
          loading={list.loading && !list.data}
        />
        <MiniStat
          label="With balance (page)"
          value={formatNumber(kpi.withBalance)}
          icon={<Scale />}
          tone="amber"
          loading={list.loading && !list.data}
          active={withBalance}
          onClick={() => setWithBalance((v) => !v)}
        />
        <MiniStat
          label="Owed (page)"
          value={formatCompactCurrency(kpi.balance)}
          icon={<Building2 />}
          tone="gold"
          loading={list.loading && !list.data}
        />
        <MiniStat
          label="Open orders (page)"
          value={formatNumber(kpi.openOrders)}
          icon={<Building2 />}
          tone="sky"
          loading={list.loading && !list.data}
        />
      </div>

      <Card className="overflow-hidden p-0">
        <FilterBar>
          <SearchInput
            value={listQuery.search}
            onChange={listQuery.setSearch}
            placeholder="Search name, phone, GSTIN or contact"
          />
          <Select
            aria-label="Status"
            value={status}
            onChange={(e) => setStatus(e.target.value as SupplierStatus | '')}
            wrapperClassName="sm:w-40"
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </Select>
          <Select
            aria-label="Balance filter"
            value={withBalance ? 'balance' : ''}
            onChange={(e) => setWithBalance(e.target.value === 'balance')}
            wrapperClassName="sm:w-44"
          >
            <option value="">All balances</option>
            <option value="balance">With balance due</option>
          </Select>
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
            icon: <Users />,
            title: listQuery.debouncedSearch || status || withBalance ? 'No suppliers match your filters' : 'No suppliers yet',
            description: canCreate
              ? 'Add distributors and wholesalers you buy from.'
              : 'Suppliers visible to you will appear here.',
            action:
              canCreate && !listQuery.debouncedSearch && !status && !withBalance ? (
                <Button
                  icon={<Plus className="size-4" />}
                  onClick={() => {
                    setEditing(null)
                    setFormOpen(true)
                  }}
                >
                  Add supplier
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

      <SupplierFormModal
        open={formOpen}
        supplier={editing}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          setFormOpen(false)
          toast.success(editing ? 'Supplier updated' : 'Supplier created', saved.name)
          await list.reload()
          setDetail(saved)
          setDetailOpen(true)
        }}
      />

      <SupplierDetailModal
        open={detailOpen}
        supplier={detail}
        onClose={() => {
          setDetailOpen(false)
          setDetail(null)
        }}
        onChanged={async (updated) => {
          setDetail(updated)
          await list.reload()
        }}
        onEdit={(row) => {
          setDetailOpen(false)
          setEditing(row)
          setFormOpen(true)
        }}
        onDeleted={async () => {
          setDetailOpen(false)
          setDetail(null)
          await list.reload()
        }}
      />
    </>
  )
}
