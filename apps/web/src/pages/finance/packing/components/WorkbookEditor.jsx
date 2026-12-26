import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { ErrorState } from '@/components/ui/Feedback'
import { cn } from '@/lib/format'
import Icon from './Icons'
import { loadPackingWorkbookFromServer, persistPackingWorkbook } from '../lib/packing-workbook-storage'
import {
  addSheetRow,
  applyCellEdit,
  cloneSheets,
  columnHeadings,
  createBlankWorkbook,
  deleteSheetRow,
  displayValue,
  exportSheetCsv,
  exportSingleSheet,
  exportWorkbook,
  headingFor,
  isHeaderLike,
  loadWorkbookFromSources,
  loadWorkbookFromUrl,
  parseWorkbook,
  rowMatches,
  recalcWorkbook,
  SHEET_NAMES,
  visibleSize,
} from '../lib/workbook'

function isNumericHeading(heading) {
  const text = heading.toUpperCase()
  if (['L', 'Q', 'N'].includes(text.trim()) || /\b[LQN]$/.test(text.trim())) return true
  return ['OB', 'RECEIPT', 'TOTAL', 'UTIL', 'WASTAGE', '%', 'QTY', 'QUANTITY', 'PRODUCTION', 'CB', 'BALANCE', 'REMIT', 'SOA', 'PREVIOUS', 'KGS', 'ML', 'LTS', 'METER', 'CASES', 'RATE'].some((token) => text.includes(token))
}

function isPercentHeading(heading) {
  const text = heading.toUpperCase()
  return text === '%' || text.includes('%') || text.includes('PERCENT') || text.includes('PREVIOUS') || text.includes('PRIVIOUS')
}

function isRequiredHeading(heading) {
  const text = heading.toUpperCase()
  return text === 'MATERIAL' || text === 'DATE' || text.includes('PARTY')
}

function validateValue(heading, raw) {
  const text = String(raw ?? '').trim()
  if (!text || text.startsWith('=')) return ''
  if (isPercentHeading(heading)) {
    const value = Number(text)
    if (!Number.isFinite(value)) return 'Enter a percentage.'
    if (value < 0 || value > 100) return 'Percentage must be between 0 and 100.'
    return ''
  }
  if (isNumericHeading(heading) && !/^-?\d+(\.\d+)?$/.test(text)) return 'Enter a number.'
  return ''
}

function rowLabel(sheet, rowIndex) {
  const row = sheet.grid[rowIndex] || []
  const preview = row.map((cell) => displayValue(cell)).filter(Boolean).slice(0, 3).join(' · ')
  return preview ? `row ${rowIndex + 1} (${preview})` : `row ${rowIndex + 1}`
}

function ToolbarButton({ title, onClick, children, primary = false, disabled = false }) {
  return (
    <Button
      type="button"
      title={title}
      aria-label={title}
      variant={primary ? 'primary' : 'outline'}
      size="sm"
      disabled={disabled}
      onClick={onClick}
      className={cn('font-semibold', !primary && 'btn-gold-outline')}
    >
      {children}
    </Button>
  )
}

export default function WorkbookEditor({
  title,
  subtitle,
  sourceUrl,
  sourceUrls,
  exportName,
  storageKey,
  legacyStorageKeys = [],
  onDirtyChange,
  tone = 'teal',
}) {
  const [sheets, setSheets] = useState([])
  const [baseline, setBaseline] = useState([])
  const [original, setOriginal] = useState([])
  const [active, setActive] = useState(SHEET_NAMES[0])
  const [query, setQuery] = useState('')
  const [dirty, setDirty] = useState(false)
  const [savedAt, setSavedAt] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [busy, setBusy] = useState('')
  const [toast, setToast] = useState(null)
  const [selected, setSelected] = useState({ r: 0, c: 0 })
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [highlightRow, setHighlightRow] = useState(-1)
  const [errors, setErrors] = useState({})
  const [invalidDrafts, setInvalidDrafts] = useState({})
  const [dialog, setDialog] = useState(null)
  const [preview, setPreview] = useState(null)
  const [fileName, setFileName] = useState('')
  const fileRef = useRef(null)
  const tableRef = useRef(null)
  const saveLock = useRef(false)

  const accent = tone === 'indigo' ? 'indigo' : 'amber'

  function notify(message, kind = 'success') {
    setToast({ message, kind })
  }

  useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(() => setToast(null), 4200)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    const onLeave = (event) => {
      if (!dirty) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [dirty])

  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  useEffect(() => {
    let cancelled = false
    async function boot() {
      setLoading(true)
      setLoadFailed(false)
      const urls = sourceUrls?.length ? sourceUrls : [sourceUrl]
      const [templateResult, savedResult] = await Promise.allSettled([
        loadWorkbookFromSources(urls),
        loadPackingWorkbookFromServer(storageKey, legacyStorageKeys),
      ])
      if (cancelled) return
      setLoading(false)
      // Without knowing what is saved, showing an editable template would let Save overwrite it.
      if (savedResult.status === 'rejected') {
        setSheets([])
        setLoadFailed(true)
        return
      }
      const saved = savedResult.value
      const template = templateResult.status === 'fulfilled' ? templateResult.value : createBlankWorkbook()
      const initial = saved?.sheets?.length ? saved.sheets : template
      setOriginal(cloneSheets(template))
      setBaseline(cloneSheets(initial))
      setSheets(cloneSheets(initial))
      setSavedAt(saved?.savedAt || '')
      setFileName(saved?.sourceFilename || '')
      setDirty(false)
      if (saved?.sheets?.length) {
        notify(
          saved.loadedFromKey !== storageKey
            ? 'Saved workbook restored (migrated from an older save key).'
            : 'Saved workbook restored from the server.',
        )
      } else if (templateResult.status === 'rejected') {
        notify('The template could not be loaded. Upload an Excel file to continue.', 'error')
      } else {
        notify('Upload your Conti packing Excel (.xlsx) or enter data in the empty template.')
      }
    }
    boot()
    return () => {
      cancelled = true
    }
  }, [sourceUrl, sourceUrls, storageKey, legacyStorageKeys, title, loadAttempt])

  /** Nothing may be edited, uploaded or saved until the saved workbook is known. */
  const locked = loading || loadFailed

  const sheet = sheets.find((item) => item.name === active) || sheets[0]
  const size = sheet ? visibleSize(sheet) : { rows: 0, cols: 0 }
  const headings = sheet ? columnHeadings(sheet, size.cols) : []

  const visibleRows = useMemo(() => {
    if (!sheet) return []
    return sheet.grid
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => {
        if (!query.trim()) return true
        if (isHeaderLike(row)) return true
        return rowMatches(row, query)
      })
  }, [sheet, query])

  const matchCount = useMemo(() => {
    if (!sheet || !query.trim()) return 0
    return sheet.grid.filter((row) => !isHeaderLike(row) && rowMatches(row, query)).length
  }, [sheet, query])

  const selectedCell = sheet?.grid[selected.r]?.[selected.c]
  const titleLine = sheet?.grid.find((row) => isHeaderLike(row) && row.some((cell) => String(cell.v || '').length > 24))

  function markDirty(next) {
    setSheets(next)
    setDirty(true)
  }

  function commitValue(rowIndex, colIndex, value) {
    const cell = sheet.grid[rowIndex]?.[colIndex]
    const unchanged =
      String(value ?? '') === displayValue(cell) ||
      (cell?.f && String(value ?? '') === `=${cell.f}`)
    if (unchanged) {
      setEditing(false)
      return true
    }
    const heading = headingFor(sheet, colIndex)
    const message = validateValue(heading, value)
    const key = `${sheet.name}:${rowIndex}:${colIndex}`
    if (message) {
      setErrors((current) => ({ ...current, [key]: message }))
      setInvalidDrafts((current) => ({ ...current, [key]: String(value ?? '') }))
      notify(message, 'error')
      return false
    }
    setErrors((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
    setInvalidDrafts((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
    markDirty(applyCellEdit(sheets, sheet.name, rowIndex, colIndex, value))
    setEditing(false)
    return true
  }

  function startEdit(rowIndex, colIndex, preferFormula = false) {
    const cell = sheet.grid[rowIndex]?.[colIndex]
    setSelected({ r: rowIndex, c: colIndex })
    setDraft(preferFormula && cell?.f ? `=${cell.f}` : displayValue(cell))
    setEditing(true)
  }

  async function handleSave() {
    if (locked) return
    if (Object.keys(errors).length) {
      notify('Fix the highlighted fields before saving.', 'error')
      return
    }
    if (saveLock.current) return
    saveLock.current = true
    setBusy('save')
    const stamp = new Date().toISOString()
    const payload = {
      sheets,
      savedAt: stamp,
      title,
      sourceFilename: fileName || undefined,
    }
    try {
      const { savedAt } = await persistPackingWorkbook(storageKey, payload)
      setBaseline(cloneSheets(sheets))
      setDirty(false)
      const label = new Date(savedAt).toLocaleString()
      setSavedAt(label)
      notify('Changes saved to the server.')
    } catch (error) {
      notify(error.message || 'Save failed. Run database migrations and ensure you are signed in to Finance.', 'error')
    } finally {
      setBusy('')
      saveLock.current = false
    }
  }

  function handleReset() {
    if (!dirty) {
      setSheets(cloneSheets(baseline.length ? baseline : original))
      notify('There are no unsaved changes to cancel.')
      return
    }
    setDialog({
      title: 'Cancel unsaved changes?',
      body: 'Unsaved edits on this workbook will be discarded.',
      confirmLabel: 'Reset changes',
      onConfirm: () => {
        setSheets(cloneSheets(baseline.length ? baseline : original))
        setDirty(false)
        setEditing(false)
        setErrors({})
        setDialog(null)
        notify('Unsaved changes were cancelled.')
      },
    })
  }

  function nextSerial(targetSheet) {
    const heads = columnHeadings(targetSheet, targetSheet.grid[0]?.length || 0)
    const serialCol = heads.findIndex((heading) => /^(S\.?\s*NO|SI\.?\s*NO)$/i.test(heading.trim()))
    if (serialCol < 0) return { serialCol: -1, value: '' }
    const numbers = targetSheet.grid
      .filter((row) => !isHeaderLike(row))
      .map((row) => Number(row[serialCol]?.v))
      .filter((value) => Number.isFinite(value))
    return { serialCol, value: (numbers.length ? Math.max(...numbers) : 0) + 1 }
  }

  function handleAddRow() {
    const result = addSheetRow(sheets, sheet.name)
    const target = result.sheets.find((item) => item.name === sheet.name)
    const serial = nextSerial(target)
    if (serial.serialCol >= 0) {
      target.grid[result.rowIndex][serial.serialCol] = {
        v: serial.value,
        f: null,
        cached: serial.value,
        auto: false,
      }
    }
    markDirty(result.sheets)
    setHighlightRow(result.rowIndex)
    const firstEditable = serial.serialCol === 0 ? 1 : 0
    setSelected({ r: result.rowIndex, c: firstEditable })
    notify(`New row ${result.rowIndex + 1} is ready.`)
    requestAnimationFrame(() => {
      const node = tableRef.current?.querySelector(`[data-row="${result.rowIndex}"]`)
      node?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      tableRef.current?.querySelector(`[aria-label="${sheet.name} r${result.rowIndex} c${firstEditable}"]`)?.focus()
    })
  }

  function handleDeleteRow(rowIndex) {
    if (isHeaderLike(sheet.grid[rowIndex])) {
      notify('Header rows cannot be deleted.', 'error')
      return
    }
    setDialog({
      title: 'Delete this row?',
      body: `This will clear ${rowLabel(sheet, rowIndex)} on ${sheet.name}.`,
      confirmLabel: 'Delete row',
      danger: true,
      onConfirm: () => {
        markDirty(deleteSheetRow(sheets, sheet.name, rowIndex))
        setDialog(null)
        notify(`Row ${rowIndex + 1} was deleted.`)
      },
    })
  }

  async function handleUpload(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setFileName(file.name)
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      notify('Choose an Excel file with a .xlsx or .xls extension.', 'error')
      return
    }
    setBusy('upload')
    try {
      const buffer = await file.arrayBuffer()
      const parsed = parseWorkbook(buffer)
      if (!parsed.length) throw new Error('The workbook has no sheets.')
      setPreview({ fileName: file.name, sheets: parsed })
    } catch {
      notify('That file could not be read as an Excel workbook.', 'error')
    } finally {
      setBusy('')
    }
  }

  function confirmImport() {
    if (!preview) return
    const apply = () => {
      const imported = recalcWorkbook(cloneSheets(preview.sheets))
      setSheets(imported)
      setBaseline(cloneSheets(imported))
      setDirty(true)
      setFileName(preview.fileName)
      setActive(preview.sheets[0]?.name || SHEET_NAMES[0])
      setQuery('')
      setPreview(null)
      setDialog(null)
      notify(`${preview.fileName} imported. Save changes to keep this upload.`)
    }
    if (dirty || sheets.some((item) => item.grid.some((row) => !isHeaderLike(row) && row.some((cell) => cell.v !== '' && cell.v != null)))) {
      setDialog({
        title: 'Replace current data?',
        body: `Importing ${preview.fileName} will replace the records currently shown in this workbook.`,
        confirmLabel: 'Replace data',
        danger: true,
        onConfirm: apply,
      })
      return
    }
    apply()
  }

  async function handleExport(kind) {
    setBusy(kind)
    try {
      await new Promise((resolve) => setTimeout(resolve, 120))
      if (kind === 'sheet') {
        const base = exportName.replace(/\.xlsx$/i, '')
        exportSingleSheet(sheet, `${base}-${sheet.name.replace(/\s+/g, '-')}.xlsx`)
        notify(`Exported ${sheet.name} to Excel.`)
      } else if (kind === 'workbook') {
        exportWorkbook(sheets, exportName)
        notify(`Downloaded ${exportName}.`)
      } else {
        const base = exportName.replace(/\.xlsx$/i, '')
        exportSheetCsv(sheet, `${base}-${sheet.name.replace(/\s+/g, '-')}.csv`)
        notify(`Downloaded ${sheet.name} as CSV.`)
      }
    } catch {
      notify('The export could not be completed.', 'error')
    } finally {
      setBusy('')
    }
  }

  function focusCell(rowIndex, colIndex) {
    const node = tableRef.current?.querySelector(`[aria-label="${sheet.name} r${rowIndex} c${colIndex}"]`)
    node?.focus()
  }

  function moveSelection(rowIndex, colIndex, dRow, dCol) {
    const rows = visibleRows.map((item) => item.index)
    const rowPos = rows.indexOf(rowIndex)
    let nextRow = rowIndex
    let nextCol = colIndex + dCol
    if (nextCol >= size.cols) {
      nextCol = 0
      nextRow = rows[Math.min(rows.length - 1, rowPos + 1)] ?? rowIndex
    } else if (nextCol < 0) {
      nextCol = size.cols - 1
      nextRow = rows[Math.max(0, rowPos - 1)] ?? rowIndex
    }
    if (dRow) nextRow = rows[Math.max(0, Math.min(rows.length - 1, rowPos + dRow))] ?? rowIndex
    setSelected({ r: nextRow, c: nextCol })
    requestAnimationFrame(() => focusCell(nextRow, nextCol))
  }

  const suggestions = (colIndex) => {
    const heading = headings[colIndex] || ''
    if (!/SIZE|MATERIAL|BRAND|PARTY|DEPO|DESCRIPTION/i.test(heading)) return null
    const values = [...new Set(sheet.grid.flatMap((row) => {
      const value = displayValue(row[colIndex])
      return value && !isHeaderLike(row) ? [value] : []
    }))]
    return values
  }

  return (
    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-[0_16px_40px_rgba(15,23,42,0.06)]">
      <div className="border-b border-slate-200 bg-white px-4 py-5 sm:px-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-wine-800">{subtitle}</p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">{title}</h2>
            <p className="mt-1 text-sm text-slate-500">
              {sheets.length || 19} sheets · {active} · headings stay visible while you scroll
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-3 py-1 text-xs font-semibold ${dirty ? 'border border-gold-400 bg-gold-50 text-slate-800' : 'bg-emerald-50 text-emerald-800'}`}>
              {loadFailed ? 'Not loaded' : loading ? 'Loading…' : dirty ? 'Unsaved changes' : savedAt ? 'Saved' : 'Ready'}
            </span>
            <span className="text-xs text-slate-500">{locked ? '' : savedAt ? `Last saved ${savedAt}` : 'Not saved yet'}</span>
          </div>
        </div>
      </div>

      <div className="border-b border-slate-200 bg-slate-50 px-4 py-4 sm:px-6">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-wrap gap-2">
            <ToolbarButton title="Upload Excel (.xlsx)" primary onClick={() => fileRef.current?.click()} disabled={locked || busy === 'upload'}>
              <Icon name="upload" />
              {busy === 'upload' ? 'Uploading…' : 'Upload Excel (.xlsx)'}
            </ToolbarButton>
            <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleUpload} />
            <ToolbarButton title="Export the current sheet to Excel" onClick={() => handleExport('sheet')} disabled={locked || Boolean(busy)}>
              <Icon name="download" />
              {busy === 'sheet' ? 'Exporting…' : 'Export to Excel (.xlsx)'}
            </ToolbarButton>
            <ToolbarButton title="Export the full workbook to Excel" onClick={() => handleExport('workbook')} disabled={locked || Boolean(busy)}>
              <Icon name="sheet" />
              {busy === 'workbook' ? 'Exporting…' : 'Export workbook'}
            </ToolbarButton>
            <ToolbarButton title="Export the current sheet as CSV" onClick={() => handleExport('csv')} disabled={locked || Boolean(busy)}>
              <Icon name="csv" />
              {busy === 'csv' ? 'Exporting…' : 'Export CSV'}
            </ToolbarButton>
            <ToolbarButton title="Add a new row" onClick={handleAddRow} disabled={locked}>
              <Icon name="plus" />
              Add New Row
            </ToolbarButton>
            <ToolbarButton title="Save changes" primary onClick={handleSave} disabled={locked || busy === 'save'}>
              <Icon name="save" />
              {busy === 'save' ? 'Saving…' : 'Save Changes'}
            </ToolbarButton>
            <ToolbarButton title="Reset or cancel unsaved changes" onClick={handleReset} disabled={locked}>
              <Icon name="reset" />
              Reset / Cancel Changes
            </ToolbarButton>
          </div>
          <label className="relative block w-full xl:w-80">
            <span className="sr-only">Search records</span>
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
              <Icon name="search" />
            </span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search records"
              title="Search records in the active sheet"
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-gold-500 focus:ring-2 focus:ring-gold-200/80"
            />
          </label>
        </div>
        {fileName ? <p className="mt-3 text-sm text-slate-600">Selected file: {fileName}</p> : null}
        {query.trim() ? <p className="mt-2 text-sm text-slate-500">{matchCount} matching record{matchCount === 1 ? '' : 's'} in {active}</p> : null}
      </div>

      <div className="border-b border-slate-200 px-4 py-3 sm:px-6">
        <div className="tab-scroll sheet-scroll flex gap-2 overflow-x-auto pb-1">
          {(sheets.length ? sheets : SHEET_NAMES.map((name) => ({ name }))).map((item) => (
            <button
              key={item.name}
              type="button"
              title={`Open ${item.name}`}
              onClick={() => {
                setActive(item.name)
                setQuery('')
                setEditing(false)
                setSelected({ r: 0, c: 0 })
              }}
              className={`shrink-0 rounded-xl px-3 py-2 text-sm font-semibold ${
                active === item.name
                  ? 'btn-primary-action text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {item.name}
            </button>
          ))}
        </div>
      </div>

      <div className="px-4 py-4 sm:px-6">
        {titleLine ? (
          <p className="mb-3 text-sm font-medium text-slate-600">
            {titleLine.map((cell) => displayValue(cell)).filter(Boolean).slice(0, 3).join(' · ')}
          </p>
        ) : null}

        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {headings[selected.c] || 'Field'} · row {selected.r + 1}
          </span>
          <input
            value={editing ? draft : selectedCell?.f ? `=${selectedCell.f}` : displayValue(selectedCell)}
            onChange={(event) => {
              setDraft(event.target.value)
              setEditing(true)
            }}
            onFocus={() => startEdit(selected.r, selected.c, true)}
            onBlur={(event) => {
              if (editing) commitValue(selected.r, selected.c, event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                if (commitValue(selected.r, selected.c, event.currentTarget.value)) moveSelection(selected.r, selected.c, 1, 0)
              }
              if (event.key === 'Escape') setEditing(false)
            }}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-gold-500 focus:ring-2 focus:ring-gold-200/80"
            placeholder="Selected field"
            aria-label="Selected field"
          />
        </div>

        {loadFailed ? (
          <ErrorState
            message="The saved workbook could not be loaded, so editing is switched off to protect it. Check your connection and try again."
            onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
          />
        ) : loading || !sheet ? (
          <div className="rounded-2xl border border-dashed border-slate-200 px-4 py-16 text-center text-sm text-slate-500">
            Loading workbook…
          </div>
        ) : (
          <div ref={tableRef} className="sheet-scroll max-h-[640px] overflow-auto rounded-2xl border border-slate-200">
            <table className="min-w-full border-separate border-spacing-0 text-left text-sm">
              <thead>
                <tr>
                  <th className="sticky left-0 top-0 z-30 border-b border-r border-slate-200 bg-slate-100 px-3 py-3 text-xs font-semibold text-slate-500">#</th>
                  {headings.map((heading, colIndex) => (
                    <th
                      key={colIndex}
                      title={heading}
                      className="sticky top-0 z-20 min-w-[148px] border-b border-r border-slate-200 bg-slate-100 px-3 py-3 text-xs font-semibold uppercase tracking-wide text-slate-800"
                    >
                      {heading}
                      {isRequiredHeading(heading) ? <span className="ml-1 text-gold-600">*</span> : null}
                    </th>
                  ))}
                  <th className="sticky right-0 top-0 z-30 border-b border-l border-slate-200 bg-slate-100 px-3 py-3 text-xs font-semibold text-slate-500">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map(({ row, index }) => {
                  const headerRow = isHeaderLike(row)
                  return (
                  <tr
                    key={index}
                    data-row={index}
                    className={cn(
                      headerRow && 'workbook-gold-row',
                      !headerRow && (selected.r === index || highlightRow === index) && 'bg-gold-50/60',
                      !headerRow && selected.r !== index && highlightRow !== index && (index % 2 === 0 ? 'bg-white' : 'bg-slate-50'),
                    )}
                  >
                    <td className="sticky left-0 z-10 border-b border-r border-slate-200 bg-inherit px-3 py-2 text-xs font-medium text-slate-400">
                      {index + 1}
                    </td>
                    {Array.from({ length: size.cols }, (_, colIndex) => {
                      const cell = row[colIndex] || { v: '', f: null }
                      const isSelected = selected.r === index && selected.c === colIndex
                      const calculated = Boolean(!cell.header && (cell.f || cell.auto))
                      const titleChip = headerRow && Boolean(displayValue(cell))
                      const error = errors[`${sheet.name}:${index}:${colIndex}`]
                      const options = suggestions(colIndex)
                      const listId = `${sheet.name}-${index}-${colIndex}`
                      const rowHasData = row.some((item) => item?.v !== '' && item?.v != null)
                      const requiredMissing = selected.r === index && !isHeaderLike(row) && rowHasData && isRequiredHeading(headings[colIndex] || '') && !displayValue(cell)
                      return (
                        <td key={colIndex} className="border-b border-r border-slate-200 p-1 align-top">
                          <input
                            aria-label={`${sheet.name} r${index} c${colIndex}`}
                            aria-invalid={Boolean(error || requiredMissing)}
                            title={cell.f ? `=${cell.f}` : headings[colIndex]}
                            list={options ? listId : undefined}
                            inputMode={isNumericHeading(headings[colIndex] || '') ? 'decimal' : 'text'}
                            value={isSelected && editing ? draft : (invalidDrafts[`${sheet.name}:${index}:${colIndex}`] ?? displayValue(cell))}
                            readOnly={isHeaderLike(row)}
                            onFocus={() => {
                              startEdit(index, colIndex)
                              const pending = invalidDrafts[`${sheet.name}:${index}:${colIndex}`]
                              if (pending != null) setDraft(pending)
                            }}
                            onChange={(event) => {
                              setSelected({ r: index, c: colIndex })
                              setDraft(event.target.value)
                              setEditing(true)
                            }}
                            onBlur={(event) => {
                              if (!isHeaderLike(row)) commitValue(index, colIndex, event.target.value)
                            }}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault()
                                if (commitValue(index, colIndex, event.currentTarget.value)) moveSelection(index, colIndex, 1, 0)
                              }
                              if (event.key === 'Tab') {
                                commitValue(index, colIndex, event.currentTarget.value)
                              }
                              if (event.key === 'ArrowDown') {
                                event.preventDefault()
                                if (!editing || commitValue(index, colIndex, event.currentTarget.value)) moveSelection(index, colIndex, 1, 0)
                              }
                              if (event.key === 'ArrowUp') {
                                event.preventDefault()
                                if (!editing || commitValue(index, colIndex, event.currentTarget.value)) moveSelection(index, colIndex, -1, 0)
                              }
                              if (event.key === 'Escape') setEditing(false)
                            }}
                            className={cn(
                              'h-10 w-full min-w-[132px] rounded-lg border px-2 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-gold-300/50',
                              error || requiredMissing ? 'border-rose-400 bg-rose-50' : titleChip ? 'workbook-gold-chip' : 'border-transparent',
                              !error && !requiredMissing && !titleChip && calculated && 'workbook-gold-field',
                              !error && !requiredMissing && !titleChip && !calculated && 'bg-white/70 text-slate-800',
                              isSelected && 'ring-2 ring-gold-400/60',
                            )}
                          />
                          {options ? (
                            <datalist id={listId}>
                              {options.map((option) => <option key={option} value={option} />)}
                            </datalist>
                          ) : null}
                          {error ? <p className="px-1 pt-1 text-xs text-rose-600">{error}</p> : null}
                          {!error && requiredMissing ? <p className="px-1 pt-1 text-xs text-gold-700">Required</p> : null}
                        </td>
                      )
                    })}
                    <td className="sticky right-0 z-10 border-b border-l border-slate-200 bg-inherit px-2 py-1">
                      {isHeaderLike(row) ? null : (
                        <button
                          type="button"
                          title={`Delete row ${index + 1}`}
                          onClick={() => handleDeleteRow(index)}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          <Icon name="trash" className="h-3.5 w-3.5" />
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
            {visibleRows.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500">No records match this search.</p>
            ) : null}
          </div>
        )}
        <p className="mt-3 text-sm text-slate-500">
          Required fields are marked with *. Calculated fields update from the existing statement rules. Tab moves across a row, and Enter moves to the next row.
        </p>
      </div>

      {preview ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-lg font-semibold text-slate-900">Preview import</h3>
            <p className="mt-1 text-sm text-slate-600">{preview.fileName}</p>
            <div className="mt-4 max-h-72 overflow-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Sheet</th>
                    <th className="px-3 py-2">Rows</th>
                    <th className="px-3 py-2">Sample</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.sheets.map((item) => (
                    <tr key={item.name} className="border-t border-slate-100">
                      <td className="px-3 py-2 font-medium">{item.name}</td>
                      <td className="px-3 py-2">{item.grid.length}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {item.grid.flatMap((row) => row.map((cell) => displayValue(cell)).filter(Boolean)).slice(0, 4).join(' · ') || 'Empty sheet'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold" onClick={() => setPreview(null)}>
                Cancel
              </button>
              <button type="button" className="btn-primary-action rounded-xl px-3 py-2 text-sm font-semibold text-white" onClick={confirmImport}>
                Import workbook
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {dialog ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" role="dialog" aria-modal="true">
            <h3 className="text-lg font-semibold text-slate-900">{dialog.title}</h3>
            <p className="mt-2 text-sm text-slate-600">{dialog.body}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold" onClick={() => setDialog(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={`rounded-xl px-3 py-2 text-sm font-semibold text-white ${dialog.danger ? 'bg-rose-700 hover:bg-rose-800' : 'btn-primary-action'}`}
                onClick={dialog.onConfirm}
              >
                {dialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className={`fixed bottom-4 right-4 z-[70] max-w-sm rounded-xl px-4 py-3 text-sm font-medium text-white shadow-lg ${toast.kind === 'error' ? 'bg-rose-700' : 'bg-slate-900'}`} role="status">
          {toast.message}
        </div>
      ) : null}
      <span className="sr-only">{accent}</span>
    </section>
  )
}
