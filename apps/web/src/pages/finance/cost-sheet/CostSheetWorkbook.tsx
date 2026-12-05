import { LayoutTemplate } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { financeCostSheetsService } from '@/services/finance-materials.service'
import type { CostSheet } from '@/types/finance-materials'
import { costSheetTitle, CostSheetGridBlock } from './CostSheetGridBlock'
import { ensureMrp130ComparisonDemo, findMrp130Pair, MRP130_AHW, MRP130_GHB } from './costSheetMrp130Demo'

export function CostSheetWorkbook({
  sheetId,
  compareSheetId: compareParam,
  onCompareChange,
  onOpenSheets,
}: {
  sheetId: string | null
  compareSheetId?: string | null
  onCompareChange?: (id: string | null) => void
  onOpenSheets?: (leftId: string, rightId: string) => void
}) {
  const toast = useToast()
  const registry = useAsync(() => financeCostSheetsService.list({ page: 1, pageSize: 100 }), [])
  const sheets = registry.data?.data ?? []

  const [rightId, setRightId] = useState<string | null>(compareParam ?? null)
  const [demoLoading, setDemoLoading] = useState(false)
  const [layout, setLayout] = useState<'stack' | 'side'>('stack')

  useEffect(() => {
    setRightId(compareParam ?? null)
  }, [compareParam])

  const leftSheet = useMemo(() => sheets.find((s) => s.id === sheetId), [sheetId, sheets])
  const rightSheet = useMemo(() => sheets.find((s) => s.id === rightId), [rightId, sheets])

  /** Pair GRAPE HOUSE BRANDY with AHW at the same MRP when possible. */
  useEffect(() => {
    if (rightId || !sheetId) return
    const pair = findMrp130Pair(sheets)
    if (pair && pair.leftId === sheetId) {
      setRightId(pair.rightId)
      onCompareChange?.(pair.rightId)
      return
    }
    if (!leftSheet?.mrp) return
    const twin = sheets.find((s) => s.id !== sheetId && s.mrp === leftSheet.mrp)
    if (twin) {
      setRightId(twin.id)
      onCompareChange?.(twin.id)
    }
  }, [leftSheet?.mrp, onCompareChange, rightId, sheetId, sheets])

  const loadExcelDemo = async () => {
    setDemoLoading(true)
    try {
      const { leftId, rightId } = await ensureMrp130ComparisonDemo()
      onOpenSheets?.(leftId, rightId)
      void registry.reload()
      toast.success('MRP-130 workbook loaded', 'GRAPE HOUSE BRANDY and AHW with Excel qty, rate and value.')
    } catch (err) {
      toast.error('Could not load demo', errorMessage(err))
    } finally {
      setDemoLoading(false)
    }
  }

  const pickRight = (id: string) => {
    const next = id || null
    setRightId(next)
    onCompareChange?.(next)
  }

  if (!sheetId) {
    const pair = findMrp130Pair(sheets)
    return (
      <Card className="space-y-5 p-6">
        <div className="grid gap-4 opacity-70 xl:grid-cols-2">
          <p className={`${EXCEL_PREVIEW} text-center font-bold`}>MRP-130 (GRAPE HOUSE BRANDY)</p>
          <p className={`${EXCEL_PREVIEW} text-center font-bold`}>MRP-130 (AHW)</p>
        </div>
        <div className="text-center">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Load the Excel comparison: <strong>{MRP130_GHB.product_name}</strong> (left) and{' '}
            <strong>{MRP130_AHW.product_name}</strong> (right) at MRP 130 — 1000ML, 750ML and 180ML with Qty, Rate, Value.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button loading={demoLoading} onClick={() => void loadExcelDemo()}>
              <LayoutTemplate className="size-4" />
              Load MRP-130 Excel comparison
            </Button>
            {pair ? (
              <Button variant="outline" onClick={() => onOpenSheets?.(pair.leftId, pair.rightId)}>
                Open existing demo sheets
              </Button>
            ) : null}
          </div>
        </div>
      </Card>
    )
  }

  const mrpLabel = leftSheet?.mrp != null ? formatNumber(leftSheet.mrp) : '—'
  const leftCaption = leftSheet
    ? costSheetTitle(leftSheet.brand, leftSheet.product_name, leftSheet.mrp)
    : 'Sheet 1'
  const rightCaption = rightSheet
    ? costSheetTitle(rightSheet.brand, rightSheet.product_name, rightSheet.mrp)
    : 'Sheet 2'

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif text-lg font-bold text-zinc-900 dark:text-white sm:text-xl">
            Cost sheet comparison
          </h2>
          <p className="mt-1 text-sm text-zinc-500">
            {WORKBOOK_HINT} · MRP {mrpLabel}. Use <strong className="font-medium text-zinc-700 dark:text-zinc-300">stacked</strong>{' '}
            view for easier reading; switch to side-by-side on a wide monitor.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-zinc-200 p-0.5 dark:border-zinc-600">
            <Button
              size="sm"
              variant={layout === 'stack' ? 'primary' : 'ghost'}
              className="h-8 px-3 text-xs"
              onClick={() => setLayout('stack')}
            >
              Stacked
            </Button>
            <Button
              size="sm"
              variant={layout === 'side' ? 'primary' : 'ghost'}
              className="h-8 px-3 text-xs"
              onClick={() => setLayout('side')}
            >
              Side by side
            </Button>
          </div>
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Compare with</label>
          <Select
            className="min-w-[12rem] text-sm"
            value={rightId ?? ''}
            onChange={(e) => pickRight(e.target.value)}
            aria-label="Comparison cost sheet"
          >
            <option value="">— None —</option>
            {sheets
              .filter((s) => s.id !== sheetId)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {optionLabel(s)}
                </option>
              ))}
          </Select>
          <Button variant="ghost" size="sm" onClick={() => void registry.reload()}>
            Refresh list
          </Button>
        </div>
      </div>

      <div
        className={
          layout === 'side'
            ? 'grid grid-cols-1 gap-8 min-[1600px]:grid-cols-2'
            : 'flex flex-col gap-8'
        }
      >
        <CostSheetGridBlock sheetId={sheetId} caption={leftCaption} />
        <CostSheetGridBlock
          sheetId={rightId}
          caption={rightId ? rightCaption : undefined}
          placeholder="Choose a second sheet in “Compare with” (e.g. MRP-130 AHW)."
        />
      </div>
    </div>
  )
}

const WORKBOOK_HINT = '1000ML · 750ML · 180ML with Qty, Rate and Value'
const EXCEL_PREVIEW =
  'rounded border-2 border-zinc-800 bg-[#d9d9d9] py-3 text-sm dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100'

function optionLabel(s: CostSheet) {
  const mrp = s.mrp != null ? `MRP-${formatNumber(s.mrp)}` : 'MRP'
  return `${mrp} · ${s.product_name || s.brand}`
}