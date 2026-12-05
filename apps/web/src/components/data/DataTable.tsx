import { ArrowDown, ArrowUp, ChevronsUpDown, Inbox } from 'lucide-react'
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
}: DataTableProps<T>) {
  const cell = dense ? 'px-3 py-2' : 'px-4 py-3'
  const gridCell = bordered
    ? 'border border-zinc-300 dark:border-zinc-600'
    : undefined
  const showSkeleton = loading && !rows?.length

  if (error && !rows?.length) {
    return <ErrorState message={errorMessage(error)} onRetry={onRetry} />
  }

  return (
    <div className={cn('relative', className)}>
      <div className="overflow-x-auto overscroll-x-contain">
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
