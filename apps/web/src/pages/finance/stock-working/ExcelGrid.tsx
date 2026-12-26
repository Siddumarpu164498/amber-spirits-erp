import { memo, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { cn } from '@/lib/format'
import type { CellValue, StockWorkingRecord } from '@/types/stock-working'
import { displayCell, editableText } from './cells'
import type { GridColumn } from './reports'

export interface GridRow {
  /** Record id, or a draft key for rows typed in but not saved yet. */
  key: string
  record?: StockWorkingRecord
  /** Edited cells (typed text) for this row; identity changes only when this row is edited. */
  drafts?: Record<string, string>
  isNew: boolean
  deleted: boolean
}

/** Cell height (32px input) plus its bottom border; rows outside the viewport are not rendered. */
const ROW_HEIGHT = 33
const OVERSCAN = 12

interface ExcelGridProps {
  columns: GridColumn[]
  rows: GridRow[]
  extraKeys: string[]
  /** Errors keyed `${rowKey}.${columnKey}`. */
  errors: Record<string, string>
  onCellChange: (rowKey: string, columnKey: string, text: string) => void
  canEditExisting: boolean
  footer?: { label: string; columnKey: string; value: string }
  loading?: boolean
  sort: { key: string; dir: 'asc' | 'desc' } | null
  onSort: (columnKey: string) => void
}

export function ExcelGrid({
  columns,
  rows,
  extraKeys,
  errors,
  onCellChange,
  canEditExisting,
  footer,
  loading,
  sort,
  onSort,
}: ExcelGridProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, height: 800 })
  const measure = () => {
    const node = containerRef.current
    if (!node) return
    // Snapped to whole rows so scrolling re-renders once per row at most.
    const top = Math.floor(node.scrollTop / ROW_HEIGHT)
    const height = node.clientHeight
    setView((current) => (current.top === top && current.height === height ? current : { top, height }))
  }
  useLayoutEffect(() => {
    const node = containerRef.current
    if (!node) return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const visibleCount = Math.ceil(view.height / ROW_HEIGHT) + OVERSCAN * 2
  const first = Math.max(0, Math.min(view.top - OVERSCAN, rows.length - visibleCount))
  const last = Math.min(rows.length, first + visibleCount)
  const tableWidth = columns.reduce((sum, column) => sum + column.width, 0) + extraKeys.length * 140

  const moveFocus = (event: KeyboardEvent<HTMLInputElement>) => {
    const target = event.currentTarget
    const row = Number(target.dataset.row)
    const col = Number(target.dataset.col)
    let next: [number, number] | null = null
    if (event.key === 'Enter' || event.key === 'ArrowDown') next = [event.shiftKey && event.key === 'Enter' ? row - 1 : row + 1, col]
    else if (event.key === 'ArrowUp') next = [row - 1, col]
    else if (event.key === 'ArrowRight' && target.selectionStart === target.value.length) next = [row, col + 1]
    else if (event.key === 'ArrowLeft' && target.selectionEnd === 0) next = [row, col - 1]
    if (!next) return
    const cell = containerRef.current?.querySelector<HTMLInputElement>(`input[data-row="${next[0]}"][data-col="${next[1]}"]`)
    if (cell) {
      event.preventDefault()
      cell.focus()
      cell.select()
    }
  }

  return (
    <div
      ref={containerRef}
      onScroll={measure}
      className={cn('stock-grid relative max-h-[68vh] scroll-py-12 overflow-auto bg-white text-black', loading && 'opacity-60')}
      aria-busy={loading}
    >
      <table
        className="border-separate border-spacing-0 text-[13px]"
        style={{ tableLayout: 'fixed', width: tableWidth, minWidth: '100%' }}
      >
        <colgroup>
          {columns.map((column) => (
            <col key={column.key} style={{ width: column.width }} />
          ))}
          {extraKeys.map((key) => (
            <col key={`extra-${key}`} style={{ width: 140 }} />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-20">
          <tr>
            {columns.map((column, colIndex) => (
              <th
                key={column.key}
                aria-sort={sort?.key === column.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                className={cn(
                  'border-y border-r border-black bg-white p-0 font-bold',
                  colIndex === 0 && 'sticky left-0 z-30 border-l',
                )}
              >
                <button
                  type="button"
                  onClick={() => onSort(column.key)}
                  title={`Sort by ${column.label}`}
                  className={cn(
                    'flex w-full items-center gap-1 px-2 py-2 hover:bg-zinc-100 focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:outline-none focus-visible:ring-inset',
                    isNumeric(column) && 'justify-end',
                  )}
                >
                  <span className="truncate">
                    {column.label}
                    {column.required && <span className="text-red-600"> *</span>}
                  </span>
                  {sort?.key !== column.key ? (
                    <ArrowUpDown className="size-3 shrink-0 text-zinc-400" />
                  ) : sort.dir === 'asc' ? (
                    <ArrowUp className="size-3 shrink-0" />
                  ) : (
                    <ArrowDown className="size-3 shrink-0" />
                  )}
                </button>
              </th>
            ))}
            {extraKeys.map((key) => (
              <th key={`extra-${key}`} className="border-y border-r border-black bg-zinc-50 px-2 py-2 text-left font-bold text-zinc-600" title="Extra column kept from the uploaded file">
                <span className="block truncate">{key}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {first > 0 && <SpacerRow height={first * ROW_HEIGHT} span={columns.length + extraKeys.length} />}
          {rows.slice(first, last).map((row, i) => (
            <GridRowView
              key={row.key}
              row={row}
              index={first + i}
              columns={columns}
              extraKeys={extraKeys}
              errorText={rowErrorText(errors, row.key)}
              errors={errors}
              editable={row.isNew || canEditExisting}
              onCellChange={onCellChange}
              onKeyDown={moveFocus}
            />
          ))}
          {last < rows.length && <SpacerRow height={(rows.length - last) * ROW_HEIGHT} span={columns.length + extraKeys.length} />}
        </tbody>
        {footer && (() => {
          const valueIndex = columns.findIndex((column) => column.key === footer.columnKey)
          const valueCol = valueIndex >= 0 ? valueIndex : columns.length - 1
          return (
            <tfoot className="sticky bottom-0 z-20">
              <tr>
                {valueCol > 0 && (
                  <td colSpan={valueCol} className="border-x border-y border-black bg-white px-2 py-2 text-right font-bold">
                    {footer.label}
                  </td>
                )}
                {columns.slice(valueCol > 0 ? valueCol : 0).map((column) => (
                  <td
                    key={column.key}
                    className={cn(
                      'border-y border-r border-black bg-white px-2 py-2 font-bold',
                      column.key === footer.columnKey && 'text-right tabular-nums',
                    )}
                  >
                    {column.key === footer.columnKey ? footer.value : ''}
                  </td>
                ))}
                {extraKeys.map((key) => (
                  <td key={`extra-${key}`} className="border-y border-r border-black bg-white" />
                ))}
              </tr>
            </tfoot>
          )
        })()}
      </table>
    </div>
  )
}

function SpacerRow({ height, span }: { height: number; span: number }) {
  return (
    <tr aria-hidden>
      <td colSpan={span} style={{ height, padding: 0 }} />
    </tr>
  )
}

const isNumeric = (column: GridColumn) => column.type === 'number' || column.type === 'integer'

/** Joined error messages for one row, so a row re-renders only when its own errors change. */
function rowErrorText(errors: Record<string, string>, rowKey: string) {
  const prefix = `${rowKey}.`
  let text = ''
  for (const key in errors) if (key.startsWith(prefix)) text += `${key}=${errors[key]};`
  return text
}

interface GridRowViewProps {
  row: GridRow
  index: number
  columns: GridColumn[]
  extraKeys: string[]
  errorText: string
  errors: Record<string, string>
  editable: boolean
  onCellChange: (rowKey: string, columnKey: string, text: string) => void
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
}

const GridRowView = memo(
  function GridRowView({ row, index, columns, extraKeys, errors, editable, onCellChange, onKeyDown }: GridRowViewProps) {
    const record = row.record
    const origin = record
      ? record.source === 'upload'
        ? `Imported from ${record.source_filename ?? 'Excel'}${record.source_sheet ? `, sheet "${record.source_sheet}"` : ''}${record.source_row ? `, row ${record.source_row}` : ''}`
        : `Entered manually${record.updated_by_name ? ` · last saved by ${record.updated_by_name}` : ''}`
      : 'New row — fill it in and press Save'
    return (
      <tr className="group">
        {columns.map((column, col) => {
          const original = record ? (record[column.key] as CellValue) : null
          const draft = row.drafts?.[column.key]
          const error = errors[`${row.key}.${column.key}`]
          return (
            <td
              key={column.key}
              className={cn(
                'border-r border-b border-black p-0',
                error ? 'bg-red-100' : draft !== undefined ? 'bg-amber-50' : 'bg-white',
                col === 0 && 'sticky left-0 z-10 border-l',
              )}
              title={col === 0 ? origin : error}
            >
              <GridCell
                column={column}
                original={original}
                draft={draft}
                readOnly={!editable}
                struck={false}
                row={index}
                col={col}
                invalid={!!error}
                onChange={(text) => onCellChange(row.key, column.key, text)}
                onKeyDown={onKeyDown}
              />
            </td>
          )
        })}
        {extraKeys.map((key) => {
          const value = record?.extra?.[key]
          return (
            <td key={`extra-${key}`} className="truncate border-r border-b border-black bg-zinc-50 px-2 py-1 text-zinc-600" title={value === undefined ? undefined : String(value)}>
              {value === undefined ? '' : typeof value === 'number' ? value.toLocaleString('en-IN') : value}
            </td>
          )
        })}
      </tr>
    )
  },
  (previous, next) =>
    previous.row.record === next.row.record &&
    previous.row.drafts === next.row.drafts &&
    previous.index === next.index &&
    previous.errorText === next.errorText &&
    previous.columns === next.columns &&
    previous.extraKeys === next.extraKeys &&
    previous.editable === next.editable &&
    previous.onCellChange === next.onCellChange,
)

interface GridCellProps {
  column: GridColumn
  original: CellValue
  draft: string | undefined
  readOnly: boolean
  struck: boolean
  row: number
  col: number
  invalid: boolean
  onChange: (text: string) => void
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
}

function GridCell({ column, original, draft, readOnly, struck, row, col, invalid, onChange, onKeyDown }: GridCellProps) {
  const [focused, setFocused] = useState(false)
  const [startText, setStartText] = useState('')
  const editing = editableText(column.type, original)
  const value = draft ?? (focused ? editing : displayCell(column.type, original, column.scale))
  return (
    <input
      value={value}
      readOnly={readOnly}
      data-row={row}
      data-col={col}
      aria-label={column.label}
      aria-invalid={invalid || undefined}
      placeholder={focused && column.type === 'date' ? 'DD-MM-YYYY' : undefined}
      inputMode={column.type === 'number' || column.type === 'integer' ? 'decimal' : undefined}
      onFocus={(event) => {
        setFocused(true)
        setStartText(draft ?? editing)
        requestAnimationFrame(() => event.target.select())
      }}
      onBlur={() => setFocused(false)}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !readOnly) {
          onChange(startText)
          event.currentTarget.blur()
          return
        }
        onKeyDown(event)
      }}
      className={cn(
        'block h-8 w-full bg-transparent px-2 text-black outline-none placeholder:text-zinc-400',
        struck && 'text-red-800 line-through',
        'focus:relative focus:z-[5] focus:ring-2 focus:ring-inset focus:ring-emerald-600',
        (column.type === 'number' || column.type === 'integer') && 'text-right tabular-nums',
        readOnly && 'cursor-default',
      )}
    />
  )
}