import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Info } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Checkbox, Input } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { ApiError, errorMessage } from '@/lib/api'
import { cn, formatDateTime, formatNumber } from '@/lib/format'
import { stockWorkingService } from '@/services/stock-working.service'
import type {
  CellValue,
  ColumnMapping,
  ImportAnalysis,
  ImportMode,
  ImportPreview,
  ImportResult,
  SheetPreview,
  SheetSelection,
} from '@/types/stock-working'
import { displayCell } from './cells'
import type { ReportConfig } from './reports'

interface SheetState {
  preview: SheetPreview
  included: boolean
  headerInput: string
  mapping: ColumnMapping
  /** Columns the user picked by hand (shown as "Set manually"). */
  manual: string[]
  sheetDate: string
}

interface ImportExcelDialogProps {
  report: ReportConfig
  /** Mount a fresh dialog per upload (key it on importId). */
  preview: ImportPreview
  canUpdate: boolean
  canReplace: boolean
  onClose: () => void
  onImported: (result: ImportResult) => void
}

const MODE_LABELS: Record<ImportMode, string> = {
  append: 'Add as new records',
  update: 'Update matching records, add the rest',
  replace: 'Replace all saved records with this file',
}

function initialSheets(preview: ImportPreview): Record<number, SheetState> {
  return Object.fromEntries(
    preview.sheets.map((sheet) => [
      sheet.index,
      {
        preview: sheet,
        included: sheet.recognised,
        headerInput: sheet.headerRow ? String(sheet.headerRow) : '',
        mapping: { ...sheet.mapping },
        manual: [],
        sheetDate: sheet.sheetDate ?? '',
      },
    ]),
  )
}

export function ImportExcelDialog({ report, preview, canUpdate, canReplace, onClose, onImported }: ImportExcelDialogProps) {
  const toast = useToast()
  const confirm = useConfirm()
  const [sheets, setSheets] = useState<Record<number, SheetState>>(() => initialSheets(preview))
  const [active, setActive] = useState<number | null>(() => {
    const first = preview.sheets.find((sheet) => sheet.recognised) ?? preview.sheets.find((sheet) => !sheet.empty) ?? preview.sheets[0]
    return first?.index ?? null
  })
  const [checked, setChecked] = useState<{ key: string; analysis?: ImportAnalysis; error?: string } | null>(null)
  const [mode, setMode] = useState<ImportMode>('append')
  const [committing, setCommitting] = useState(false)
  const [reloadingHeader, setReloadingHeader] = useState(false)
  const committed = useRef(false)

  const selections = useMemo<SheetSelection[]>(
    () =>
      Object.values(sheets)
        .filter((sheet) => sheet.included && sheet.preview.headerRow)
        .map((sheet) => ({
          index: sheet.preview.index,
          headerRow: sheet.preview.headerRow!,
          mapping: sheet.mapping,
          sheetDate: sheet.sheetDate || null,
        })),
    [sheets],
  )
  const selectionKey = JSON.stringify(selections)

  // Re-check the rows whenever the sheets or the mapping change, so the counts below are always current.
  useEffect(() => {
    if (selections.length === 0) return
    const key = JSON.stringify(selections)
    let stale = false
    const timer = setTimeout(() => {
      stockWorkingService
        .analyse(report.slug, preview.importId, selections)
        .then((analysis) => !stale && setChecked({ key, analysis }))
        .catch((error) => !stale && setChecked({ key, error: errorMessage(error) }))
    }, 350)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [selections, preview.importId, report.slug])

  const analysing = selections.length > 0 && checked?.key !== selectionKey
  const analysis = selections.length > 0 ? (checked?.analysis ?? null) : null
  const analysisError = checked?.key === selectionKey ? (checked.error ?? null) : null

  const activeSheet = active !== null ? sheets[active] : undefined
  const update = (index: number, patch: Partial<SheetState>) =>
    setSheets((current) => ({ ...current, [index]: { ...current[index]!, ...patch } }))

  const setColumn = (fieldKey: string, value: string) => {
    if (!activeSheet) return
    const column = value === '' ? null : Number(value)
    const mapping: ColumnMapping = { ...activeSheet.mapping }
    // An Excel column feeds one website column; picking it again moves it.
    if (column !== null) for (const key of Object.keys(mapping)) if (mapping[key] === column) mapping[key] = null
    mapping[fieldKey] = column
    update(activeSheet.preview.index, { mapping, manual: [...new Set([...activeSheet.manual, fieldKey])] })
  }

  const applyHeaderRow = async () => {
    if (!activeSheet) return
    const row = Number(activeSheet.headerInput)
    if (!Number.isInteger(row) || row < 1) {
      toast.error('Enter the Excel row number of the header row')
      return
    }
    setReloadingHeader(true)
    try {
      const sheet = await stockWorkingService.sheet(report.slug, preview.importId, activeSheet.preview.index, row)
      update(sheet.index, { preview: sheet, mapping: { ...sheet.mapping }, manual: [], included: true, headerInput: String(sheet.headerRow ?? row) })
    } catch (error) {
      toast.error('Could not read that row', errorMessage(error))
    } finally {
      setReloadingHeader(false)
    }
  }

  const close = () => {
    if (committing) return
    if (!committed.current) void stockWorkingService.cancel(report.slug, preview.importId).catch(() => undefined)
    onClose()
  }

  const commit = async () => {
    if (!analysis) return
    let confirmDuplicateFile = false
    let confirmOverwrite = false
    if (preview.duplicateOf) {
      const dup = preview.duplicateOf
      const ok = await confirm({
        title: 'This file was already imported',
        message: `A file with exactly the same contents ("${dup.original_filename}") was imported on ${formatDateTime(dup.committed_at)}${dup.uploaded_by_name ? ` by ${dup.uploaded_by_name}` : ''}. Import it again?`,
        confirmLabel: 'Import again',
      })
      if (!ok) return
      confirmDuplicateFile = true
    }
    if (mode === 'replace') {
      const ok = await confirm({
        title: 'Replace all saved records?',
        message: `All ${formatNumber(analysis.existingRecords)} saved records in ${report.title} will be removed and replaced by ${formatNumber(analysis.totals.records)} rows from this file.`,
        confirmLabel: 'Replace records',
        danger: true,
      })
      if (!ok) return
      confirmOverwrite = true
    }
    if (mode === 'update') {
      const ok = await confirm({
        title: 'Overwrite matching records?',
        message: `${formatNumber(analysis.totals.matchingExisting)} saved records match rows in this file and will be overwritten with the file's values. Other rows are added as new records.`,
        confirmLabel: 'Update records',
      })
      if (!ok) return
      confirmOverwrite = true
    }

    setCommitting(true)
    try {
      const result = await stockWorkingService.commit(report.slug, preview.importId, { sheets: selections, mode, confirmDuplicateFile, confirmOverwrite })
      committed.current = true
      const details = [
        result.updated ? `${formatNumber(result.updated)} updated` : null,
        result.replaced ? `${formatNumber(result.replaced)} old records replaced` : null,
        result.duplicates ? `${formatNumber(result.duplicates)} already saved, skipped` : null,
        result.invalid ? `${formatNumber(result.invalid)} rows with problems not imported` : null,
      ].filter(Boolean)
      toast.success(`Imported ${formatNumber(result.inserted)} records from ${result.filename}`, details.join(' · ') || undefined)
      onImported(result)
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) toast.warning('Import not finished', error.message)
      else toast.error('Import failed', errorMessage(error))
    } finally {
      setCommitting(false)
    }
  }

  const includedCount = selections.length
  const totals = analysis?.totals
  const importable = !!totals && totals.records > 0 && !analysing && !analysisError
  const activeAnalysis = analysis?.sheets.find((sheet) => sheet.index === active)
  const problems = analysis?.sheets.flatMap((sheet) => sheet.problems) ?? []
  const mappedColumns = new Set(Object.values(activeSheet?.mapping ?? {}).filter((value): value is number => value !== null))
  const unmappedHeaders = activeSheet?.preview.headers.filter((header) => !mappedColumns.has(header.index)) ?? []
  const missingRequired = activeSheet
    ? report.columns.filter((column) => column.required && !column.fromSheet && activeSheet.mapping[column.key] == null)
    : []

  return (
    <Modal
      open
      onClose={close}
      locked={committing}
      size="2xl"
      title={`Upload Excel — ${report.title}`}
      description={`${preview.filename} · ${formatBytes(preview.fileSize)} · ${preview.sheets.length} sheet${preview.sheets.length === 1 ? '' : 's'}`}
      footer={
        <>
          <Button variant="outline" onClick={close} disabled={committing}>
            Cancel
          </Button>
          <Button onClick={commit} loading={committing} disabled={!importable} icon={<CheckCircle2 />}>
            {totals ? `Import ${formatNumber(totals.records)} records` : 'Import'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {preview.duplicateOf && (
          <Notice tone="warning">
            This exact file was already imported on {formatDateTime(preview.duplicateOf.committed_at)}
            {preview.duplicateOf.uploaded_by_name ? ` by ${preview.duplicateOf.uploaded_by_name}` : ''}. Rows already saved are skipped unless you choose to
            update or replace.
          </Notice>
        )}

        <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
          <section>
            <h3 className="mb-2 text-sm font-semibold text-zinc-900 dark:text-white">Sheets in the workbook</h3>
            <ul className="max-h-[52vh] space-y-1 overflow-y-auto pr-1">
              {preview.sheets.map((sheet) => {
                const state = sheets[sheet.index]
                if (!state) return null
                const result = analysis?.sheets.find((candidate) => candidate.index === sheet.index)
                return (
                  <li
                    key={sheet.index}
                    className={cn(
                      'flex items-start gap-2 rounded-xl border px-2.5 py-2 transition',
                      active === sheet.index ? 'border-wine-400 bg-wine-50/60 dark:border-wine-500/50 dark:bg-wine-500/10' : 'border-zinc-200 dark:border-white/10',
                    )}
                  >
                    <Checkbox
                      checked={state.included}
                      disabled={sheet.empty || !state.preview.headerRow}
                      onChange={(included) => update(sheet.index, { included })}
                    />
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setActive(sheet.index)}>
                      <span className="block truncate text-sm font-medium text-zinc-900 dark:text-white">{sheet.name}</span>
                      <span className="block text-xs text-zinc-500">
                        {sheet.empty
                          ? 'Empty sheet'
                          : state.included && result
                            ? `${formatNumber(result.records)} rows to import${result.invalid ? ` · ${result.invalid} with problems` : ''}`
                            : `${formatNumber(state.preview.dataRowCount)} rows`}
                      </span>
                      {!sheet.empty && !state.preview.recognised && (
                        <span className="mt-0.5 block text-[11px] text-amber-700 dark:text-amber-300">Columns not recognised — map them to include</span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>

          {activeSheet ? (
            <section className="min-w-0 space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-sm font-semibold text-zinc-900 dark:text-white">Column matching — {activeSheet.preview.name}</h3>
                  <p className="text-xs text-zinc-500">
                    Website columns on the left, the Excel column feeding each one on the right. Change any match that is wrong.
                  </p>
                </div>
                <div className="flex items-end gap-2">
                  <Input
                    label="Header row"
                    type="number"
                    min={1}
                    value={activeSheet.headerInput}
                    onChange={(event) => update(activeSheet.preview.index, { headerInput: event.target.value })}
                    wrapperClassName="w-28"
                    className="h-9"
                  />
                  <Button variant="outline" size="sm" className="mb-0.5" onClick={applyHeaderRow} loading={reloadingHeader}>
                    Read row
                  </Button>
                </div>
                {report.sheetField && (
                  <Input
                    label="Statement date"
                    type="date"
                    value={activeSheet.sheetDate}
                    onChange={(event) => update(activeSheet.preview.index, { sheetDate: event.target.value })}
                    wrapperClassName="w-44"
                    className="h-9"
                    hint={activeSheet.preview.sheetDate ? 'Read from the sheet title' : 'Not found in the sheet — set it'}
                  />
                )}
              </div>

              {!activeSheet.included && !activeSheet.preview.empty && (
                <Notice tone="info">
                  This sheet is not included. Tick it in the list to import its rows.
                </Notice>
              )}
              {activeSheet.included && missingRequired.length > 0 && (
                <Notice tone="warning">
                  {missingRequired.map((column) => column.label).join(' and ')} {missingRequired.length === 1 ? 'is' : 'are'} required but not matched. Pick the Excel
                  column below, or rows without it will be listed as problems.
                </Notice>
              )}

              <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-white/10">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="bg-zinc-50 text-left text-xs font-semibold text-zinc-600 dark:bg-white/5 dark:text-zinc-300">
                    <tr>
                      <th className="px-3 py-2">Website column</th>
                      <th className="px-3 py-2">Excel column</th>
                      <th className="px-3 py-2">Match</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-white/5">
                    {report.columns.map((column) => {
                      const mapped = activeSheet.mapping[column.key]
                      const kind = activeSheet.manual.includes(column.key) ? 'manual' : mapped != null ? activeSheet.preview.matchKind[column.key] ?? 'manual' : null
                      return (
                        <tr key={column.key}>
                          <td className="px-3 py-1.5 font-medium text-zinc-900 dark:text-white">
                            {column.label}
                            {column.required && <span className="text-red-600"> *</span>}
                          </td>
                          <td className="px-3 py-1.5">
                            <select
                              aria-label={`Excel column for ${column.label}`}
                              value={mapped ?? ''}
                              onChange={(event) => setColumn(column.key, event.target.value)}
                              className="field h-9 w-full py-1 text-sm"
                            >
                              <option value="">{column.fromSheet ? '— Take from the sheet —' : '— Not in this file —'}</option>
                              {activeSheet.preview.headers.map((header) => (
                                <option key={header.index} value={header.index}>
                                  {header.letter} · {header.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-1.5">
                            {kind === 'exact' && <Badge tone="success">Matched</Badge>}
                            {kind === 'similar' && <Badge tone="warning">Similar name — check</Badge>}
                            {kind === 'manual' && <Badge tone="info">Set manually</Badge>}
                            {kind === null && (column.fromSheet ? <Badge tone="neutral">From sheet</Badge> : <Badge tone={column.required ? 'danger' : 'neutral'}>Not matched</Badge>)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {unmappedHeaders.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Excel columns not matched to a website column ({unmappedHeaders.length}) — their values are kept with each record as extra data and
                    included in exports:
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {unmappedHeaders.map((header) => (
                      <span key={header.index} className="rounded-md bg-zinc-100 px-2 py-0.5 text-xs text-zinc-700 dark:bg-white/10 dark:text-zinc-200">
                        {header.letter} · {header.label}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {activeSheet.preview.sampleRows.length > 0 && (
                <details className="rounded-xl border border-zinc-200 dark:border-white/10">
                  <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    First rows as they appear in Excel (below header row {activeSheet.preview.headerRow})
                  </summary>
                  <div className="overflow-x-auto bg-white p-2 text-black">
                    <table className="border-collapse text-xs">
                      <thead>
                        <tr>
                          {activeSheet.preview.headers.map((header) => (
                            <th key={header.index} className="border border-black px-2 py-1 text-left font-bold whitespace-nowrap">
                              {header.letter} · {header.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {activeSheet.preview.sampleRows.map((row, i) => (
                          <tr key={i}>
                            {activeSheet.preview.headers.map((header) => (
                              <td key={header.index} className="border border-black px-2 py-1 whitespace-nowrap">
                                {rawCell(row[header.index])}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}

              {activeSheet.included && activeAnalysis && activeAnalysis.sample.length > 0 && (
                <div>
                  <p className="mb-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300">How the first rows will be saved</p>
                  <div className="overflow-x-auto bg-white text-black">
                    <table className="border-collapse text-xs">
                      <thead>
                        <tr>
                          <th className="border border-black px-2 py-1 font-bold">Excel row</th>
                          {report.columns.map((column) => (
                            <th key={column.key} className="border border-black px-2 py-1 text-left font-bold whitespace-nowrap">
                              {column.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {activeAnalysis.sample.map((row) => (
                          <tr key={row._row}>
                            <td className="border border-black px-2 py-1 text-center">{row._row}</td>
                            {report.columns.map((column) => (
                              <td
                                key={column.key}
                                className={cn('border border-black px-2 py-1 whitespace-nowrap', column.type !== 'text' && column.type !== 'date' && 'text-right')}
                              >
                                {displayCell(column.type, row[column.key] as CellValue, column.scale)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          ) : (
            <p className="text-sm text-zinc-500">This workbook has no sheets with data.</p>
          )}
        </div>

        <section className="rounded-2xl border border-zinc-200 p-4 dark:border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
              Check before importing{includedCount ? ` — ${includedCount} sheet${includedCount === 1 ? '' : 's'} selected` : ''}
            </h3>
            {analysing && <span className="text-xs text-zinc-500">Checking rows…</span>}
          </div>
          {includedCount === 0 ? (
            <p className="mt-2 text-sm text-zinc-500">Tick at least one sheet to import.</p>
          ) : analysisError ? (
            <Notice tone="danger" className="mt-3">
              {analysisError}
            </Notice>
          ) : totals ? (
            <>
              <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Count label="Rows ready to import" value={totals.records} tone="success" />
                <Count label="Rows with problems (not imported)" value={totals.invalid} tone={totals.invalid ? 'danger' : 'neutral'} />
                <Count label="Already saved (identical)" value={totals.duplicates} tone={totals.duplicates ? 'warning' : 'neutral'} />
                <Count label="Total / blank lines skipped" value={totals.summaryRows + totals.blankRows} tone="neutral" />
              </dl>

              {totals.repeatedInFile > 0 && (
                <Notice tone="warning" className="mt-3">
                  {formatNumber(totals.repeatedInFile)} rows repeat another row of this file exactly. They are imported as they appear in Excel — remove them from
                  the file first if they are accidental.
                </Notice>
              )}

              {problems.length > 0 && (
                <details className="mt-3 rounded-xl border border-red-200 bg-red-50/50 dark:border-red-500/20 dark:bg-red-500/5" open={problems.length <= 5}>
                  <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-300">
                    {formatNumber(totals.invalid)} rows need attention — fix them in Excel or the mapping and upload again, or add them on the page after importing
                  </summary>
                  <ul className="max-h-48 space-y-1 overflow-y-auto px-3 pb-2 text-xs text-red-800 dark:text-red-200">
                    {problems.map((problem) => (
                      <li key={`${problem.sheet}-${problem.row}`}>
                        <span className="font-semibold">
                          {problem.sheet}, row {problem.row}:
                        </span>{' '}
                        {problem.messages.join('; ')}
                      </li>
                    ))}
                    {totals.invalid > problems.length && <li>…and {formatNumber(totals.invalid - problems.length)} more</li>}
                  </ul>
                </details>
              )}

              <fieldset className="mt-4">
                <legend className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  How to save ({formatNumber(analysis!.existingRecords)} records are saved already)
                </legend>
                <div className="mt-2 grid gap-2 md:grid-cols-3">
                  {(['append', 'update', 'replace'] as ImportMode[]).map((option) => {
                    const disabled =
                      (option === 'update' && (!canUpdate || analysis!.existingRecords === 0)) ||
                      (option === 'replace' && (!canReplace || analysis!.existingRecords === 0))
                    return (
                      <label
                        key={option}
                        className={cn(
                          'flex cursor-pointer gap-2 rounded-xl border p-3 text-sm transition',
                          mode === option ? 'border-wine-500 bg-wine-50/60 dark:bg-wine-500/10' : 'border-zinc-200 dark:border-white/10',
                          disabled && 'cursor-not-allowed opacity-50',
                        )}
                      >
                        <input
                          type="radio"
                          name="import-mode"
                          className="mt-0.5 accent-wine-600"
                          checked={mode === option}
                          disabled={disabled}
                          onChange={() => setMode(option)}
                        />
                        <span>
                          <span className="block font-medium text-zinc-900 dark:text-white">{MODE_LABELS[option]}</span>
                          <span className="block text-xs text-zinc-500">
                            {option === 'append' && 'Saved records are left untouched; rows identical to a saved record are skipped.'}
                            {option === 'update' && `${formatNumber(totals.matchingExisting)} rows match saved records and will overwrite them. You confirm first.`}
                            {option === 'replace' && 'Every saved record is removed first. You confirm first.'}
                          </span>
                        </span>
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            </>
          ) : (
            <p className="mt-2 text-sm text-zinc-500">Checking rows…</p>
          )}
        </section>
      </div>
    </Modal>
  )
}

function Count({ label, value, tone }: { label: string; value: number; tone: 'success' | 'danger' | 'warning' | 'neutral' }) {
  return (
    <div className="rounded-xl bg-zinc-50 px-3 py-2 dark:bg-white/5">
      <dt className="text-[11px] leading-tight text-zinc-500">{label}</dt>
      <dd
        className={cn(
          'text-lg font-bold',
          tone === 'success' && 'text-emerald-700 dark:text-emerald-300',
          tone === 'danger' && 'text-red-700 dark:text-red-300',
          tone === 'warning' && 'text-amber-700 dark:text-amber-300',
          tone === 'neutral' && 'text-zinc-900 dark:text-white',
        )}
      >
        {formatNumber(value)}
      </dd>
    </div>
  )
}

function Notice({ tone, children, className }: { tone: 'info' | 'warning' | 'danger'; children: ReactNode; className?: string }) {
  const Icon = tone === 'info' ? Info : tone === 'warning' ? AlertTriangle : FileSpreadsheet
  return (
    <div
      className={cn(
        'flex gap-2 rounded-xl px-3 py-2 text-sm',
        tone === 'info' && 'bg-sky-50 text-sky-800 dark:bg-sky-500/10 dark:text-sky-200',
        tone === 'warning' && 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200',
        tone === 'danger' && 'bg-red-50 text-red-800 dark:bg-red-500/10 dark:text-red-200',
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div>{children}</div>
    </div>
  )
}

const rawCell = (value: CellValue | undefined) => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return value.toLocaleString('en-IN', { maximumFractionDigits: 4 })
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const date = new Date(value)
    if (!Number.isNaN(date.getTime())) return date.toLocaleDateString('en-GB').replaceAll('/', '-')
  }
  return value
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
