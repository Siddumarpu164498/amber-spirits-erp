import { FileSpreadsheet } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { EmptyState } from '@/components/ui/Feedback'
import { useAsync } from '@/hooks/useAsync'
import { formatNumber } from '@/lib/format'
import { financeCostSheetsService } from '@/services/finance-materials.service'
import type { CostSheet } from '@/types/finance-materials'
import { costSheetTitle, CostSheetGridBlock } from './CostSheetGridBlock'

export function CostSheetWorkbook({
  sheetId,
  compareSheetId: compareParam,
  onCompareChange,
}: {
  sheetId: string | null
  compareSheetId?: string | null
  onCompareChange?: (id: string | null) => void
}) {
  const registry = useAsync(() => financeCostSheetsService.list({ page: 1, pageSize: 100 }), [])
  const sheets = registry.data?.data ?? []

  const [rightId, setRightId] = useState<string | null>(compareParam ?? null)
  const [layout, setLayout] = useState<'stack' | 'side'>('stack')

  useEffect(() => {
    setRightId(compareParam ?? null)
  }, [compareParam])

  const leftSheet = useMemo(() => sheets.find((s) => s.id === sheetId), [sheetId, sheets])
  const rightSheet = useMemo(() => sheets.find((s) => s.id === rightId), [rightId, sheets])

  /** Compare with another sheet at the same MRP when there is one. */
  useEffect(() => {
    if (rightId || !sheetId) return
    if (!leftSheet?.mrp) return
    const twin = sheets.find((s) => s.id !== sheetId && s.mrp === leftSheet.mrp)
    if (twin) {
      setRightId(twin.id)
      onCompareChange?.(twin.id)
    }
  }, [leftSheet?.mrp, onCompareChange, rightId, sheetId, sheets])

  const pickRight = (id: string) => {
    const next = id || null
    setRightId(next)
    onCompareChange?.(next)
  }

  if (!sheetId) {
    return (
      <Card>
        <EmptyState
          icon={<FileSpreadsheet />}
          title="No cost sheet open"
          description="Open a sheet from the Register tab, or create a new draft there. The workbook shows 1000ML, 750ML and 180ML with Qty, Rate and Value."
        />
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
          placeholder="Choose a second sheet in “Compare with” to see them side by side."
        />
      </div>
    </div>
  )
}

const WORKBOOK_HINT = '1000ML · 750ML · 180ML with Qty, Rate and Value'

function optionLabel(s: CostSheet) {
  const mrp = s.mrp != null ? `MRP-${formatNumber(s.mrp)}` : 'MRP'
  return `${mrp} · ${s.product_name || s.brand}`
}