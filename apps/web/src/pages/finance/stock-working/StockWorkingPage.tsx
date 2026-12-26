import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  CalendarRange,
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  FileType,
  FilterX,
  History,
  IndianRupee,
  Plus,
  Printer,
  Rows3,
  Save,
  Sheet,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Checkbox, Input, Select } from '@/components/ui/Field'
import { ErrorState } from '@/components/ui/Feedback'
import { Dropdown, MenuItem, Pagination } from '@/components/ui/Misc'
import { SearchInput } from '@/components/data/Filters'
import { MiniStat } from '@/components/data/Stats'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useDebounce } from '@/hooks/useDebounce'
import { ApiError, errorMessage } from '@/lib/api'
import { formatDateTime, formatNumber } from '@/lib/format'
import { stockWorkingService } from '@/services/stock-working.service'
import type {
  CellValue,
  ImportPreview,
  SaveChanges,
  StockWorkingFilters,
  StockWorkingRecord,
  StockWorkingSlug,
} from '@/types/stock-working'
import { exportToCsv, exportToPdf, exportToWord, printTable, type ExportColumn } from '@/lib/export'
import { cellProblem, displayCell, displayDate, editableText, toPayload } from './cells'
import { ExcelGrid, type GridRow } from './ExcelGrid'
import { ImportExcelDialog } from './ImportExcelDialog'
import { DeleteUploadDialog } from './DeleteUploadDialog'
import { ImportHistoryDialog } from './ImportHistoryDialog'
import { STOCK_WORKING_REPORTS } from './reports'

const PAGE_SIZES = [50, 100, 200, 500, 1000, 2000, 5000] as const
/** Matches server MAX_IMPORT_ROWS — one page can hold the full register. */
const ALL_ROWS_PAGE_SIZE = 100_000
type RowsPerPage = (typeof PAGE_SIZES)[number] | 'all'
const BLANK_ROWS = 2
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024
const MAX_EXTRA_COLUMNS = 500

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })

interface DraftNewRow {
  key: string
  drafts: Record<string, string>
}

let draftCounter = 0
const blankRow = (): DraftNewRow => ({ key: `new-${++draftCounter}`, drafts: {} })
const blankRows = (count: number) => Array.from({ length: count }, blankRow)
const filled = (row: DraftNewRow) => Object.values(row.drafts).some((text) => text.trim() !== '')

export function StockWorkingPage({ slug }: { slug: StockWorkingSlug }) {
  const report = STOCK_WORKING_REPORTS[slug]
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const navigate = useNavigate()
  const location = useLocation()
  const canCreate = can('stock_working.create')
  const canUpdate = can('stock_working.update')
  const canDelete = can('stock_working.delete')

  // Filters — changing any of them goes back to the first page.
  const [page, setPage] = useState(1)
  const [search, setSearchValue] = useState('')
  const [from, setFromValue] = useState('')
  const [to, setToValue] = useState('')
  const [party, setPartyValue] = useState('')
  const [brand, setBrandValue] = useState('')
  const [sheet, setSheetValue] = useState('')
  const [rowsPerPage, setRowsPerPageValue] = useState<RowsPerPage>(100)
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null)
  const pageSize = rowsPerPage === 'all' ? ALL_ROWS_PAGE_SIZE : rowsPerPage
  const resetting =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value)
      setPage(1)
    }
  const setSearch = resetting(setSearchValue)
  const setFrom = resetting(setFromValue)
  const setTo = resetting(setToValue)
  const setParty = resetting(setPartyValue)
  const setBrand = resetting(setBrandValue)
  const setSheet = resetting(setSheetValue)
  const setRowsPerPage = resetting(setRowsPerPageValue)
  const debouncedSearch = useDebounce(search.trim(), 350)

  const filters = useMemo<StockWorkingFilters>(() => {
    const value: StockWorkingFilters = {}
    if (debouncedSearch) value.search = debouncedSearch
    if (from) value.from = from
    if (to) value.to = to
    if (party) value.party = party
    if (brand) value.brand = brand
    if (sheet) value.sheet = sheet
    return value
  }, [debouncedSearch, from, to, party, brand, sheet])
  const filterKey = JSON.stringify(filters)
  const filtered = Object.keys(filters).length > 0

  const sorting: StockWorkingFilters = sort ? { sort: sort.key, dir: sort.dir } : {}
  /** First click sorts ascending, second descending, third returns to the saved order. */
  const toggleSort = (key: string) => {
    setSort((current) => (current?.key !== key ? { key, dir: 'asc' } : current.dir === 'asc' ? { key, dir: 'desc' } : null))
    setPage(1)
  }

  const list = useAsync(() => stockWorkingService.list(slug, { ...filters, ...sorting, page, pageSize }), [slug, filterKey, sort?.key, sort?.dir, page, pageSize])
  const facets = useAsync(() => stockWorkingService.facets(slug), [slug])
  const records = list.data?.data
  const summary = list.data?.summary

  // Unsaved work
  const [edits, setEdits] = useState<Record<string, { record: StockWorkingRecord; drafts: Record<string, string> }>>({})
  const [newRows, setNewRows] = useState<DraftNewRow[]>(() => (canCreate ? blankRows(BLANK_ROWS) : []))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  const columnsByKey = useMemo(() => new Map(report.columns.map((column) => [column.key, column])), [report])
  const recordsById = useRef(new Map<string, StockWorkingRecord>())
  useEffect(() => {
    for (const record of records ?? []) recordsById.current.set(record.id, record)
  }, [records])

  const filledNewRows = newRows.filter(filled)
  const dirtyCount = Object.keys(edits).length + filledNewRows.length
  const dirtyRef = useRef(0)
  useEffect(() => {
    dirtyRef.current = dirtyCount
  }, [dirtyCount])

  const clearError = (key: string) =>
    setErrors((current) => {
      if (!(key in current)) return current
      const next = { ...current }
      delete next[key]
      return next
    })

  const onCellChange = useCallback(
    (rowKey: string, columnKey: string, text: string) => {
      const column = columnsByKey.get(columnKey)
      if (!column) return
      clearError(`${rowKey}.${columnKey}`)
      if (rowKey.startsWith('new-')) {
        setNewRows((current) => {
          const index = current.findIndex((row) => row.key === rowKey)
          if (index < 0) return current
          const drafts = { ...current[index]!.drafts }
          if (text === '') delete drafts[columnKey]
          else drafts[columnKey] = text
          const next = [...current]
          next[index] = { key: rowKey, drafts }
          if (index === current.length - 1 && text !== '') next.push(blankRow())
          return next
        })
        return
      }
      setEdits((current) => {
        const record = current[rowKey]?.record ?? recordsById.current.get(rowKey)
        if (!record) return current
        const drafts = { ...(current[rowKey]?.drafts ?? {}) }
        if (text === editableText(column.type, record[columnKey] as CellValue)) delete drafts[columnKey]
        else drafts[columnKey] = text
        const next = { ...current }
        if (Object.keys(drafts).length) next[rowKey] = { record, drafts }
        else delete next[rowKey]
        return next
      })
    },
    [columnsByKey],
  )

  const discardAll = () => {
    setEdits({})
    setNewRows(canCreate ? blankRows(BLANK_ROWS) : [])
    setErrors({})
  }

  const gridRows = useMemo<GridRow[]>(
    () => [
      ...(records ?? []).map((record) => ({
        key: record.id,
        record,
        drafts: edits[record.id]?.drafts,
        isNew: false,
        deleted: false,
      })),
      ...newRows.map((row) => ({ key: row.key, drafts: filled(row) ? row.drafts : undefined, isNew: true, deleted: false })),
    ],
    [records, edits, newRows],
  )

  const [showExtra, setShowExtra] = useState(false)
  const extraKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const record of records ?? []) for (const key of Object.keys(record.extra ?? {})) if (keys.size < MAX_EXTRA_COLUMNS) keys.add(key)
    return [...keys]
  }, [records])
  const visibleExtraKeys = useMemo(() => (showExtra ? extraKeys : []), [showExtra, extraKeys])

  // Saving
  const validate = () => {
    const problems: Record<string, string> = {}
    for (const [id, edit] of Object.entries(edits)) {
      for (const column of report.columns) {
        const text = edit.drafts[column.key] ?? editableText(column.type, edit.record[column.key] as CellValue)
        if (edit.drafts[column.key] === undefined && !column.required) continue
        const problem = cellProblem(column, text)
        if (problem) problems[`${id}.${column.key}`] = problem
      }
    }
    for (const row of filledNewRows) {
      for (const column of report.columns) {
        const problem = cellProblem(column, row.drafts[column.key] ?? '')
        if (problem) problems[`${row.key}.${column.key}`] = problem
      }
    }
    return problems
  }

  const save = async () => {
    if (dirtyCount === 0 || saving) return
    const problems = validate()
    setErrors(problems)
    if (Object.keys(problems).length) {
      toast.error(`${Object.keys(problems).length} cells need fixing`, 'They are highlighted in red; hover a cell to see why.')
      return
    }
    const changes: SaveChanges = {
      upserts: [
        ...Object.entries(edits).map(([id, edit]) => ({
            key: id,
            id,
            updated_at: edit.record.updated_at,
            values: Object.fromEntries(
              report.columns.map((column) => {
                const draft = edit.drafts[column.key]
                return [column.key, draft === undefined ? ((edit.record[column.key] as CellValue) ?? null) : toPayload(column.type, draft)]
              }),
            ),
          })),
        ...filledNewRows.map((row) => ({
          key: row.key,
          values: Object.fromEntries(report.columns.map((column) => [column.key, toPayload(column.type, row.drafts[column.key] ?? '')])),
        })),
      ],
      deletes: [],
    }
    setSaving(true)
    try {
      const result = await stockWorkingService.save(slug, changes)
      const parts = [
        result.created ? `${result.created} added` : null,
        result.updated ? `${result.updated} updated` : null,
        result.deleted ? `${result.deleted} deleted` : null,
      ].filter(Boolean)
      toast.success('Changes saved', parts.join(' · '))
      discardAll()
      recordsById.current.clear()
      await Promise.all([list.reload(), facets.reload()])
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) {
        setErrors(error.fields)
        toast.error(`${Object.keys(error.fields).length} cells need fixing`, 'They are highlighted in red; hover a cell to see why.')
      } else toast.error('Could not save', errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const discard = async () => {
    const ok = await confirm({
      title: 'Discard unsaved changes?',
      message: `${dirtyCount} unsaved change${dirtyCount === 1 ? '' : 's'} will be lost.`,
      confirmLabel: 'Discard changes',
      danger: true,
    })
    if (ok) discardAll()
  }

  // Protect unsaved work from reloads, tab closes and in-app navigation.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current === 0) return
      event.preventDefault()
      event.returnValue = ''
    }
    const onClick = (event: MouseEvent) => {
      if (dirtyRef.current === 0 || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const anchor = (event.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return
      const url = new URL(anchor.href, window.location.href)
      if (url.origin !== window.location.origin || url.pathname + url.search === location.pathname + location.search) return
      event.preventDefault()
      event.stopPropagation()
      void confirm({
        title: 'Leave without saving?',
        message: `You have ${dirtyRef.current} unsaved change${dirtyRef.current === 1 ? '' : 's'} on this page. Press Save first to keep them.`,
        confirmLabel: 'Leave without saving',
        danger: true,
      }).then((ok) => {
        if (!ok) return
        dirtyRef.current = 0
        navigate(url.pathname + url.search + url.hash)
      })
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [confirm, navigate, location.pathname, location.search])

  // Upload
  const fileInput = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [preview, setPreview] = useState<ImportPreview | null>(null)

  const startUpload = async () => {
    if (dirtyCount > 0) {
      const ok = await confirm({
        title: 'Unsaved changes',
        message: `You have ${dirtyCount} unsaved change${dirtyCount === 1 ? '' : 's'}. Importing reloads the table, so press Save first to keep them — or discard them and continue.`,
        confirmLabel: 'Discard and upload',
        danger: true,
      })
      if (!ok) return
      discardAll()
    }
    fileInput.current?.click()
  }

  const onFileChosen = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      toast.error('Choose an Excel file', 'Only .xlsx and .xls workbooks can be uploaded.')
      return
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error('File too large', 'Excel files up to 15 MB can be uploaded. Split the workbook and upload it in parts.')
      return
    }
    setUploading(true)
    try {
      setPreview(await stockWorkingService.preview(slug, file))
    } catch (error) {
      toast.error('Could not read the file', errorMessage(error))
    } finally {
      setUploading(false)
    }
  }

  const onImported = async () => {
    setPreview(null)
    recordsById.current.clear()
    setPage(1)
    await Promise.all([list.reload(), facets.reload()])
  }

  // Export
  const [exporting, setExporting] = useState(false)
  const exportColumns = useMemo<ExportColumn<StockWorkingRecord>[]>(
    () =>
      report.columns.map((column) => ({
        key: column.key,
        header: column.label,
        value: (row) => row[column.key] as string | number | null | undefined,
        text: (row) => displayCell(column.type, row[column.key] as CellValue, column.scale),
        align: column.type === 'number' || column.type === 'integer' ? 'right' : 'left',
      })),
    [report],
  )

  const loadExportRows = async (scope: 'filtered' | 'all') => {
    const params = scope === 'all' ? {} : { ...filters, ...sorting }
    const batch = 500
    const first = await stockWorkingService.list(slug, { ...params, page: 1, pageSize: batch })
    const all = [...first.data]
    const pages = Math.ceil(first.pagination.total / batch)
    for (let p = 2; p <= pages; p += 1) {
      const next = await stockWorkingService.list(slug, { ...params, page: p, pageSize: batch })
      all.push(...next.data)
    }
    return all
  }

  const exportScopeLabel = (scope: 'filtered' | 'all') => {
    if (scope === 'all') return `All records (${formatNumber(summary?.all_records ?? 0)})`
    return filtered
      ? `Filtered records (${formatNumber(summary?.total_records ?? 0)})`
      : `Current view (${formatNumber(summary?.total_records ?? 0)})`
  }

  const exportMeta = (scope: 'filtered' | 'all') => {
    const stamp = new Date().toISOString().slice(0, 10)
    return {
      title: report.title,
      subtitle: exportScopeLabel(scope),
      filename: `${slug}-${scope === 'all' ? 'all' : 'filtered'}-${stamp}`,
    }
  }

  const exportExcel = async (scope: 'all' | 'filtered') => {
    setExporting(true)
    try {
      await stockWorkingService.exportExcel(slug, scope, scope === 'all' ? {} : { ...filters, ...sorting })
      if (dirtyCount) toast.info('Exported saved records', 'Unsaved changes on the page are not in the file.')
    } catch (error) {
      toast.error('Export failed', errorMessage(error))
    } finally {
      setExporting(false)
    }
  }

  const exportClient = async (kind: 'pdf' | 'doc' | 'csv' | 'print', scope: 'filtered' | 'all') => {
    setExporting(true)
    try {
      const rows = await loadExportRows(scope)
      if (!rows.length) {
        toast.info('Nothing to export', 'No records match this scope.')
        return
      }
      const meta = exportMeta(scope)
      if (kind === 'pdf') await exportToPdf(meta, exportColumns, rows)
      else if (kind === 'doc') exportToWord(meta, exportColumns, rows)
      else if (kind === 'csv') exportToCsv(meta, exportColumns, rows)
      else printTable(meta, exportColumns, rows)
      if (dirtyCount) toast.info('Exported saved records', 'Unsaved changes on the page are not in the file.')
    } catch (error) {
      toast.error('Export failed', errorMessage(error))
    } finally {
      setExporting(false)
    }
  }

  const [historyOpen, setHistoryOpen] = useState(false)
  const [deleteUploadOpen, setDeleteUploadOpen] = useState(false)

  const refreshData = () => void Promise.all([list.reload(), facets.reload()])

  const clearFilters = () => {
    setSearchValue('')
    setFromValue('')
    setToValue('')
    setPartyValue('')
    setBrandValue('')
    setSheetValue('')
    setPage(1)
  }

  const lastImport = summary?.last_import
  const total = list.data?.pagination.total ?? 0
  const dateRange = facets.data?.date_range

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Finance · Stock Working"
        title={report.title}
        description={report.description}
        actions={
          <>
            <input ref={fileInput} type="file" accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" className="hidden" onChange={onFileChosen} />
            {canCreate && (
              <Button variant="outline" icon={<Upload />} onClick={startUpload} loading={uploading}>
                {uploading ? 'Reading file…' : 'Upload Excel'}
              </Button>
            )}
            {canDelete && (
              <Button
                variant="outline"
                icon={<Trash2 />}
                onClick={() => setDeleteUploadOpen(true)}
                disabled={!summary?.all_records}
                className="border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400"
              >
                Delete upload
              </Button>
            )}
            {(canCreate || canUpdate || canDelete) && (
              <Button icon={<Save />} onClick={save} loading={saving} disabled={dirtyCount === 0}>
                {dirtyCount ? `Save (${dirtyCount})` : 'Save'}
              </Button>
            )}
            <Button variant="outline" icon={<FileSpreadsheet />} onClick={() => void exportExcel(filtered ? 'filtered' : 'all')} loading={exporting} disabled={!summary?.total_records}>
              {filtered ? 'Export Excel (filtered)' : 'Export Excel'}
            </Button>
            <Dropdown className="w-60" trigger={({ toggle }) => (
                <Button variant="outline" icon={<Download />} onClick={toggle} loading={exporting} disabled={!summary?.all_records}>
                  More exports <ChevronDown className="size-4" />
                </Button>
              )}
            >
              {(close) => (
                <div className="py-1.5">
                  <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-zinc-400">Current filters</p>
                  <MenuItem
                    icon={<FileSpreadsheet />}
                    disabled={!summary?.total_records}
                    onClick={() => {
                      close()
                      void exportExcel('filtered')
                    }}
                  >
                    Excel (.xlsx)
                  </MenuItem>
                  <MenuItem icon={<FileText />} disabled={!summary?.total_records} onClick={() => { close(); void exportClient('pdf', 'filtered') }}>
                    PDF (.pdf)
                  </MenuItem>
                  <MenuItem icon={<FileType />} disabled={!summary?.total_records} onClick={() => { close(); void exportClient('doc', 'filtered') }}>
                    Word (.doc)
                  </MenuItem>
                  <MenuItem icon={<Sheet />} disabled={!summary?.total_records} onClick={() => { close(); void exportClient('csv', 'filtered') }}>
                    CSV (.csv)
                  </MenuItem>
                  <MenuItem icon={<Printer />} disabled={!summary?.total_records} onClick={() => { close(); void exportClient('print', 'filtered') }}>
                    Print
                  </MenuItem>
                  <div className="my-1.5 border-t border-zinc-100 dark:border-white/10" role="separator" />
                  <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-zinc-400">All records</p>
                  <MenuItem icon={<FileSpreadsheet />} onClick={() => { close(); void exportExcel('all') }}>
                    Excel (.xlsx)
                  </MenuItem>
                  <MenuItem icon={<FileText />} onClick={() => { close(); void exportClient('pdf', 'all') }}>
                    PDF (.pdf)
                  </MenuItem>
                  <MenuItem icon={<FileType />} onClick={() => { close(); void exportClient('doc', 'all') }}>
                    Word (.doc)
                  </MenuItem>
                  <MenuItem icon={<Sheet />} onClick={() => { close(); void exportClient('csv', 'all') }}>
                    CSV (.csv)
                  </MenuItem>
                  <MenuItem icon={<Printer />} onClick={() => { close(); void exportClient('print', 'all') }}>
                    Print
                  </MenuItem>
                </div>
              )}
            </Dropdown>
            <Button variant="ghost" icon={<History />} onClick={() => setHistoryOpen(true)}>
              History
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniStat
          label={filtered ? 'Records (filtered)' : 'Total records'}
          value={formatNumber(summary?.total_records ?? 0)}
          hint={filtered ? `of ${formatNumber(summary?.all_records ?? 0)} saved` : undefined}
          icon={<Rows3 />}
          loading={list.loading && !summary}
        />
        <MiniStat
          label={filtered ? 'Total Value (filtered)' : 'Total Value'}
          value={rupees.format(summary?.total_value ?? 0)}
          icon={<IndianRupee />}
          tone="emerald"
          loading={list.loading && !summary}
        />
        <MiniStat
          label="Dates covered"
          value={dateRange?.min ? `${displayDate(dateRange.min)} – ${displayDate(dateRange.max ?? dateRange.min)}` : '—'}
          icon={<CalendarRange />}
          tone="amber"
          loading={facets.loading && !facets.data}
        />
        <MiniStat
          label="Last upload"
          value={lastImport ? lastImport.original_filename : 'None yet'}
          hint={lastImport ? `${formatDateTime(lastImport.committed_at)}${lastImport.uploaded_by_name ? ` · ${lastImport.uploaded_by_name}` : ''}` : undefined}
          icon={<FileSpreadsheet />}
          onClick={lastImport ? () => setHistoryOpen(true) : undefined}
          loading={list.loading && !summary}
        />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-zinc-100 p-4 dark:border-white/5">
          <div className="flex flex-wrap items-end gap-2">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder={report.partyField ? 'Search invoice, party, brand, transporter…' : 'Search statement, brand, size, item…'}
            />
            <Input type="date" aria-label="From date" title="From date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} wrapperClassName="w-40" />
            <Input type="date" aria-label="To date" title="To date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} wrapperClassName="w-40" />
            {report.sheetField && (
              <Select aria-label="Statement" value={sheet} onChange={(event) => setSheet(event.target.value)} wrapperClassName="w-48">
                <option value="">All statements</option>
                {facets.data?.sheets.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            )}
            {report.partyField && (
              <Select aria-label="Party" value={party} onChange={(event) => setParty(event.target.value)} wrapperClassName="w-52">
                <option value="">All parties</option>
                {facets.data?.parties.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            )}
            {report.brandField && (
              <Select aria-label="Brand" value={brand} onChange={(event) => setBrand(event.target.value)} wrapperClassName="w-52">
                <option value="">All brands</option>
                {facets.data?.brands.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </Select>
            )}
            {(filtered || search) && (
              <Button variant="ghost" size="sm" icon={<FilterX />} onClick={clearFilters} className="mb-1.5">
                Clear filters
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-zinc-600 dark:text-zinc-400">
            <span>
              {formatNumber(total)} record{total === 1 ? '' : 's'}
              {filtered ? ' match the filters' : ''}
              {dirtyCount > 0 && <span className="ml-2 font-medium text-amber-700 dark:text-amber-300">· {dirtyCount} unsaved</span>}
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {extraKeys.length > 0 && (
                <Checkbox checked={showExtra} onChange={setShowExtra} label={`Show extra Excel columns (${extraKeys.length})`} />
              )}
              {dirtyCount > 0 && (
                <Button variant="ghost" size="sm" icon={<Undo2 />} onClick={discard}>
                  Discard changes
                </Button>
              )}
              <label className="flex items-center gap-2">
                Rows per page
                <select
                  value={rowsPerPage}
                  onChange={(event) => {
                    const value = event.target.value
                    setRowsPerPage(value === 'all' ? 'all' : (Number(value) as RowsPerPage))
                  }}
                  className="field h-9 w-28 py-1 text-sm"
                >
                  {PAGE_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                  <option value="all">All</option>
                </select>
              </label>
            </div>
          </div>
        </div>

        {list.error && !list.data ? (
          <div className="p-6">
            <ErrorState message={errorMessage(list.error)} onRetry={list.reload} />
          </div>
        ) : (
          <>
            {list.data && total === 0 && (
              <p className="border-b border-zinc-100 px-4 py-3 text-sm text-zinc-600 dark:border-white/5 dark:text-zinc-400">
                {filtered
                  ? 'No records match these filters.'
                  : canCreate
                    ? 'No records yet. Upload an Excel file, or type rows into the blank lines below and press Save.'
                    : 'No records yet.'}
              </p>
            )}
            <ExcelGrid
              columns={report.columns}
              rows={gridRows}
              extraKeys={visibleExtraKeys}
              errors={errors}
              onCellChange={onCellChange}
              canEditExisting={canUpdate}
              loading={list.loading}
              sort={sort}
              onSort={toggleSort}
              footer={
                summary
                  ? { label: filtered ? 'Total (filtered)' : 'Total', columnKey: report.valueField, value: rupees.format(summary.total_value) }
                  : undefined
              }
            />
            <div className="flex flex-wrap items-center justify-between gap-3 p-4">
              {canCreate ? (
                <Button variant="outline" size="sm" icon={<Plus />} onClick={() => setNewRows((current) => [...current, ...blankRows(BLANK_ROWS)])}>
                  Add {BLANK_ROWS} rows
                </Button>
              ) : (
                <span />
              )}
              {rowsPerPage === 'all' || pageSize >= total ? null : (
                <Pagination page={page} pageSize={pageSize} total={total} onChange={setPage} />
              )}
            </div>
          </>
        )}
      </Card>

      {preview && (
        <ImportExcelDialog
          key={preview.importId}
          report={report}
          preview={preview}
          canUpdate={canUpdate}
          canReplace={canDelete}
          onClose={() => setPreview(null)}
          onImported={onImported}
        />
      )}
      <ImportHistoryDialog report={report} open={historyOpen} onClose={() => setHistoryOpen(false)} />
      <DeleteUploadDialog
        report={report}
        open={deleteUploadOpen}
        onClose={() => setDeleteUploadOpen(false)}
        onDeleted={refreshData}
      />
    </div>
  )
}
