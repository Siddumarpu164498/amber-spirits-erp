import { ArrowDownToLine, ArrowUpFromLine, ClipboardList, PackagePlus, TriangleAlert } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { DataTable } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { DateRangeFilter, FilterBar, rangeParams, SearchInput, type DateRangeValue } from '@/components/data/Filters'
import { humanize } from '@/components/data/Stats'
import { Card } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { inventoryService } from '@/services/inventory.service'
import { ALL_MOVEMENT_TYPES, DAMAGED_TYPES, INWARD_TYPES, OUTWARD_TYPES, movementColumns } from './shared'

type Mode = 'all' | 'inward' | 'outward' | 'damaged'

const MODE_META: Record<Mode, { title: string; filename: string; types: readonly string[]; icon: ReactNode; hint?: ReactNode }> = {
  all: { title: 'Stock movements', filename: 'stock-movements', types: ALL_MOVEMENT_TYPES, icon: <ClipboardList /> },
  inward: {
    title: 'Inward movements',
    filename: 'inward-movements',
    types: INWARD_TYPES,
    icon: <ArrowDownToLine />,
    hint: (
      <div className="flex flex-wrap items-center gap-3 border-b border-zinc-100 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-900 dark:border-white/5 dark:bg-emerald-500/10 dark:text-emerald-200">
        <span>Purchases, openings, transfer-ins and imports add stock.</span>
        <Link
          to="/purchases"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-medium text-emerald-900 transition hover:bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-100"
        >
          <PackagePlus className="size-3.5" />
          Go to Purchases
        </Link>
      </div>
    ),
  },
  outward: {
    title: 'Outward movements',
    filename: 'outward-movements',
    types: OUTWARD_TYPES,
    icon: <ArrowUpFromLine />,
    hint: (
      <p className="border-b border-zinc-100 bg-amber-50/70 px-4 py-3 text-sm text-amber-900 dark:border-white/5 dark:bg-amber-500/10 dark:text-amber-200">
        Sales, damage, expiry and transfer-outs reduce stock.
      </p>
    ),
  },
  damaged: {
    title: 'Damage & expiry',
    filename: 'damaged-expired',
    types: DAMAGED_TYPES,
    icon: <TriangleAlert />,
    hint: (
      <p className="border-b border-zinc-100 bg-red-50/70 px-4 py-3 text-sm text-red-800 dark:border-white/5 dark:bg-red-500/10 dark:text-red-200">
        Write-offs posted as damage or expiry. Use Adjustments to record new losses.
      </p>
    ),
  },
}

export function MovementsTab({ mode = 'all' }: { mode?: Mode }) {
  const meta = MODE_META[mode]
  const [type, setType] = useState('')
  const [range, setRange] = useState<DateRangeValue>({ range: 'last_30_days' })
  const list = useListQuery([type, range.range, range.from, range.to, mode])
  const typeOptions = meta.types
  const filterClientSide = mode !== 'all' && !type

  const movements = useAsync(
    () =>
      inventoryService.movements({
        ...list.params,
        pageSize: filterClientSide ? Math.max(list.pageSize, 100) : list.pageSize,
        type: type || undefined,
        ...rangeParams(range),
      }),
    [list.params.page, list.params.pageSize, list.params.search, list.params.branch_id, type, range, mode, filterClientSide],
  )

  const rows = useMemo(() => {
    const data = movements.data?.data ?? []
    if (!filterClientSide) return data
    const allowed = new Set(typeOptions)
    return data.filter((r) => allowed.has(r.movement_type))
  }, [movements.data, filterClientSide, typeOptions])

  return (
    <Card>
      <FilterBar
        actions={
          <ExportMenu
            meta={{ title: meta.title, filename: meta.filename }}
            columns={[
              { key: 'when', header: 'When', value: (r) => r.created_at },
              { key: 'sku', header: 'SKU', value: (r) => r.sku },
              { key: 'product', header: 'Product', value: (r) => r.product_name },
              { key: 'branch', header: 'Branch', value: (r) => r.branch_name },
              { key: 'type', header: 'Type', value: (r) => r.movement_type },
              { key: 'change', header: 'Change', value: (r) => r.quantity_change },
              { key: 'balance', header: 'Balance', value: (r) => r.balance_after },
              { key: 'notes', header: 'Notes', value: (r) => r.notes ?? '' },
              { key: 'user', header: 'User', value: (r) => r.user_name ?? '' },
            ]}
            load={async () => {
              const all = await inventoryService.movements({
                page: 1,
                pageSize: 5000,
                search: list.debouncedSearch || undefined,
                type: type || undefined,
                ...list.branch,
                ...rangeParams(range),
              })
              if (mode === 'all' || type) return all.data
              const allowed = new Set(typeOptions)
              return all.data.filter((r) => allowed.has(r.movement_type))
            }}
          />
        }
      >
        <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search product, SKU or notes" />
        <Select aria-label="Movement type" value={type} onChange={(e) => setType(e.target.value)} wrapperClassName="sm:w-44">
          <option value="">{mode === 'all' ? 'All types' : `All ${mode}`}</option>
          {typeOptions.map((t) => (
            <option key={t} value={t}>
              {humanize(t)}
            </option>
          ))}
        </Select>
        <DateRangeFilter value={range} onChange={setRange} />
      </FilterBar>

      {meta.hint}

      {filterClientSide && (
        <p className="border-b border-zinc-100 px-4 py-2 text-xs text-zinc-500 dark:border-white/5">
          Showing recent matching movements on this page. Pick a specific type for exact server filtering.
        </p>
      )}

      <DataTable
        columns={movementColumns()}
        rows={rows}
        rowKey={(r) => String(r.id)}
        loading={movements.loading}
        error={movements.error}
        onRetry={movements.reload}
        empty={{ icon: meta.icon, title: `No ${mode === 'all' ? '' : `${mode} `}movements`, description: 'Stock ledger entries will appear here as stock changes.' }}
        pagination={
          !filterClientSide && movements.data
            ? {
                page: movements.data.pagination.page,
                pageSize: movements.data.pagination.pageSize,
                total: movements.data.pagination.total,
                onChange: list.setPage,
              }
            : undefined
        }
      />
    </Card>
  )
}
