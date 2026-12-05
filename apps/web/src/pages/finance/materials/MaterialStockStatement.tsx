import { LayoutTemplate, Plus } from 'lucide-react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { financeMaterialsService } from '@/services/finance-materials.service'
import type { MaterialStockLine, MaterialStockPeriod } from '@/types/finance-materials'
import { AHW_DEFAULT_PERIOD, AHW_GROUP_ORDER, AHW_STOCK_TEMPLATE, ahwGroupKey } from './ahwStockTemplate'
import { seedAhwStockForPeriod } from './ahwStockSeed'
import { sanitize } from '@/lib/inputRules'
import {
  EXCEL_BORDER,
  EXCEL_GROUP_END,
  EXCEL_HEAD,
  MATERIAL_SIZE_BANDS,
  MS_FOOTER,
  MS_INPUT_NAME,
  MS_INPUT_NUM,
  MS_SHELL,
  MS_STOCK_VALUE,
  MS_TABLE,
  NUMERIC_FIELDS,
  openingBalanceHeaderDate,
  sizeBandClass,
  statementShortDate,
  wastagePctDisplay,
  type MaterialLineField,
} from './materialStatementTemplate'

function parseNum(raw: string): number | null {
  const t = raw.trim().replace(/,/g, '')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

function formatCell(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return ''
  return String(n)
}

function displayNum(raw: string, readOnly: boolean): string {
  if (!readOnly || !raw.trim()) return raw
  const n = parseNum(raw)
  if (n == null) return raw
  return formatNumber(n)
}

type LineDraft = Record<MaterialLineField, string> & { lineId: string }

type LineGroup = {
  key: string
  size: number | null
  brand: string | null
  lines: MaterialStockLine[]
}

const COLS = 18

export function MaterialStockStatement({ periodId }: { periodId: string | null }) {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const canEdit = can('materials.update') || can('finance.update')
  const canCreate = can('materials.create') || can('finance.create')

  const periods = useAsync(() => financeMaterialsService.listPeriods({ page: 1, pageSize: 100 }), [])
  const linesQuery = useAsync(
    () =>
      periodId
        ? financeMaterialsService.listLines({ period_id: periodId, page: 1, pageSize: 500 })
        : Promise.reject(new Error('no-period')),
    [periodId],
  )

  const period = useMemo(
    () => (periods.data?.data ?? []).find((p) => p.id === periodId) ?? null,
    [periodId, periods.data],
  )

  const editable = period?.status === 'draft' && canEdit
  const lines = linesQuery.data?.data ?? []

  const [draft, setDraft] = useState<Record<string, LineDraft>>({})
  const [addOpen, setAddOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [newSize, setNewSize] = useState<string>('750')
  const [templateLoading, setTemplateLoading] = useState(false)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoSeedStarted = useRef<string | null>(null)

  const bandByGroupKey = useMemo(() => {
    const m = new Map<string, 'red' | 'blue'>()
    for (const g of AHW_STOCK_TEMPLATE) {
      m.set(ahwGroupKey(g.bottle_size_ml, g.section), g.band)
    }
    return m
  }, [])

  useEffect(() => {
    const next: Record<string, LineDraft> = {}
    for (const line of lines) {
      const row: LineDraft = { lineId: line.id, material_name: line.material_name, uom: line.uom ?? 'Nos' } as LineDraft
      for (const key of NUMERIC_FIELDS) {
        row[key] = formatCell(line[key as keyof MaterialStockLine] as number | null)
      }
      next[line.id] = row
    }
    setDraft(next)
  }, [lines])

  const groups = useMemo((): LineGroup[] => {
    const map = new Map<string, MaterialStockLine[]>()
    for (const line of lines) {
      const key = `${line.bottle_size_ml ?? 'x'}_${(line.brand ?? 'default').trim()}`
      const list = map.get(key) ?? []
      list.push(line)
      map.set(key, list)
    }
    const out: LineGroup[] = []
    for (const [key, groupLines] of map) {
      const [sizePart, brandPart] = key.split('_')
      const size = sizePart === 'x' ? null : Number(sizePart)
      const brand = brandPart === 'default' ? null : brandPart
      groupLines.sort((a, b) => (a.row_ord ?? 0) - (b.row_ord ?? 0) || a.material_name.localeCompare(b.material_name))
      out.push({ key, size, brand, lines: groupLines })
    }
    out.sort((a, b) => {
      const ka = ahwGroupKey(a.size ?? 0, a.brand ?? 'AHW')
      const kb = ahwGroupKey(b.size ?? 0, b.brand ?? 'AHW')
      const ia = AHW_GROUP_ORDER.indexOf(ka as (typeof AHW_GROUP_ORDER)[number])
      const ib = AHW_GROUP_ORDER.indexOf(kb as (typeof AHW_GROUP_ORDER)[number])
      if (ia >= 0 && ib >= 0) return ia - ib
      if (ia >= 0) return -1
      if (ib >= 0) return 1
      return (a.size ?? 0) - (b.size ?? 0) || (a.brand ?? '').localeCompare(b.brand ?? '')
    })
    return out
  }, [lines])

  useEffect(() => {
    if (!periodId || !editable || linesQuery.loading || lines.length > 0) return
    const storeKey = `materials_awh_seeded_${periodId}`
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(storeKey)) return
    if (autoSeedStarted.current === periodId) return
    autoSeedStarted.current = periodId
    let cancelled = false
    ;(async () => {
      setTemplateLoading(true)
      try {
        await seedAhwStockForPeriod(periodId)
        if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(storeKey, '1')
        if (!cancelled) void linesQuery.reload()
      } catch (err) {
        toast.error('Could not load AHW template', errorMessage(err))
      } finally {
        if (!cancelled) setTemplateLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [periodId, editable, lines.length, linesQuery, toast])

  const persist = useCallback(
    async (lineId: string, row: LineDraft, field: MaterialLineField) => {
      if (!editable) return
      const body: Record<string, unknown> = {}
      if (field === 'material_name' || field === 'uom') {
        body[field] = row[field].trim() || row[field]
      } else {
        body[field] = parseNum(row[field])
      }
      try {
        await financeMaterialsService.updateLine(lineId, body)
      } catch (err) {
        toast.error('Could not save', errorMessage(err))
        void linesQuery.reload()
      }
    },
    [editable, linesQuery, toast],
  )

  const scheduleSave = useCallback(
    (lineId: string, row: LineDraft, field: MaterialLineField) => {
      if (!editable) return
      if (saveTimer.current) clearTimeout(saveTimer.current)
      saveTimer.current = setTimeout(() => void persist(lineId, row, field), 650)
    },
    [editable, persist],
  )

  const patch = (lineId: string, field: MaterialLineField, raw: string) => {
    setDraft((prev) => {
      const row = { ...prev[lineId], [field]: raw }
      scheduleSave(lineId, row, field)
      return { ...prev, [lineId]: row }
    })
  }

  const setGroupProduction = async (group: LineGroup, raw: string) => {
    if (!periodId || !editable) return
    const value = parseNum(raw)
    for (const line of group.lines) {
      setDraft((prev) => ({
        ...prev,
        [line.id]: { ...prev[line.id], production_qty: raw },
      }))
      try {
        await financeMaterialsService.updateLine(line.id, { production_qty: value })
      } catch {
        /* batch */
      }
    }
  }

  const addLine = async () => {
    if (!periodId || !newName.trim()) return
    try {
      await financeMaterialsService.createLine({
        period_id: periodId,
        material_name: newName.trim(),
        bottle_size_ml: newSize ? Number(newSize) : null,
        uom: 'Nos',
      })
      setAddOpen(false)
      setNewName('')
      toast.success('Line added', 'Enter quantities and rates manually — no auto formulas.')
      void linesQuery.reload()
    } catch (err) {
      toast.error('Could not add line', errorMessage(err))
    }
  }

  const loadAhwTemplate = async () => {
    if (!periodId || !editable) return
    if (lines.length > 0) {
      const ok = await confirm({
        title: 'Add the AHW template rows?',
        message: 'This statement already has lines. The full AHW template is added below them; existing lines are kept.',
        confirmLabel: 'Add template rows',
      })
      if (!ok) return
    }
    setTemplateLoading(true)
    try {
      await seedAhwStockForPeriod(periodId)
      toast.success('AHW template added', 'Every row from the Amber Excel layout is loaded — enter quantities manually.')
      void linesQuery.reload()
    } catch (err) {
      toast.error('Template failed', errorMessage(err))
    } finally {
      setTemplateLoading(false)
    }
  }

  if (!periodId) {
    return (
      <Card className="overflow-x-auto border border-zinc-200 bg-white p-4 dark:border-zinc-700 dark:bg-zinc-900">
        <p className="mb-4 text-center text-sm text-zinc-500 dark:text-zinc-400">
          Choose a period above or create one — the Amber stock grid appears here.
        </p>
        <EmptyStatementPreview />
      </Card>
    )
  }

  if (linesQuery.loading && !linesQuery.data) {
    return <Skeleton className="h-[28rem] w-full rounded-2xl" />
  }

  if (linesQuery.error) {
    return (
      <Card className="p-6">
        <ErrorState message={errorMessage(linesQuery.error)} onRetry={linesQuery.reload} />
      </Card>
    )
  }

  const { titleLine, whiskyLine } = statementHeaders(period)
  const obLabel = openingBalanceHeaderDate(period?.period_start)
  const closingLabel = `Closing Stock as on ${statementShortDate(period?.period_end)}`

  let serial = 0

  const inputCls = MS_INPUT_NUM
  const nameCls = MS_INPUT_NAME

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => void linesQuery.reload()}>
          Reload
        </Button>
        {canCreate && editable ? (
          <>
            <Button size="sm" variant="outline" loading={templateLoading} onClick={() => void loadAhwTemplate()}>
              <LayoutTemplate className="size-4" />
              Insert AHW template
            </Button>
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="size-4" />
              Add item
            </Button>
          </>
        ) : null}
      </div>

      <Card className={MS_SHELL}>
        <table className={MS_TABLE}>
          <thead>
            <tr className={EXCEL_HEAD}>
              <th colSpan={COLS} className={`${EXCEL_BORDER} py-2 text-center text-sm font-bold uppercase tracking-wide`}>
                {titleLine}
              </th>
            </tr>
            <tr className={EXCEL_HEAD}>
              <th colSpan={COLS} className={`${EXCEL_BORDER} py-1 text-center text-xs font-bold`}>
                {whiskyLine}
              </th>
            </tr>
            <tr className={EXCEL_HEAD}>
              <th className={`${EXCEL_BORDER} w-8`} />
              <th className={`${EXCEL_BORDER} font-semibold`}>S.N</th>
              <th className={`${EXCEL_BORDER} min-w-[12rem] text-left font-semibold`}>Item Description</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>UOM</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>{obLabel}</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>Receipts</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>Total</th>
              <th className={`${EXCEL_BORDER} min-w-[4.5rem] font-semibold`}>Production in Cases</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>Consumption</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>Wastage</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>Wastage %</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>{closingLabel}</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>Rate</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>Stock Value</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>Basic</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>GST</th>
              <th className={`${EXCEL_BORDER} font-semibold`}>Freight</th>
              <th className={`${EXCEL_BORDER} font-bold`}>G.Total</th>
            </tr>
          </thead>
          <tbody>
            {!groups.length ? (
              <tr>
                <td colSpan={COLS} className={`${EXCEL_BORDER} px-4 py-8 text-center text-sm text-zinc-600 dark:text-zinc-400`}>
                  No lines yet. Click <strong>Insert AHW template</strong> to load the Excel row layout, or add items manually.
                </td>
              </tr>
            ) : null}
            {groups.map((group) => {
              const prodRaw = group.lines[0] ? draft[group.lines[0].id]?.production_qty ?? '' : ''
              const sizeLabel = group.size != null ? `${group.size} ML` : '—'
              const rowSpan = group.lines.length
              const gKey = ahwGroupKey(group.size ?? 0, group.brand ?? 'AHW')
              const band = bandByGroupKey.get(gKey) ?? (group.brand?.includes('GLASS') ? 'blue' : 'red')
              return (
                <Fragment key={group.key}>
                  {group.lines.map((line, idx) => {
                    serial += 1
                    const d = draft[line.id]
                    if (!d) return null
                    const ro = !editable
                    const closing = parseNum(d.closing_stock)
                    const rate = parseNum(d.rate)
                    const stockValue = closing != null && rate != null ? formatNumber(closing * rate) : ''
                    const wastagePctShown = wastagePctDisplay(d.consumed_qty, d.wastage_qty, d.wastage_pct, ro)
                    const wastageCell = ro && !d.wastage_pct.trim() ? wastagePctShown : ro ? displayNum(d.wastage_pct, true) : d.wastage_pct
                    const isLastInGroup = idx === group.lines.length - 1

                    return (
                      <tr key={line.id} className={isLastInGroup ? EXCEL_GROUP_END : undefined}>
                        {idx === 0 ? (
                          <td
                            rowSpan={rowSpan}
                            className={`${EXCEL_BORDER} align-middle text-center text-[10px] font-bold uppercase ${sizeBandClass(group.size ?? 0, group.brand, band)}`}
                            style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', minWidth: '1.75rem' }}
                          >
                            {sizeLabel}
                          </td>
                        ) : null}
                        <td className={`${EXCEL_BORDER} text-center tabular-nums`}>{serial}</td>
                        <td className={`${EXCEL_BORDER} p-0`}>
                          {ro ? (
                            <span className="block px-1 py-0.5">{d.material_name}</span>
                          ) : (
                            <input
                              className={nameCls}
                              value={d.material_name}
                              onChange={(e) => patch(line.id, 'material_name', e.target.value)}
                            />
                          )}
                        </td>
                        <td className={`${EXCEL_BORDER} p-0 text-center`}>
                          {ro ? (
                            d.uom
                          ) : (
                            <input className={`${inputCls} text-center`} value={d.uom} onChange={(e) => patch(line.id, 'uom', e.target.value)} />
                          )}
                        </td>
                        {(['opening_stock', 'received_qty', 'total_qty'] as const).map((field) => (
                          <NumCell key={field} readOnly={ro} value={d[field]} inputCls={inputCls} onChange={(v) => patch(line.id, field, v)} bold={field === 'total_qty'} />
                        ))}
                        {idx === 0 ? (
                          <td rowSpan={rowSpan} className={`${EXCEL_BORDER} p-0 align-middle`}>
                            {ro ? (
                              <span className="block px-1 text-center tabular-nums">{displayNum(prodRaw, true) || ''}</span>
                            ) : (
                              <input
                                className={`${inputCls} text-center`}
                                defaultValue={prodRaw}
                                inputMode="decimal"
                                onInput={(e) => { e.currentTarget.value = sanitize('decimal', e.currentTarget.value) }}
                                onBlur={(e) => void setGroupProduction(group, e.target.value)}
                              />
                            )}
                          </td>
                        ) : null}
                        <NumCell readOnly={ro} value={d.consumed_qty} inputCls={inputCls} onChange={(v) => patch(line.id, 'consumed_qty', v)} />
                        <NumCell readOnly={ro} value={d.wastage_qty} inputCls={inputCls} onChange={(v) => patch(line.id, 'wastage_qty', v)} />
                        <td className={`${EXCEL_BORDER} p-0 text-right tabular-nums`}>
                          {ro ? (
                            <span
                              className={`block px-0.5 ${wastageCell === '#DIV/0!' ? 'text-red-700 dark:text-red-400' : ''}`}
                            >
                              {wastageCell}
                            </span>
                          ) : (
                            <input className={inputCls} value={d.wastage_pct} inputMode="decimal" onChange={(e) => patch(line.id, 'wastage_pct', sanitize('decimal', e.target.value))} />
                          )}
                        </td>
                        <NumCell readOnly={ro} value={d.closing_stock} inputCls={inputCls} onChange={(v) => patch(line.id, 'closing_stock', v)} />
                        <NumCell readOnly={ro} value={d.rate} inputCls={inputCls} onChange={(v) => patch(line.id, 'rate', v)} />
                        <td className={`${EXCEL_BORDER} ${MS_STOCK_VALUE} px-1 text-right tabular-nums`}>
                          {stockValue || (ro ? '' : '—')}
                        </td>
                        {(['basic_amount', 'gst_amount', 'freight_amount', 'total_amount'] as const).map((field) => (
                          <NumCell
                            key={field}
                            readOnly={ro}
                            value={d[field]}
                            inputCls={inputCls}
                            onChange={(v) => patch(line.id, field, v)}
                            bold={field === 'total_amount'}
                          />
                        ))}
                      </tr>
                    )
                  })}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </Card>
      <p className={MS_FOOTER}>
        Stock value shows closing × rate (en-IN display only, not saved). Totals and wastage % are not calculated automatically.
      </p>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add material line">
        <Input label="Item description" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="AHSW- 750ML Hybrid Pet Bottles" />
        <label className="mt-2 block text-sm font-medium text-zinc-700 dark:text-zinc-300">Bottle size (ml)</label>
        <Select className="mt-1 w-full" value={newSize} onChange={(e) => setNewSize(e.target.value)} aria-label="Bottle size">
          {MATERIAL_SIZE_BANDS.map((s) => (
            <option key={s} value={s}>
              {s} ML
            </option>
          ))}
          <option value="">Other</option>
        </Select>
        <Button className="mt-4 w-full" disabled={!newName.trim()} onClick={() => void addLine()}>
          Add to statement
        </Button>
      </Modal>
    </div>
  )
}

function NumCell({
  readOnly,
  value,
  inputCls,
  onChange,
  bold,
}: {
  readOnly: boolean
  value: string
  inputCls: string
  onChange: (v: string) => void
  bold?: boolean
}) {
  return (
    <td className={`${EXCEL_BORDER} p-0`}>
      {readOnly ? (
        <span className={`block px-0.5 text-right tabular-nums ${bold ? 'font-semibold' : ''}`}>{displayNum(value, true) || ''}</span>
      ) : (
        <input className={inputCls} value={value} inputMode="decimal" onChange={(e) => onChange(sanitize('decimal', e.target.value))} />
      )}
    </td>
  )
}

/** Full Excel row layout preview (matches second reference image) before a period is selected. */
function EmptyStatementPreview() {
  const obLabel = openingBalanceHeaderDate(AHW_DEFAULT_PERIOD.period_start)
  const closingLabel = `Closing Stock as on ${statementShortDate(AHW_DEFAULT_PERIOD.period_end)}`
  let serial = 0

  return (
    <div className="space-y-2">
      <table className={MS_TABLE}>
        <thead>
          <tr className={EXCEL_HEAD}>
            <th colSpan={COLS} className={`${EXCEL_BORDER} py-2 text-center text-sm font-bold uppercase tracking-wide`}>
              {AHW_DEFAULT_PERIOD.statement_label}
            </th>
          </tr>
          <tr className={EXCEL_HEAD}>
            <th colSpan={COLS} className={`${EXCEL_BORDER} py-1 text-center text-xs font-bold`}>
              {AHW_DEFAULT_PERIOD.brand_section}
            </th>
          </tr>
          <tr className={EXCEL_HEAD}>
            <th className={`${EXCEL_BORDER} w-8`} />
            <th className={`${EXCEL_BORDER} font-semibold`}>S.N</th>
            <th className={`${EXCEL_BORDER} min-w-[12rem] text-left font-semibold`}>Item Description</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>UOM</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>{obLabel}</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>Receipts</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>Total</th>
            <th className={`${EXCEL_BORDER} min-w-[4.5rem] font-semibold`}>Production in Cases</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>Consumption</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>Wastage</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>Wastage %</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>{closingLabel}</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>Rate</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>Stock Value</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>Basic</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>GST</th>
            <th className={`${EXCEL_BORDER} font-semibold`}>Freight</th>
            <th className={`${EXCEL_BORDER} font-bold`}>G.Total</th>
          </tr>
        </thead>
        <tbody>
          {AHW_STOCK_TEMPLATE.map((group) => {
            const sizeLabel = `${group.bottle_size_ml} ML`
            const rowSpan = group.lines.length
            return (
              <Fragment key={`${group.bottle_size_ml}_${group.section}`}>
                {group.lines.map((line, idx) => {
                  serial += 1
                  const isLast = idx === group.lines.length - 1
                  return (
                    <tr key={line.material_name} className={isLast ? EXCEL_GROUP_END : undefined}>
                      {idx === 0 ? (
                        <td
                          rowSpan={rowSpan}
                          className={`${EXCEL_BORDER} align-middle text-center text-[10px] font-bold uppercase ${sizeBandClass(group.bottle_size_ml, group.section, group.band)}`}
                          style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', minWidth: '1.75rem' }}
                        >
                          {sizeLabel}
                        </td>
                      ) : null}
                      <td className={`${EXCEL_BORDER} text-center tabular-nums text-zinc-500 dark:text-zinc-400`}>{serial}</td>
                      <td className={`${EXCEL_BORDER} px-1 py-0.5 text-left`}>{line.material_name}</td>
                      <td className={`${EXCEL_BORDER} text-center`}>{line.uom ?? 'Nos'}</td>
                      {Array.from({ length: 3 }).map((_, i) => (
                        <td key={`ob${i}`} className={`${EXCEL_BORDER} bg-zinc-50/50 dark:bg-zinc-800/30`} />
                      ))}
                      {idx === 0 ? (
                        <td
                          rowSpan={rowSpan}
                          className={`${EXCEL_BORDER} align-middle text-center tabular-nums font-medium`}
                        >
                          {group.production_cases != null ? formatNumber(group.production_cases) : ''}
                        </td>
                      ) : null}
                      {Array.from({ length: 10 }).map((_, i) => (
                        <td
                          key={`rest${i}`}
                          className={`${EXCEL_BORDER} ${i === 3 ? MS_STOCK_VALUE : 'bg-zinc-50/50 dark:bg-zinc-800/30'}`}
                        />
                      ))}
                    </tr>
                  )
                })}
              </Fragment>
            )
          })}
        </tbody>
      </table>
      <p className={`${MS_FOOTER} text-center`}>
        Preview of the Excel layout — select a period above or create one to enter OB, receipts, consumption and rates.
      </p>
    </div>
  )
}

function statementHeaders(period: MaterialStockPeriod | null) {
  if (!period) {
    return { titleLine: 'AMBER STOCK STATEMENT', whiskyLine: 'AHW Whisky Stocks' }
  }
  const start = statementShortDate(period.period_start)
  const end = statementShortDate(period.period_end)
  const customTitle = period.statement_label?.trim()
  const titleLine =
    customTitle && customTitle.toUpperCase().includes('AMBER')
      ? customTitle.toUpperCase()
      : `AMBER STOCK STATEMENT ${start} To ${end} S/L CONTI`
  const whiskyLine = period.brand_section?.toUpperCase().includes('WHISKY')
    ? period.brand_section
    : 'AHW Whisky Stocks'
  return { titleLine, whiskyLine }
}