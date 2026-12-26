import { ArrowDown, ArrowUp, ChevronDown, ChevronsUpDown, Inbox } from 'lucide-react'
import type { ReactNode } from 'react'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Pagination } from '@/components/ui/Misc'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/format'

export interface Column<T> {
  key: string
  header: ReactNode
  render?: (row: T, index: number) => ReactNode
  align?: 'left' | 'right' | 'center'
  className?: string
  /** Server-side sort key; the column header becomes a sort toggle. */
  sortKey?: string
  /** Hidden below the `md` breakpoint to keep tables readable on phones. */
  hideOnMobile?: boolean
}

export interface SortState {
  key: string
  dir: 'asc' | 'desc'
}

interface DataTableProps<T> {
  columns: Column<T>[]
  rows: T[] | null | undefined
  rowKey: (row: T) => string
  loading?: boolean
  error?: unknown
  onRetry?: () => void
  empty?: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }
  pagination?: { page: number; pageSize: number; total: number; onChange: (page: number) => void }
  onRowClick?: (row: T) => void
  sort?: SortState | null
  onSort?: (sort: SortState) => void
  rowClassName?: (row: T) => string | undefined
  /** Rendered as a final row, e.g. column totals. */
  footer?: ReactNode
  className?: string
  dense?: boolean
  /** Excel-style horizontal + vertical cell borders. */
  bordered?: boolean
  /** Keep header row visible while scrolling a parent overflow container. */
  stickyHeader?: boolean
}

const alignClass = (align: Column<unknown>['align']) =>
  align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left'

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  error,
  onRetry,
  empty,
  pagination,
  onRowClick,
  sort,
  onSort,
  rowClassName,
  footer,
  className,
  dense,
  bordered,
  stickyHeader,
}: DataTableProps<T>) {
  const cell = dense ? 'px-3 py-2' : 'px-4 py-3'
  const gridCell = bordered
    ? 'border border-zinc-300 dark:border-zinc-600'
    : undefined
  const showSkeleton = loading && rows == null

  if (error && !rows?.length) {
    return <ErrorState message={errorMessage(error)} onRetry={onRetry} />
  }

  // Phones get a stacked card list instead of a sideways-scrolling table (Excel-style grids keep the table).
  const useCards = !bordered
  const labelled = (column: Column<T>) => typeof column.header === 'string' && column.header.trim() !== ''
  const [titleColumn, ...restColumns] = columns
  const cardColumns = restColumns
  const actionColumns = cardColumns.filter((c) => !labelled(c))
  const dataColumns = cardColumns.filter((c) => labelled(c) && !c.hideOnMobile)
  // Secondary columns (hideOnMobile) tuck into an expandable "More details" so cards stay short.
  const moreColumns = cardColumns.filter((c) => labelled(c) && c.hideOnMobile)
  const renderCell = (column: Column<T>, row: T, index: number) =>
    column.render ? column.render(row, index) : String((row as Record<string, unknown>)[column.key] ?? '—')

  return (
    <div className={cn('relative', className)}>
      {useCards && !showSkeleton && !!rows?.length && (
        <ul className="divide-y divide-zinc-100 md:hidden dark:divide-white/5">
          {rows.map((row, index) => (
            <li
              key={rowKey(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={cn(
                // Long names wrap on cards instead of being cut off with an ellipsis.
                'px-4 py-3.5 transition-colors [&_.truncate]:overflow-visible [&_.truncate]:text-clip [&_.truncate]:whitespace-normal',
                onRowClick && 'cursor-pointer active:bg-wine-50/60 dark:active:bg-white/[0.04]',
                rowClassName?.(row),
              )}
            >
              <div className="flex items-start justify-between gap-3">
                {titleColumn && (
                  <div className="min-w-0 flex-1 text-sm font-medium break-words text-zinc-900 dark:text-zinc-100">
                    {renderCell(titleColumn, row, index)}
                  </div>
                )}
                {actionColumns.length > 0 && (
                  <div className="-my-1 -mr-1 flex shrink-0 items-center gap-1" onClick={(event) => event.stopPropagation()}>
                    {actionColumns.map((column) => (
                      <div key={column.key}>{renderCell(column, row, index)}</div>
                    ))}
                  </div>
                )}
              </div>
              {dataColumns.length > 0 && (
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl bg-zinc-50/80 p-3 dark:bg-white/[0.03]">
                  {dataColumns.map((column) => (
                    <div key={column.key} className="min-w-0">
                      <dt className="text-[10px] font-semibold tracking-wider text-zinc-400 uppercase dark:text-zinc-500">
                        {column.header}
                      </dt>
                      <dd className="mt-0.5 text-[13px] font-medium break-words text-zinc-800 dark:text-zinc-200">
                        {renderCell(column, row, index)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {moreColumns.length > 0 && (
                <details className="group mt-2" onClick={(event) => event.stopPropagation()}>
                  <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-semibold text-wine-700 dark:text-wine-300 [&::-webkit-details-marker]:hidden">
                    <span className="group-open:hidden">More details</span>
                    <span className="hidden group-open:inline">Hide details</span>
                    <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
                  </summary>
                  <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl bg-zinc-50/80 p-3 dark:bg-white/[0.03]">
                    {moreColumns.map((column) => (
                      <div key={column.key} className="min-w-0">
                        <dt className="text-[10px] font-semibold tracking-wider text-zinc-400 uppercase dark:text-zinc-500">
                          {column.header}
                        </dt>
                        <dd className="mt-0.5 text-[13px] font-medium break-words text-zinc-800 dark:text-zinc-200">
                          {renderCell(column, row, index)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      {useCards && !showSkeleton && !!rows?.length && !!footer && (
        <div className="overflow-x-auto border-t-2 border-zinc-200 bg-zinc-50/70 md:hidden dark:border-white/10 dark:bg-white/[0.02]">
          <table className="w-full min-w-full text-xs font-semibold">
            <tfoot>{footer}</tfoot>
          </table>
        </div>
      )}
      {useCards && showSkeleton && (
        <div className="space-y-3 p-4 md:hidden">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-full" />
            </div>
          ))}
        </div>
      )}
      <div className={cn('overflow-x-auto overscroll-x-contain', useCards && 'hidden md:block')}>
        <table
          className={cn(
            'w-full min-w-full text-xs sm:text-sm',
            bordered && 'border-collapse border border-zinc-300 dark:border-zinc-600',
          )}
        >
          <thead>
            <tr
              className={cn(
                bordered
                  ? 'bg-sky-50 dark:bg-sky-950/40'
                  : 'border-b border-zinc-100 bg-zinc-50/70 dark:border-white/5 dark:bg-white/[0.02]',
              )}
            >
              {columns.map((column) => {
                const active = sort && column.sortKey && sort.key === column.sortKey
                return (
                  <th
                    key={column.key}
                    scope="col"
                    className={cn(
                      cell,
                      gridCell,
                      stickyHeader && 'sticky top-0 z-10 bg-sky-50 dark:bg-sky-950/90',
                      'text-xs font-semibold tracking-wide whitespace-nowrap text-zinc-500 uppercase dark:text-zinc-400',
                      bordered && 'text-zinc-700 dark:text-zinc-200',
                      alignClass(column.align),
                      column.hideOnMobile && 'hidden md:table-cell',
                      column.className,
                    )}
                  >
                    {column.sortKey && onSort ? (
                      <button
                        type="button"
                        onClick={() =>
                          onSort({ key: column.sortKey!, dir: active && sort?.dir === 'asc' ? 'desc' : 'asc' })
                        }
                        className="inline-flex items-center gap-1 uppercase transition hover:text-zinc-800 dark:hover:text-zinc-200"
                      >
                        {column.header}
                        {active ? (
                          sort?.dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />
                        ) : (
                          <ChevronsUpDown className="size-3 opacity-50" />
                        )}
                      </button>
                    ) : (
                      column.header
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody className={cn(!bordered && 'divide-y divide-zinc-100 dark:divide-white/5')}>
            {showSkeleton
              ? Array.from({ length: 6 }, (_, i) => (
                  <tr key={i}>
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        className={cn(cell, gridCell, column.hideOnMobile && 'hidden md:table-cell')}
                      >
                        <Skeleton className="h-4 w-full max-w-[160px]" />
                      </td>
                    ))}
                  </tr>
                ))
              : rows?.map((row, index) => (
                  <tr
                    key={rowKey(row)}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={cn(
                      'transition-colors',
                      onRowClick && 'cursor-pointer hover:bg-wine-50/40 dark:hover:bg-white/[0.03]',
                      bordered && 'odd:bg-white even:bg-zinc-50/80 dark:odd:bg-transparent dark:even:bg-white/[0.02]',
                      rowClassName?.(row),
                    )}
                  >
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        className={cn(
                          cell,
                          gridCell,
                          'align-middle text-zinc-700 dark:text-zinc-300',
                          alignClass(column.align),
                          column.hideOnMobile && 'hidden md:table-cell',
                          column.className,
                        )}
                      >
                        {column.render ? column.render(row, index) : String((row as Record<string, unknown>)[column.key] ?? '—')}
                      </td>
                    ))}
                  </tr>
                ))}
          </tbody>
          {footer && !showSkeleton && rows?.length ? (
            <tfoot
              className={cn(
                'font-semibold',
                bordered
                  ? 'bg-sky-50 dark:bg-sky-950/40'
                  : 'border-t-2 border-zinc-200 bg-zinc-50/70 dark:border-white/10 dark:bg-white/[0.02]',
              )}
            >
              {footer}
            </tfoot>
          ) : null}
        </table>
      </div>
      {!showSkeleton && !rows?.length && (
        <EmptyState icon={empty?.icon ?? <Inbox />} title={empty?.title ?? 'Nothing here yet'} description={empty?.description} action={empty?.action} />
      )}
      {loading && !!rows?.length && <div className="absolute inset-x-0 top-0 h-0.5 animate-pulse bg-wine-500/60" />}
      {pagination && <Pagination {...pagination} />}
    </div>
  )
}
