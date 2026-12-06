import {
  DataEditor,
  GridCellKind,
  type EditableGridCell,
  type GridCell,
  type GridColumn,
  type Item,
} from '@glideapps/glide-data-grid'
import '@glideapps/glide-data-grid/dist/index.css'
import { Columns3, Download, Eraser, Filter, Plus, Save, Search, X } from 'lucide-react'
import { FlipkartFiltersPanel } from './FlipkartFiltersPanel'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { errorMessage } from '@/lib/api'
import { formatCurrency, formatNumber } from '@/lib/format'
import { depotOutletService } from '@/services/depot-outlet.service'
import type { SpreadsheetColumn, SpreadsheetMeta, SpreadsheetRow } from '@/types/spreadsheet'

type DirtyMap = Record<string, Record<string, unknown>>

const HIDDEN_SHEET_COL_KEYS = new Set(['brand_name', 'category'])
const HIDDEN_SHEET_LABELS = new Set(['brand name', 'category'])

function visibleColumns(cols: SpreadsheetColumn[]) {
  return cols.filter(
    (c) => !HIDDEN_SHEET_COL_KEYS.has(c.col_key) && !HIDDEN_SHEET_LABELS.has(c.label.trim().toLowerCase()),
  )
}

export function SpreadsheetWorkbench({
  canCreate,
  canUpdate,
  canDelete,
  onOpenBulk,
}: {
  canCreate: boolean
  canUpdate: boolean
  canDelete: boolean
  onOpenBulk: (spreadsheetId: string) => void
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const [sheets, setSheets] = useState<SpreadsheetMeta[]>([])
  const [sheetId, setSheetId] = useState<string | null>(null)
  const [columns, setColumns] = useState<SpreadsheetColumn[]>([])
  const [rows, setRows] = useState<SpreadsheetRow[]>([])
  const [total, setTotal] = useState(0)
  const [nextOrd, setNextOrd] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState<DirtyMap>({})
  const [newRowCells, setNewRowCells] = useState<Record<string, unknown>[]>([])
  const [search, setSearch] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [mrpInput, setMrpInput] = useState('')
  const [mrpNear, setMrpNear] = useState<number | null>(null)
  const [mrpNearPct, setMrpNearPct] = useState(50)
  const [mrpMeta, setMrpMeta] = useState<{ target: number; min: number; max: number; pct: number } | null>(null)
  const [appliedColFilters, setAppliedColFilters] = useState<Record<string, string>>({})
  const [draftColFilters, setDraftColFilters] = useState<Record<string, string>>({})
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [sortCol, setSortCol] = useState<string>('')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [appliedSortCol, setAppliedSortCol] = useState('')
  const [appliedSortDir, setAppliedSortDir] = useState<'asc' | 'desc'>('asc')
  const [colManagerOpen, setColManagerOpen] = useState(false)
  const [newColLabel, setNewColLabel] = useState('')
  const [newColType, setNewColType] = useState<'text' | 'number' | 'date'>('text')
  const [newSheetOpen, setNewSheetOpen] = useState(false)
  const [newSheetName, setNewSheetName] = useState('')
  const loadingMore = useRef(false)

  const dirtyCount = Object.keys(dirty).length + newRowCells.length

  const loadSheets = useCallback(async () => {
    const data = await depotOutletService.listSheets()
    setSheets(data)
    setSheetId((current) => {
      if (current && data.some((s) => s.id === current)) return current
      return data.find((s) => s.kind === 'competitors')?.id ?? data[0]?.id ?? null
    })
  }, [])

  const buildParams = useCallback(
    (after = 0) => {
      const params: Record<string, string | number | undefined> = {
        after_ord: after,
        limit: 200,
        search: appliedSearch || undefined,
        sort_col: appliedSortCol || undefined,
        sort_dir: appliedSortDir,
        mrp_near: mrpNear ?? undefined,
        mrp_near_pct: mrpNear != null ? mrpNearPct : undefined,
      }
      for (const [k, v] of Object.entries(appliedColFilters)) {
        if (v.trim()) params[`f_${k}`] = v.trim()
      }
      return params
    },
    [appliedSearch, appliedSortCol, appliedSortDir, mrpNear, mrpNearPct, appliedColFilters],
  )

  const applyColumnFilters = useCallback(
    (draftOverride?: Record<string, string>) => {
      const mrpRaw = mrpInput.trim()
      if (mrpRaw) {
        const mrp = Number(String(mrpRaw).replace(/[₹,\s]/g, ''))
        if (!Number.isFinite(mrp) || mrp <= 0) {
          toast.error('Invalid MRP', 'Enter a positive number in Filters → MRP')
          return
        }
        setMrpNear(mrp)
      } else if (!mrpNear) {
        /* keep existing mrp_near until cleared */
      }

      const source = draftOverride ?? draftColFilters
      const next: Record<string, string> = {}
      for (const [key, raw] of Object.entries(source)) {
        const v = raw.trim()
        if (v) next[key] = v
      }
      setDraftColFilters(source)
      setAppliedSearch(search.trim())
      setAppliedColFilters(next)
      setAppliedSortCol(sortCol)
      setAppliedSortDir(sortDir)
    },
    [search, draftColFilters, sortCol, sortDir, mrpInput, mrpNear, toast],
  )

  const clearAllFilters = useCallback(() => {
    setDraftColFilters({})
    setAppliedColFilters({})
    setSortCol('')
    setAppliedSortCol('')
    setAppliedSortDir('asc')
    setSearch('')
    setAppliedSearch('')
    setMrpNear(null)
    setMrpInput('')
  }, [])

  const toggleFiltersPanel = () => {
    setFiltersOpen((open) => {
      if (!open) setDraftColFilters({ ...appliedColFilters })
      return !open
    })
  }

  const activeFilterCount = Object.values(appliedColFilters).filter((v) => v.trim()).length

  const reload = useCallback(async () => {
    if (!sheetId) return
    setLoading(true)
    try {
      const [cols, page] = await Promise.all([
        depotOutletService.listColumns(sheetId),
        depotOutletService.listSheetRows(sheetId, buildParams(0)),
      ])
      setColumns(visibleColumns(cols))
      setRows(page.data)
      if (page.pagination.total != null) setTotal(page.pagination.total)
      setNextOrd(page.pagination.next_ord)
      setMrpMeta(page.mrp_near)
      setDirty({})
      setNewRowCells([])
    } catch (err) {
      toast.error('Could not load sheet', errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [sheetId, buildParams, toast])

  useEffect(() => {
    void loadSheets().catch((err) => toast.error('Sheets', errorMessage(err)))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setAppliedSortCol(sortCol)
    setAppliedSortDir(sortDir)
  }, [sortCol, sortDir])

  useEffect(() => {
    void reload()
  }, [sheetId, appliedSearch, appliedColFilters, appliedSortCol, appliedSortDir, mrpNear, mrpNearPct]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = useCallback(async () => {
    if (!sheetId || nextOrd == null || loadingMore.current) return
    loadingMore.current = true
    try {
      const page = await depotOutletService.listSheetRows(sheetId, buildParams(nextOrd))
      setRows((prev) => [...prev, ...page.data])
      setNextOrd(page.pagination.next_ord)
      if (page.pagination.total != null) setTotal(page.pagination.total)
    } catch (err) {
      toast.error('Load more failed', errorMessage(err))
    } finally {
      loadingMore.current = false
    }
  }, [sheetId, nextOrd, buildParams, toast])

  const displayRowCount = rows.length + newRowCells.length + (canUpdate ? 1 : 0)

  const SN_COL = '__sn__'

  const gridColumns: GridColumn[] = useMemo(
    () => [
      { id: SN_COL, title: 'S.N.', width: 64 },
      ...columns.map((c) => ({
        id: c.col_key,
        title: c.label,
        width: c.width_px || 140,
      })),
    ],
    [columns],
  )

  const getCellContent = useCallback(
    ([col, row]: Item): GridCell => {
      if (col === 0) {
        const sn =
          row < rows.length ? rows[row]!.row_ord : row < rows.length + newRowCells.length ? '' : ''
        return {
          kind: GridCellKind.Text,
          data: sn === '' ? '' : String(sn),
          displayData: sn === '' ? '' : String(sn),
          allowOverlay: false,
          readonly: true,
        }
      }

      const column = columns[col - 1]
      if (!column) return { kind: GridCellKind.Loading, allowOverlay: false }

      if (row >= rows.length + newRowCells.length) {
        return {
          kind: GridCellKind.Text,
          data: '',
          displayData: '',
          allowOverlay: canUpdate,
          readonly: !canUpdate,
        }
      }

      let value: unknown
      if (row < rows.length) {
        const r = rows[row]!
        const overlay = dirty[r.id]
        value = overlay && column.col_key in overlay ? overlay[column.col_key] : r.cells[column.col_key]
      } else {
        const nr = newRowCells[row - rows.length]
        value = nr?.[column.col_key]
      }

      const text = value == null ? '' : String(value)
      if (column.data_type === 'number') {
        return {
          kind: GridCellKind.Number,
          data: text === '' ? undefined : Number(text),
          displayData: text,
          allowOverlay: canUpdate,
          readonly: !canUpdate,
        }
      }
      return {
        kind: GridCellKind.Text,
        data: text,
        displayData: text,
        allowOverlay: canUpdate,
        readonly: !canUpdate,
      }
    },
    [columns, rows, newRowCells, dirty, canUpdate],
  )

  const onCellEdited = useCallback(
    ([col, row]: Item, newValue: EditableGridCell) => {
      if (!canUpdate || col === 0) return
      const column = columns[col - 1]
      if (!column) return
      let raw: unknown =
        newValue.kind === GridCellKind.Number ? newValue.data : (newValue as { data: unknown }).data
      if (column.data_type === 'number' && raw !== '' && raw != null) {
        const n = Number(raw)
        raw = Number.isFinite(n) ? n : null
      }

      if (row < rows.length) {
        const id = rows[row]!.id
        setDirty((prev) => ({
          ...prev,
          [id]: { ...(prev[id] ?? {}), [column.col_key]: raw },
        }))
        return
      }

      const newIdx = row - rows.length
      setNewRowCells((prev) => {
        const next = [...prev]
        while (next.length <= newIdx) next.push({})
        next[newIdx] = { ...next[newIdx], [column.col_key]: raw }
        return next
      })
    },
    [canUpdate, columns, rows],
  )

  const onVisibleRegionChanged = useCallback(
    (range: { y: number; height: number }) => {
      if (range.y + range.height > rows.length - 40) void loadMore()
    },
    [rows.length, loadMore],
  )

  const onSave = async () => {
    if (!sheetId || !dirtyCount) return
    setSaving(true)
    try {
      const upserts = [
        ...Object.entries(dirty).map(([id, cells]) => ({ id, cells })),
        ...newRowCells
          .filter((c) => Object.keys(c).length > 0)
          .map((cells) => ({ cells })),
      ]
      const result = await depotOutletService.batchSaveRows(sheetId, { upserts })
      toast.success('Saved', `${result.saved} row(s) written`)
      await reload()
    } catch (err) {
      toast.error('Save failed', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const onAddColumn = async () => {
    if (!sheetId || !newColLabel.trim()) return
    try {
      await depotOutletService.addColumn(sheetId, {
        label: newColLabel.trim(),
        data_type: newColType,
        indexed: true,
      })
      setNewColLabel('')
      toast.success('Column added', newColLabel.trim())
      await reload()
    } catch (err) {
      toast.error('Add column failed', errorMessage(err))
    }
  }

  const onDeleteColumn = async (col: SpreadsheetColumn) => {
    if (!sheetId) return
    const ok = await confirm({
      title: 'Delete column',
      message: `Delete “${col.label}”? Cell values for this column will be removed.`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await depotOutletService.deleteColumn(sheetId, col.id)
      toast.success('Column deleted', col.label)
      await reload()
    } catch (err) {
      toast.error('Delete failed', errorMessage(err))
    }
  }

  const onCreateSheet = async () => {
    if (!newSheetName.trim()) return
    try {
      const sheet = await depotOutletService.createSheet(newSheetName.trim())
      setNewSheetOpen(false)
      setNewSheetName('')
      await loadSheets()
      setSheetId(sheet.id)
      toast.success('Sheet created', sheet.name)
    } catch (err) {
      toast.error('Could not create sheet', errorMessage(err))
    }
  }

  const onClearAllRows = async () => {
    if (!sheetId) return
    const sheetName = sheets.find((s) => s.id === sheetId)?.name ?? 'sheet'
    const ok = await confirm({
      title: 'Clear all rows',
      message: `Delete every row in “${sheetName}”? Column headers stay the same. This cannot be undone.`,
      confirmLabel: 'Clear all data',
      danger: true,
    })
    if (!ok) return
    try {
      const result = await depotOutletService.clearSheetRows(sheetId)
      toast.success('Data cleared', `${formatNumber(result.deleted)} row(s) removed`)
      await reload()
    } catch (err) {
      toast.error('Could not clear data', errorMessage(err))
    }
  }

  const onDeleteSheet = async (meta: SpreadsheetMeta) => {
    if (meta.kind === 'competitors') return
    const ok = await confirm({
      title: 'Delete sheet',
      message: `Delete “${meta.name}” and all its rows? This cannot be undone.`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await depotOutletService.deleteSheet(meta.id)
      await loadSheets()
      toast.success('Sheet deleted', meta.name)
    } catch (err) {
      toast.error('Could not delete sheet', errorMessage(err))
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 pb-2 dark:border-zinc-700">
        {sheets.map((s) => {
          const custom = s.kind !== 'competitors'
          const active = sheetId === s.id
          const canRemoveCustom = custom && (canCreate || canDelete)
          return (
            <span
              key={s.id}
              className={`inline-flex items-stretch rounded-t-lg ${
                active ? 'bg-wine-600 text-zinc-950' : 'bg-zinc-100 dark:bg-zinc-800'
              }`}
            >
              <button
                type="button"
                onClick={() => setSheetId(s.id)}
                className={`px-3 py-1.5 text-sm font-medium ${
                  active ? 'text-white' : 'text-zinc-700 dark:text-zinc-200'
                }`}
              >
                {s.name}
              </button>
              {canRemoveCustom ? (
                <button
                  type="button"
                  title={`Delete sheet ${s.name}`}
                  aria-label={`Delete sheet ${s.name}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    void onDeleteSheet(s)
                  }}
                  className={`rounded-tr-lg px-2 ${
                    active
                      ? 'text-white/90 hover:bg-wine-700'
                      : 'text-zinc-500 hover:bg-red-100 hover:text-red-700 dark:hover:bg-red-950/50'
                  }`}
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
            </span>
          )
        })}
        {canCreate ? (
          <Button size="sm" variant="outline" onClick={() => setNewSheetOpen(true)}>
            <Plus className="size-3.5" />
            New sheet
          </Button>
        ) : null}
        <div className="ml-auto flex flex-wrap gap-2">
          <Badge tone="wine">{formatNumber(total)} rows</Badge>
          {dirtyCount > 0 ? <Badge tone="warning">{dirtyCount} unsaved</Badge> : null}
          {canUpdate ? (
            <Button size="sm" loading={saving} disabled={!dirtyCount} onClick={() => void onSave()}>
              <Save className="size-3.5" />
              Save
            </Button>
          ) : null}
          {canCreate && sheetId ? (
            <Button size="sm" variant="secondary" onClick={() => onOpenBulk(sheetId)}>
              Bulk Import
            </Button>
          ) : null}
          {sheetId ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void depotOutletService.exportSheetCsv(sheetId, buildParams(0))}
            >
              <Download className="size-3.5" />
              Export
            </Button>
          ) : null}
          <Button
            size="sm"
            variant={filtersOpen ? 'primary' : 'outline'}
            onClick={toggleFiltersPanel}
          >
            <Filter className="size-3.5" />
            Filter
            {activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </Button>
          {canCreate ? (
            <Button size="sm" variant="outline" onClick={() => setColManagerOpen(true)}>
              <Columns3 className="size-3.5" />
              Columns
            </Button>
          ) : null}
          {(canDelete || canCreate) && sheetId && total > 0 ? (
            <Button size="sm" variant="danger" onClick={() => void onClearAllRows()}>
              <Eraser className="size-3.5" />
              Clear data
            </Button>
          ) : null}
        </div>
      </div>

      <Card className="space-y-3 p-4">
        <div className="flex overflow-hidden rounded-xl border-2 border-wine-600 bg-white shadow-sm dark:bg-zinc-900">
          <input
            type="search"
            aria-label="Search products"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                applyColumnFilters()
              }
            }}
            placeholder="Search products, brands, codes, depot…"
            className="min-w-0 flex-1 border-0 bg-transparent px-4 py-3 text-sm outline-none placeholder:text-zinc-400"
          />
          <Button
            className="h-auto shrink-0 rounded-none border-0 px-6 py-3"
            onClick={() => applyColumnFilters()}
          >
            <Search className="size-4" />
            Search
          </Button>
        </div>

        {!filtersOpen ? (
          <p className="text-xs text-zinc-500">
            Open <strong className="font-medium">Filter</strong> for column filters, sort, and MRP.
          </p>
        ) : null}
        {mrpMeta ? (
          <p className="text-xs text-zinc-500">
            Showing MRP {formatCurrency(mrpMeta.min)} – {formatCurrency(mrpMeta.max)} (±{mrpMeta.pct}% around ₹
            {mrpMeta.target})
          </p>
        ) : null}
        <p className="text-xs text-zinc-500">
          {formatNumber(total)} results
          {appliedSearch ? ` for “${appliedSearch}”` : ''}
        </p>
      </Card>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        {filtersOpen ? (
          <aside className="w-full shrink-0 lg:sticky lg:top-4 lg:w-[min(100%,520px)] xl:w-[520px]">
            <FlipkartFiltersPanel
              columns={columns}
              rows={rows}
              total={total}
              draftColFilters={draftColFilters}
              onDraftColFiltersChange={setDraftColFilters}
              sortCol={sortCol}
              sortDir={sortDir}
              onSortColChange={setSortCol}
              onSortDirChange={setSortDir}
              mrpInput={mrpInput}
              mrpNearPct={mrpNearPct}
              onMrpInputChange={setMrpInput}
              onMrpNearPctChange={setMrpNearPct}
              appliedColFilters={appliedColFilters}
              onApply={applyColumnFilters}
              onClearAll={clearAllFilters}
              onClose={() => setFiltersOpen(false)}
            />
          </aside>
        ) : null}

        <Card className="min-w-0 flex-1 overflow-hidden p-0">
          {loading && !rows.length ? (
            <div className="flex h-48 items-center justify-center text-sm text-zinc-500">Loading sheet…</div>
          ) : (
            <div className="h-[min(70vh,720px)] w-full">
              <DataEditor
                getCellContent={getCellContent}
                columns={gridColumns}
                rows={displayRowCount}
                onCellEdited={onCellEdited}
                onVisibleRegionChanged={onVisibleRegionChanged}
                rowMarkers="none"
                smoothScrollX
                smoothScrollY
                getCellsForSelection
                width="100%"
                height="100%"
              />
            </div>
          )}
        </Card>
      </div>

      <Modal
        open={colManagerOpen}
        onClose={() => setColManagerOpen(false)}
        title="Columns"
        description="Add, rename, or delete columns. Values for new columns are stored dynamically (no schema rewrite)."
        size="lg"
        footer={
          <Button variant="outline" onClick={() => setColManagerOpen(false)}>
            Close
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            <Input
              label="New column label"
              value={newColLabel}
              onChange={(e) => setNewColLabel(e.target.value)}
              wrapperClassName="flex-1"
            />
            <Select
              label="Type"
              value={newColType}
              onChange={(e) => setNewColType(e.target.value as 'text' | 'number' | 'date')}
              wrapperClassName="w-32"
            >
              <option value="text">Text</option>
              <option value="number">Number</option>
              <option value="date">Date</option>
            </Select>
            <Button onClick={() => void onAddColumn()}>Add column</Button>
          </div>
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {columns.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <span>
                  <span className="font-mono text-xs text-zinc-400">{c.letter}</span> {c.label}{' '}
                  <span className="text-xs text-zinc-400">({c.data_type})</span>
                </span>
                {canDelete ? (
                  <Button size="sm" variant="danger" onClick={() => void onDeleteColumn(c)}>
                    Delete
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      </Modal>

      <Modal
        open={newSheetOpen}
        onClose={() => setNewSheetOpen(false)}
        title="New spreadsheet"
        footer={
          <>
            <Button variant="outline" onClick={() => setNewSheetOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void onCreateSheet()}>Create</Button>
          </>
        }
      >
        <Input
          label="Sheet name"
          value={newSheetName}
          onChange={(e) => setNewSheetName(e.target.value)}
          placeholder="e.g. Depot analysis"
        />
      </Modal>
    </div>
  )
}
