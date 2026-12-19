import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Card } from '@/components/ui/Card'
import { ErrorState, Skeleton } from '@/components/ui/Feedback'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { financeCostSheetsService } from '@/services/finance-materials.service'
import type { CostSheetLine, CostSheetSize } from '@/types/finance-materials'
import {
  CS_BODY,
  CS_BORDER,
  CS_HEAD,
  CS_INPUT,
  CS_LABEL,
  CS_STICKY,
  CS_STICKY_HEAD,
  CS_CAPTION,
  CS_EMPTY_CELL,
  CS_FOOTER,
  CS_SECTION_RULE,
  CS_SHELL,
  CS_STICKY_SUB,
  CS_SUBTOTAL,
  CS_TABLE,
} from './costSheetGridTheme'
import { COST_SHEET_ROWS, WORKBOOK_SIZE_CODES, type CostSheetRowDef } from './costSheetTemplate'
import { sanitize } from '@/lib/inputRules'

type CellKey = `${string}_${string}`

function cellKey(lineKey: string, sizeCode: string): CellKey {
  return `${lineKey}_${sizeCode}`
}

function parseNum(raw: string): number | null {
  const t = raw.trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

function formatNum(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return ''
  return String(n)
}

/** `computed` is Qty × Rate worked out by the server; it is shown when no value has been typed. */
type CellDraft = { qty: string; rate: string; value: string; computed: string; lineId?: string }

const numCol = 'min-w-[3.5rem] w-[3.75rem] max-w-[5rem]'
const labelCol = 'min-w-[10.5rem] max-w-[14rem]'

function displayCell(raw: string, readOnly: boolean, dashZero?: boolean): string {
  if (dashZero && readOnly && (!raw.trim() || raw.trim() === '0')) return '–'
  if (!readOnly || !raw.trim()) return raw
  const n = Number(raw.replace(/,/g, ''))
  if (!Number.isFinite(n)) return raw
  return formatNumber(n)
}

export function costSheetTitle(brand: string, product: string, mrp: number | null) {
  const mrpPart = mrp != null ? `MRP-${formatNumber(mrp)}` : 'MRP'
  const label = (product.trim() || brand.trim()).toUpperCase()
  return label ? `${mrpPart} (${label})` : mrpPart
}

export function CostSheetGridBlock({
  sheetId,
  placeholder,
  caption,
}: {
  sheetId: string | null
  placeholder?: string
  /** Short label shown above the grid (e.g. product name). */
  caption?: string
}) {
  const { can } = useAuth()
  const toast = useToast()
  const canEdit = can('cost_sheets.update') || can('finance.update')
  const detail = useAsync(
    () => (sheetId ? financeCostSheetsService.get(sheetId) : Promise.reject(new Error('no-sheet'))),
    [sheetId],
  )

  if (!sheetId) {
    return (
      <Card className="flex min-h-[24rem] flex-col items-center justify-center border-2 border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-500 dark:border-zinc-600 dark:text-zinc-400">
        {placeholder ?? 'Select a cost sheet'}
      </Card>
    )
  }

  if (detail.loading && !detail.data) {
    return <Skeleton className="h-[32rem] w-full rounded-lg" />
  }

  if (detail.error) {
    return (
      <Card className="border-2 border-zinc-800 p-4 dark:border-zinc-600">
        <ErrorState message={errorMessage(detail.error)} onRetry={detail.reload} />
      </Card>
    )
  }

  return (
    <CostSheetGridLoaded sheetId={sheetId} canEdit={canEdit} detail={detail} toast={toast} caption={caption} />
  )
}

function CostSheetGridLoaded({
  sheetId,
  canEdit,
  detail,
  toast,
  caption,
}: {
  sheetId: string
  canEdit: boolean
  detail: ReturnType<typeof useAsync<Awaited<ReturnType<typeof financeCostSheetsService.get>>>>
  toast: ReturnType<typeof useToast>
  caption?: string
}) {
  const sheet = detail.data?.data.sheet
  const sizes = detail.data?.data.sizes ?? []
  const lines = detail.data?.data.lines ?? []
  const editable = sheet?.status === 'draft' && canEdit

  const sizeByCode = useMemo(() => {
    const m = new Map<string, CostSheetSize>()
    for (const s of sizes) m.set(s.size_code, s)
    return m
  }, [sizes])

  const displaySizes = useMemo(() => {
    const picked: CostSheetSize[] = []
    for (const code of WORKBOOK_SIZE_CODES) {
      const s = sizeByCode.get(code)
      if (s) picked.push(s)
    }
    return picked.length ? picked : sizes.filter((s) => ['1000', '750', '180'].includes(s.size_code))
  }, [sizeByCode, sizes])

  const lineIndex = useMemo(() => {
    const m = new Map<string, CostSheetLine>()
    for (const line of lines) {
      const size = sizes.find((s) => s.id === line.size_id)
      if (!size) continue
      const key =
        (line.line_key && line.line_key !== '' ? line.line_key : null) ??
        COST_SHEET_ROWS.find((r) => r.label.toLowerCase() === line.material_name.toLowerCase())?.line_key ??
        line.material_name.toLowerCase().replace(/\s+/g, '_')
      m.set(cellKey(key, size.size_code), line)
    }
    return m
  }, [lines, sizes])

  const [draft, setDraft] = useState<Record<CellKey, CellDraft>>({})
  // One pending save per cell, so typing in the next cell never cancels the previous cell's save.
  const saveTimers = useRef(new Map<CellKey, ReturnType<typeof setTimeout>>())

  useEffect(() => {
    const next: Record<CellKey, CellDraft> = {}
    for (const row of COST_SHEET_ROWS) {
      if (row.kind === 'section') continue
      for (const size of displaySizes) {
        const k = cellKey(row.line_key, size.size_code)
        const line = lineIndex.get(k)
        next[k] = {
          qty: formatNum(line?.qty ?? null),
          rate: formatNum(line?.rate ?? null),
          value: formatNum(line?.value_entered ?? null),
          computed: formatNum(line?.value_computed ?? null),
          lineId: line?.id,
        }
      }
    }
    setDraft(next)
  }, [displaySizes, lineIndex])

  const persistCell = useCallback(
    async (row: CostSheetRowDef, size: CostSheetSize, cell: CellDraft) => {
      if (!editable) return
      const qty = parseNum(cell.qty)
      const rate = parseNum(cell.rate)
      const value = parseNum(cell.value)
      const k = cellKey(row.line_key, size.size_code)
      try {
        if (cell.lineId) {
          const res = await financeCostSheetsService.updateLine(cell.lineId, { qty, rate, value_entered: value })
          setDraft((d) => ({ ...d, [k]: { ...d[k], computed: formatNum(res.value_computed) } }))
        } else if (qty != null || rate != null || value != null) {
          const res = await financeCostSheetsService.addLine(sheetId, {
            size_id: size.id,
            section: row.section,
            material_name: row.label,
            line_key: row.line_key,
            sort_order: row.sort_order,
            qty,
            rate,
            value_entered: value,
          })
          setDraft((d) => ({ ...d, [k]: { ...d[k], lineId: res.id, computed: formatNum(res.value_computed) } }))
        }
      } catch (err) {
        toast.error('Could not save', errorMessage(err))
        void detail.reload()
      }
    },
    [detail, editable, sheetId, toast],
  )

  const scheduleSave = useCallback(
    (row: CostSheetRowDef, size: CostSheetSize, cell: CellDraft) => {
      if (!editable) return
      const k = cellKey(row.line_key, size.size_code)
      const timers = saveTimers.current
      const pending = timers.get(k)
      if (pending) clearTimeout(pending)
      timers.set(k, setTimeout(() => {
        timers.delete(k)
        void persistCell(row, size, cell)
      }, 600))
    },
    [editable, persistCell],
  )

  const patchCell = (
    row: CostSheetRowDef,
    size: CostSheetSize,
    field: keyof Pick<CellDraft, 'qty' | 'rate' | 'value'>,
    raw: string,
  ) => {
    const k = cellKey(row.line_key, size.size_code)
    setDraft((prev) => {
      const cell = { ...prev[k], [field]: raw }
      scheduleSave(row, size, cell)
      return { ...prev, [k]: cell }
    })
  }

  const productName = sheet?.product_name ?? ''
  const title = costSheetTitle(sheet?.brand ?? '', productName, sheet?.mrp ?? null)
  const colSpan = 1 + displaySizes.length * 3
  const valueOnlyRow = (row: CostSheetRowDef) =>
    row.kind === 'subtotal' ||
    row.line_key === 'interest' ||
    row.line_key === 'manpower' ||
    row.line_key === 'miscellaneous' ||
    row.line_key === 'marketing' ||
    row.line_key === 'overhead_total' ||
    row.line_key === 'basic_price' ||
    row.line_key === 'gross_margin' ||
    row.line_key === 'net_margin' ||
    row.line_key === 'bottling_charges' ||
    row.line_key === 'freight_loading' ||
    row.line_key === 'blend' ||
    row.line_key === 'cash_discount' ||
    row.line_key === 'mono_carton'

  const statusHint =
    sheet?.status === 'draft'
      ? 'Draft — edit Qty, Rate or Value; scroll horizontally for all bottle sizes.'
      : `Read-only (${sheet?.status})`

  return (
    <div className={CS_SHELL}>
      {caption ? <p className={CS_CAPTION}>{caption}</p> : null}
      <div className="overflow-x-auto overscroll-x-contain">
          <table className={CS_TABLE}>
            <thead>
              <tr className={CS_HEAD}>
                <th colSpan={colSpan} className={`${CS_BORDER} px-2 py-2 text-center text-sm font-bold uppercase`}>
                  {title}
                </th>
              </tr>
              <tr className={CS_HEAD}>
                <th className={`${CS_BORDER} ${CS_STICKY_HEAD} ${labelCol} text-left font-bold`}>Line item</th>
                {displaySizes.map((size) => (
                  <th key={size.id} colSpan={3} className={`${CS_BORDER} px-1 text-center font-bold`}>
                    {size.size_label.replace(/ml$/i, 'ML')}
                  </th>
                ))}
              </tr>
              <tr className={CS_HEAD}>
                <th className={`${CS_BORDER} ${CS_STICKY_HEAD} ${labelCol}`} />
                {displaySizes.map((size) => (
                  <Fragment key={size.id}>
                    <th className={`${CS_BORDER} ${numCol} text-center font-semibold`}>Qty</th>
                    <th className={`${CS_BORDER} ${numCol} text-center font-semibold`}>Rate</th>
                    <th className={`${CS_BORDER} ${numCol} text-center font-semibold`}>Value</th>
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {COST_SHEET_ROWS.map((row) => {
                if (row.kind === 'section') {
                  return (
                    <tr key={row.line_key} className={CS_SUBTOTAL}>
                      <td
                        colSpan={colSpan}
                        className={`${CS_BORDER} ${CS_SECTION_RULE} px-2 py-1.5 text-xs font-bold uppercase tracking-wide`}
                      >
                        {row.label}
                      </td>
                    </tr>
                  )
                }

                const bold = row.kind === 'subtotal'
                const label = row.label
                const thickAfter =
                  bold && ['raw_material', 'packing_cost', 'manufacturing_cost'].includes(row.line_key)
                    ? CS_SECTION_RULE
                    : ''
                const rowBg = bold ? CS_SUBTOTAL : CS_BODY
                const dashZero = row.line_key === 'freight_loading'
                const valueOnly = valueOnlyRow(row)

                return (
                  <tr key={row.line_key} className={`${rowBg} ${thickAfter}`}>
                    <td
                      className={`${CS_BORDER} ${bold ? CS_STICKY_SUB : CS_STICKY} ${bold ? '' : CS_LABEL} ${labelCol} px-2 py-1.5 text-left ${
                        bold ? 'text-xs font-bold uppercase' : ''
                      }`}
                    >
                      {label}
                    </td>
                    {displaySizes.map((size) => {
                      const k = cellKey(row.line_key, size.size_code)
                      const cell = draft[k] ?? { qty: '', rate: '', value: '', computed: '' }
                      const readOnly = !editable
                      const emptySpan = valueOnly ? (
                        <>
                          <td className={`${CS_BORDER} ${numCol} ${CS_EMPTY_CELL}`} />
                          <td className={`${CS_BORDER} ${numCol} ${CS_EMPTY_CELL}`} />
                        </>
                      ) : null
                      return (
                        <Fragment key={k}>
                          {valueOnly ? (
                            emptySpan
                          ) : (
                            <>
                              <td className={`${CS_BORDER} ${numCol} p-0`}>
                                {readOnly ? (
                                  <span className="block px-1.5 py-1 text-right tabular-nums">
                                    {displayCell(cell.qty, true)}
                                  </span>
                                ) : (
                                  <input
                                    className={CS_INPUT}
                                    inputMode="decimal"
                                    value={cell.qty}
                                    onChange={(e) => patchCell(row, size, 'qty', sanitize('decimal', e.target.value))}
                                  />
                                )}
                              </td>
                              <td className={`${CS_BORDER} ${numCol} p-0`}>
                                {readOnly ? (
                                  <span className="block px-1.5 py-1 text-right tabular-nums">
                                    {displayCell(cell.rate, true)}
                                  </span>
                                ) : (
                                  <input
                                    className={CS_INPUT}
                                    inputMode="decimal"
                                    value={cell.rate}
                                    onChange={(e) => patchCell(row, size, 'rate', sanitize('decimal', e.target.value))}
                                  />
                                )}
                              </td>
                            </>
                          )}
                          <td className={`${CS_BORDER} ${numCol} p-0 ${bold ? 'font-semibold' : ''}`}>
                            {readOnly ? (
                              <span className="block px-1.5 py-1 text-right tabular-nums">
                                {displayCell(cell.value || cell.computed, true, dashZero)}
                              </span>
                            ) : (
                              <input
                                className={CS_INPUT}
                                inputMode="decimal"
                                value={cell.value}
                                placeholder={cell.computed}
                                title={cell.computed && !cell.value ? `Qty × Rate = ${cell.computed}` : undefined}
                                aria-label={`${label} ${size.size_label} value`}
                                // Margin rows can be negative; every other value is a cost.
                                onChange={(e) => patchCell(row, size, 'value', sanitize(row.section === 'summary' ? 'number' : 'decimal', e.target.value))}
                              />
                            )}
                          </td>
                        </Fragment>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      <p className={CS_FOOTER}>
        {statusHint}
        <span className="hidden sm:inline"> · Tip: scroll sideways to see 750ML and 180ML columns.</span>
      </p>
    </div>
  )
}