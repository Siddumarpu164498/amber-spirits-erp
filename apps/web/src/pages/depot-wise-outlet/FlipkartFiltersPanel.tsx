import { ChevronLeft } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Checkbox, Input, Select } from '@/components/ui/Field'
import { cn, formatNumber } from '@/lib/format'
import {
  SIZE_PACK_FILTER_KEY,
  SIZE_PACK_OPTIONS,
  formatPackOption,
  packCountsFromRows,
  parsePackFilter,
} from '@/lib/pack-size'
import {
  PRODUCT_CODE_CATEGORIES,
  formatCategoryOption,
  parseCategoryFilter,
  productCodeCategoryLetter,
} from '@/lib/product-code-category'
import type { SpreadsheetColumn, SpreadsheetRow } from '@/types/spreadsheet'

const SORT_KEY = '__sort__'
const MRP_KEY = '__mrp__'
export const PRODUCT_CODE_CATEGORY_KEY = 'product_code_category'

function facetsForColumn(rows: SpreadsheetRow[], colKey: string, limit = 25) {
  const counts = new Map<string, number>()
  for (const row of rows) {
    const raw = row.cells[colKey]
    const v = raw == null ? '' : String(raw).trim()
    if (!v) continue
    counts.set(v, (counts.get(v) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
}

function categoryCountsFromRows(rows: SpreadsheetRow[]) {
  const counts = new Map<string, number>()
  for (const row of rows) {
    const letter = productCodeCategoryLetter(row.cells.product_code)
    if (!letter) continue
    counts.set(letter, (counts.get(letter) ?? 0) + 1)
  }
  return counts
}

export function FlipkartFiltersPanel({
  columns,
  rows,
  total,
  draftColFilters,
  onDraftColFiltersChange,
  sortCol,
  sortDir,
  onSortColChange,
  onSortDirChange,
  mrpInput,
  mrpNearPct,
  onMrpInputChange,
  onMrpNearPctChange,
  appliedColFilters,
  onApply,
  onClearAll,
  onClose,
}: {
  columns: SpreadsheetColumn[]
  rows: SpreadsheetRow[]
  total: number
  draftColFilters: Record<string, string>
  onDraftColFiltersChange: (next: Record<string, string>) => void
  sortCol: string
  sortDir: 'asc' | 'desc'
  onSortColChange: (v: string) => void
  onSortDirChange: (v: 'asc' | 'desc') => void
  mrpInput: string
  mrpNearPct: number
  onMrpInputChange: (v: string) => void
  onMrpNearPctChange: (v: number) => void
  appliedColFilters: Record<string, string>
  onApply: (draftOverride?: Record<string, string>) => void
  onClearAll: () => void
  onClose: () => void
}) {
  const [activeKey, setActiveKey] = useState(SORT_KEY)

  const navItems = useMemo(
    () => [
      { key: SORT_KEY, label: 'Sort' },
      { key: MRP_KEY, label: 'MRP ±%' },
      ...columns.map((c) => ({ key: c.col_key, label: c.label })),
    ],
    [columns],
  )

  const activeCol = columns.find((c) => c.col_key === activeKey)
  const isProductCode = activeCol?.col_key === 'product_code'
  const isSize = activeCol?.col_key === 'size'
  const facets = activeCol && !isProductCode && !isSize ? facetsForColumn(rows, activeCol.col_key) : []
  const categoryCounts = isProductCode ? categoryCountsFromRows(rows) : null
  const packCounts = isSize ? packCountsFromRows(rows) : null
  const selectedCategories = parseCategoryFilter(draftColFilters[PRODUCT_CODE_CATEGORY_KEY] ?? '')
  const selectedPacks = parsePackFilter(draftColFilters[SIZE_PACK_FILTER_KEY] ?? '')
  const draftValue = activeCol ? (draftColFilters[activeCol.col_key] ?? '') : ''

  const setColFilter = (colKey: string, value: string) => {
    onDraftColFiltersChange({
      ...draftColFilters,
      [colKey]: value,
    })
  }

  const toggleExactValue = (colKey: string, value: string, checked: boolean) => {
    if (checked) setColFilter(colKey, value)
    else if (draftColFilters[colKey] === value) {
      const next = { ...draftColFilters }
      delete next[colKey]
      onDraftColFiltersChange(next)
    }
  }

  const togglePack = (letter: string, checked: boolean) => {
    const set = new Set(selectedPacks)
    if (checked) set.add(letter)
    else set.delete(letter)
    const next = [...set].sort().join(',')
    if (next) setColFilter(SIZE_PACK_FILTER_KEY, next)
    else {
      const copy = { ...draftColFilters }
      delete copy[SIZE_PACK_FILTER_KEY]
      onDraftColFiltersChange(copy)
    }
  }

  const toggleCategory = (letter: string, checked: boolean) => {
    const set = new Set(selectedCategories)
    if (checked) set.add(letter)
    else set.delete(letter)
    const nextLetters = [...set].sort().join(',')
    const copy = { ...draftColFilters }
    if (nextLetters) copy[PRODUCT_CODE_CATEGORY_KEY] = nextLetters
    else delete copy[PRODUCT_CODE_CATEGORY_KEY]
    onDraftColFiltersChange(copy)
    onApply(copy)
  }

  const hasApplied = (key: string) => {
    if (key === SORT_KEY) return !!sortCol
    if (key === MRP_KEY) return !!mrpInput.trim()
    if (key === 'product_code') {
      return !!(
        appliedColFilters.product_code?.trim() ||
        draftColFilters.product_code?.trim() ||
        appliedColFilters[PRODUCT_CODE_CATEGORY_KEY]?.trim() ||
        draftColFilters[PRODUCT_CODE_CATEGORY_KEY]?.trim()
      )
    }
    if (key === 'size') {
      return !!(
        appliedColFilters.size?.trim() ||
        draftColFilters.size?.trim() ||
        appliedColFilters[SIZE_PACK_FILTER_KEY]?.trim() ||
        draftColFilters[SIZE_PACK_FILTER_KEY]?.trim()
      )
    }
    return !!(appliedColFilters[key]?.trim() || draftColFilters[key]?.trim())
  }

  return (
    <div className="flex max-h-[min(70vh,640px)] min-h-[420px] flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-700 dark:bg-zinc-900">
      <header className="flex shrink-0 items-center justify-between border-b border-zinc-200 px-3 py-3 dark:border-zinc-700">
        <button
          type="button"
          className="inline-flex items-center gap-1 text-sm font-semibold text-zinc-800 dark:text-zinc-100"
          onClick={onClose}
        >
          <ChevronLeft className="size-5" />
          Filters
        </button>
        <button
          type="button"
          className="text-xs font-semibold text-wine-700 hover:underline dark:text-wine-400"
          onClick={onClearAll}
        >
          Clear All Filters
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav className="w-[38%] max-w-[160px] shrink-0 overflow-y-auto border-r border-zinc-200 bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-950/80 sm:max-w-[180px]">
          {navItems.map((item) => {
            const active = activeKey === item.key
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveKey(item.key)}
                className={cn(
                  'relative flex w-full items-center border-b border-zinc-100 px-3 py-3.5 text-left text-xs font-medium sm:text-sm',
                  active
                    ? 'bg-white font-semibold text-wine-700 dark:bg-zinc-900 dark:text-wine-400'
                    : 'text-zinc-700 hover:bg-zinc-100/80 dark:text-zinc-300 dark:hover:bg-zinc-900/60',
                )}
              >
                {active ? (
                  <span className="absolute bottom-0 left-0 top-0 w-1 bg-wine-600" aria-hidden />
                ) : null}
                <span className="line-clamp-2 pr-1">{item.label}</span>
                {hasApplied(item.key) ? (
                  <span className="ml-auto size-1.5 shrink-0 rounded-full bg-wine-600" aria-hidden />
                ) : null}
              </button>
            )
          })}
        </nav>

        <div className="min-w-0 flex-1 overflow-y-auto bg-white dark:bg-zinc-900">
          {activeKey === SORT_KEY ? (
            <div className="space-y-4 p-4">
              <Select label="Sort by" value={sortCol} onChange={(e) => onSortColChange(e.target.value)}>
                <option value="">Default order</option>
                {columns.map((c) => (
                  <option key={c.id} value={c.col_key}>
                    {c.label}
                  </option>
                ))}
              </Select>
              <Select
                label="Order"
                value={sortDir}
                onChange={(e) => onSortDirChange(e.target.value as 'asc' | 'desc')}
              >
                <option value="asc">Low to high</option>
                <option value="desc">High to low</option>
              </Select>
            </div>
          ) : null}

          {activeKey === MRP_KEY ? (
            <div className="space-y-4 p-4">
              <p className="text-xs text-zinc-500">Find products near a target price (±% band).</p>
              <Input
                label="Target MRP (₹)"
                value={mrpInput}
                onChange={(e) => onMrpInputChange(e.target.value)}
                placeholder="e.g. 200"
                inputMode="decimal"
              />
              <Input
                label="± %"
                type="number"
                min={1}
                max={100}
                value={mrpNearPct}
                onChange={(e) => onMrpNearPctChange(Math.min(100, Math.max(1, Number(e.target.value) || 50)))}
              />
            </div>
          ) : null}

          {activeCol && activeKey !== SORT_KEY && activeKey !== MRP_KEY ? (
            <div className="p-4">
              {isProductCode ? (
                <>
                  <p className="text-xs text-zinc-500">
                    Category uses the <strong className="font-medium">5th letter</strong> of the product code.
                  </p>
                  <ul className="mt-3 space-y-3">
                    {PRODUCT_CODE_CATEGORIES.map(({ code, label }) => (
                      <li key={code} className="flex items-center justify-between gap-3">
                        <Checkbox
                          checked={selectedCategories.includes(code)}
                          onChange={(checked) => toggleCategory(code, checked)}
                          label={
                            <span className="text-sm text-zinc-800 dark:text-zinc-200">
                              {formatCategoryOption(code, label)}
                            </span>
                          }
                        />
                        <span className="shrink-0 text-xs tabular-nums text-zinc-400">
                          {formatNumber(categoryCounts?.get(code) ?? 0)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <Input
                    wrapperClassName="mt-4"
                    label="Search product code"
                    value={draftValue}
                    onChange={(e) => setColFilter(activeCol.col_key, e.target.value)}
                    placeholder="Optional text match…"
                  />
                </>
              ) : isSize ? (
                <>
                  <p className="text-xs text-zinc-500">Pack quantity (matches Size or code suffix).</p>
                  <div className="mt-3 flex flex-col gap-2">
                    {SIZE_PACK_OPTIONS.map(({ code, label }) => {
                      const active = selectedPacks.includes(code)
                      return (
                        <Button
                          key={code}
                          type="button"
                          variant={active ? 'primary' : 'outline'}
                          className="h-auto w-full justify-between px-3 py-2.5 text-sm font-medium"
                          onClick={() => togglePack(code, !active)}
                        >
                          <span>{formatPackOption(code, label)}</span>
                          <span className="text-xs tabular-nums opacity-80">
                            {formatNumber(packCounts?.get(code) ?? 0)}
                          </span>
                        </Button>
                      )
                    })}
                  </div>
                  <Input
                    wrapperClassName="mt-4"
                    label="Search size text"
                    value={draftValue}
                    onChange={(e) => setColFilter(activeCol.col_key, e.target.value)}
                    placeholder="Optional…"
                  />
                </>
              ) : (
                <>
                  <Input
                    label={`Search in ${activeCol.label}`}
                    value={draftValue}
                    onChange={(e) => setColFilter(activeCol.col_key, e.target.value)}
                    placeholder="Type to filter…"
                  />
                  {facets.length > 0 ? (
                    <ul className="mt-4 space-y-3">
                      {facets.map(([value, count]) => (
                        <li key={value} className="flex items-center justify-between gap-3">
                          <Checkbox
                            checked={draftValue === value}
                            onChange={(checked) => toggleExactValue(activeCol.col_key, value, checked)}
                            label={<span className="text-sm text-zinc-800 dark:text-zinc-200">{value}</span>}
                          />
                          <span className="shrink-0 text-xs tabular-nums text-zinc-400">{formatNumber(count)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-4 text-xs text-zinc-500">
                      Scroll the sheet to load more rows — popular values appear here as checkboxes.
                    </p>
                  )}
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>

      <footer className="shrink-0 border-t border-zinc-200 p-3 dark:border-zinc-700">
        <Button className="w-full rounded-lg py-3 text-base font-semibold" onClick={() => onApply()}>
          {selectedCategories.length > 0 ? (
            <>
              Show products (5th letter: {selectedCategories.join(', ')}) — {formatNumber(total)} in sheet
            </>
          ) : (
            <>See {formatNumber(total)}+ products</>
          )}
        </Button>
      </footer>
    </div>
  )
}