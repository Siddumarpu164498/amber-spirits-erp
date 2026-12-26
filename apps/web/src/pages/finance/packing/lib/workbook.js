import * as XLSX from 'xlsx'
import { cloneSheets, recalcWorkbook } from './formulas.js'

export const SHEET_NAMES = [
  'PM',
  'PRODUCTION',
  'GUM',
  'DESPATCHESS',
  'INWARD',
  'ENA',
  'AHW BLEND',
  'GHB BLEND',
  'ENA UTI',
  'PET BOTTELS',
  'CAPS',
  'CC BOXES',
  'LABELS',
  'CARMEL',
  'FLAVOUR',
  'TAPE ROLLS',
  'HEALS',
  'PRINTING',
  'ED',
]

export function colLabel(index) {
  let n = index + 1
  let label = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    label = String.fromCharCode(65 + rem) + label
    n = Math.floor((n - 1) / 26)
  }
  return label
}

export function displayValue(cell) {
  const value = cell?.v
  if (value == null || value === '') return ''
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return String(value)
    return String(Math.round(value * 10000) / 10000)
  }
  return String(value)
}

function formatDate(date) {
  const dd = String(date.getDate()).padStart(2, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const yy = String(date.getFullYear()).slice(-2)
  return `${dd}.${mm}.${yy}`
}

function emptyCell() {
  return { v: '', f: null, cached: '', auto: false }
}

export function emptySheet(name, rows = 12, cols = 8) {
  return {
    name,
    merges: [],
    cols: [],
    grid: Array.from({ length: rows }, () => Array.from({ length: cols }, emptyCell)),
  }
}

function cellFromXlsx(cell) {
  if (!cell) return emptyCell()
  let value = cell.v
  if (value instanceof Date) value = formatDate(value)
  if (value == null) value = ''
  return {
    v: value,
    f: cell.f ? String(cell.f) : null,
    cached: value,
    auto: Boolean(cell.f),
  }
}

function sheetToGrid(worksheet, name) {
  const ref = worksheet['!ref']
  if (!ref) return emptySheet(name)
  const range = XLSX.utils.decode_range(ref)
  const rowCount = Math.max(range.e.r + 1, 1)
  const colCount = Math.max(range.e.c + 1, 1)
  const grid = []
  for (let r = 0; r < rowCount; r += 1) {
    const row = []
    for (let c = 0; c < colCount; c += 1) {
      const address = XLSX.utils.encode_cell({ r, c })
      row.push(cellFromXlsx(worksheet[address]))
    }
    grid.push(row)
  }
  return {
    name,
    grid,
    merges: worksheet['!merges'] || [],
    cols: worksheet['!cols'] || [],
  }
}

export function normalizeWorkbook(parsedSheets) {
  const sheets = SHEET_NAMES.map((name) => {
    const found = parsedSheets.find((sheet) => sheet.name.trim().toUpperCase() === name.toUpperCase())
    return found ? { ...found, name } : emptySheet(name)
  })
  parsedSheets.forEach((sheet) => {
    const known = SHEET_NAMES.some((name) => name.toUpperCase() === sheet.name.trim().toUpperCase())
    if (!known) sheets.push(sheet)
  })
  return sheets
}

export function parseWorkbook(buffer) {
  const workbook = XLSX.read(buffer, {
    type: 'array',
    cellDates: true,
    cellFormula: true,
  })
  const parsed = workbook.SheetNames.map((name) => sheetToGrid(workbook.Sheets[name], name))
  return normalizeWorkbook(parsed)
}

export async function loadWorkbookFromUrl(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Workbook file was not found')
  const buffer = await response.arrayBuffer()
  return parseWorkbook(buffer)
}

/** Try each URL until a workbook loads (month templates may fall back to DEC-P-26). */
export async function loadWorkbookFromSources(urls) {
  const list = [...new Set((urls || []).filter(Boolean))]
  if (!list.length) throw new Error('No workbook URLs configured')
  let lastError = null
  for (const url of list) {
    try {
      return await loadWorkbookFromUrl(url)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError ?? new Error('Workbook file was not found')
}

export function createBlankWorkbook() {
  return SHEET_NAMES.map((name) => emptySheet(name))
}

const HEADER_WORDS = [
  'DATE',
  'S.NO',
  'SI NO',
  'SI.NO',
  'OB',
  'MATERIAL',
  'SIZE',
  'QTY',
  'QUANTITY',
  'PARTY',
  'DESCRIPTION',
  'RECEIPTS',
  'TOTAL',
  'UTILIZED',
  'UTILZED',
  'CB',
  'BRAND',
  'BALANCE',
  'REMITTANCE',
  'PRODUCTION',
  'DESPATCHES',
  'INO',
  'I.NO',
  'B.NO',
]

function cellText(cell) {
  return String(cell?.v ?? '').trim()
}

function isHeaderRow(row) {
  return row.some((cell) => {
    const text = cellText(cell).toUpperCase()
    return text && HEADER_WORDS.some((word) => text === word || text.includes(word))
  })
}

function isUnitRow(row) {
  const texts = row.map(cellText).filter(Boolean)
  if (!texts.length) return false
  return texts.every((text) => text.length <= 16 && !/^\d+(\.\d+)?$/.test(text) && !/^\d{2}\.\d{2}\.\d{2}$/.test(text))
}

function blankFrom(cell) {
  return { v: '', f: null, cached: '', auto: false, header: Boolean(cell?.header) }
}

export function createEmptyForms(sheets) {
  return sheets.map((sheet) => {
    const source = sheet.grid?.length ? sheet.grid : emptySheet(sheet.name).grid
    let lastHeader = -1
    source.forEach((row, index) => {
      if (index > 8) return
      if (isHeaderRow(row) || (lastHeader >= 0 && index === lastHeader + 1 && isUnitRow(row))) {
        lastHeader = index
      }
    })

    const keepUntil = lastHeader >= 0 ? lastHeader : 0
    const cols = Math.max(6, ...source.map((row) => row.length))
    const grid = source.slice(0, keepUntil + 1).map((row) =>
      Array.from({ length: cols }, (_, col) => {
        const cell = row[col]
        const value = cell?.v
        if (value == null || value === '' || typeof value === 'number' || cell?.f) {
          return { ...blankFrom(cell), header: true }
        }
        return { v: value, f: null, cached: value, auto: false, header: true }
      }),
    )

    while (grid.length < keepUntil + 11) {
      grid.push(Array.from({ length: cols }, () => emptyCell()))
    }

    return {
      name: sheet.name,
      merges: [],
      grid,
    }
  })
}

function usedBounds(sheet) {
  let maxR = 0
  let maxC = 0
  sheet.grid.forEach((row, r) => {
    row.forEach((cell, c) => {
      if ((cell?.v !== '' && cell?.v != null) || cell?.f) {
        maxR = Math.max(maxR, r)
        maxC = Math.max(maxC, c)
      }
    })
  })
  return { maxR, maxC }
}

export function visibleSize(sheet) {
  const { maxR, maxC } = usedBounds(sheet)
  let lastHeaded = 0
  sheet.grid.forEach((row) => {
    row.forEach((cell, c) => {
      if (cell?.header && cell.v) lastHeaded = Math.max(lastHeaded, c)
    })
  })
  return {
    rows: Math.min(sheet.grid.length, Math.max(maxR + 2, 8)),
    cols: Math.max(lastHeaded + 1, maxC + 1, 6),
  }
}

function usableLabel(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (!text || text.length > 36) return ''
  if (/^\d{2}\.\d{2}\.\d{2}$/.test(text) || /^\d+(\.\d+)?$/.test(text)) return ''
  return text
}

function headerBlock(sheet) {
  const flagged = sheet.grid
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.some((cell) => cell?.header))
  if (flagged.length) return flagged.map(({ row }) => row)

  const leading = []
  for (let index = 0; index < Math.min(sheet.grid.length, 8); index += 1) {
    const row = sheet.grid[index]
    if (isHeaderRow(row) || (leading.length && isUnitRow(row))) leading.push(row)
    else if (leading.length && index > 2) break
  }
  return leading
}

export function columnHeadings(sheet, cols) {
  const block = headerBlock(sheet)
  const primaryIndex = block.reduce((best, row, index) => {
    const score = row.filter((cell) => usableLabel(cell?.v)).length
    return score >= best.score ? { score, index } : best
  }, { score: -1, index: 0 }).index

  return Array.from({ length: cols }, (_, col) => {
    const primary = usableLabel(block[primaryIndex]?.[col]?.v)
    const above = []
    for (let index = primaryIndex - 1; index >= 0; index -= 1) {
      const label = usableLabel(block[index]?.[col]?.v)
      if (label) above.push(label)
    }
    const below = block
      .slice(primaryIndex + 1)
      .map((row) => usableLabel(row[col]?.v))
      .filter(Boolean)

    let label = primary
    if (!label && above.length) label = above.find((item) => item.length > 2) || above[0]
    const unit = below.find((item) => /^(KGS|IN KGS|IN LTS|IN METERS|BOOKS|QTY|ML|UTILIZED|CB)$/i.test(item) || item.length <= 12)
    if (unit && (!label || /^(QTY|QUANTITY|QUNTITY|DATE|OB|CB)$/i.test(label) || label.length <= 8)) {
      if (!label || !label.toUpperCase().includes(unit.toUpperCase())) label = [label, unit].filter(Boolean).join(' ')
    }
    if (/^[LQN]$/i.test(label)) {
      let group = above.find((item) => item.length >= 3) || ''
      if (!group) {
        for (let index = primaryIndex - 1; index >= 0 && !group; index -= 1) {
          for (let cursor = col; cursor >= 0; cursor -= 1) {
            const candidate = usableLabel(block[index]?.[cursor]?.v)
            if (candidate && candidate.length >= 3) {
              group = candidate
              break
            }
          }
        }
      }
      if (group) label = `${group} ${label}`
    }
    return label || colLabel(col)
  })
}

export function isHeaderLike(row) {
  return Boolean(row?.some((cell) => cell?.header))
}

export function headingFor(sheet, colIndex) {
  return columnHeadings(sheet, (sheet.grid[0]?.length || 0))[colIndex] || colLabel(colIndex)
}

function cellPayload(cell) {
  if (!cell) return null
  const hasValue = cell.v !== '' && cell.v != null
  if (!hasValue && !cell.f) return null
  const payload = {}
  if (cell.f) payload.f = cell.f
  if (typeof cell.v === 'number') {
    payload.t = 'n'
    payload.v = cell.v
  } else if (typeof cell.v === 'boolean') {
    payload.t = 'b'
    payload.v = cell.v
  } else {
    const text = cell.v == null ? '' : String(cell.v)
    if (text !== '' && /^-?\d+(\.\d+)?$/.test(text.trim())) {
      payload.t = 'n'
      payload.v = Number(text)
    } else {
      payload.t = 's'
      payload.v = text
    }
  }
  return payload
}

export function exportWorkbook(sheets, filename) {
  writeWorkbook(sheets, filename)
}

export function exportSingleSheet(sheet, filename) {
  writeWorkbook([sheet], filename)
}

function writeWorkbook(sheets, filename) {
  const workbook = XLSX.utils.book_new()
  sheets.forEach((sheet) => {
    const worksheet = {}
    let maxR = 0
    let maxC = 0
    sheet.grid.forEach((row, r) => {
      row.forEach((cell, c) => {
        const payload = cellPayload(cell)
        if (!payload) return
        worksheet[XLSX.utils.encode_cell({ r, c })] = payload
        maxR = Math.max(maxR, r)
        maxC = Math.max(maxC, c)
      })
    })
    worksheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: maxC } })
    if (sheet.merges?.length) worksheet['!merges'] = sheet.merges
    sheet.grid.forEach((row) => {
      row.forEach((cell, c) => {
        const address = XLSX.utils.encode_cell({ r: sheet.grid.indexOf(row), c })
        if (worksheet[address]?.t === 'n') {
          worksheet[address].z = Number.isInteger(worksheet[address].v) ? '0' : '0.00'
        }
      })
    })
    worksheet['!cols'] = Array.from({ length: maxC + 1 }, (_, index) => ({
      wch: index === 0 ? 16 : index === 3 || index === 4 ? 28 : 14,
    }))
    worksheet['!rows'] = [{ hpt: 22 }]
    XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name.slice(0, 31))
  })
  XLSX.writeFile(workbook, filename)
}

export function exportSheetCsv(sheet, filename) {
  const lines = sheet.grid.map((row) =>
    row
      .map((cell) => {
        const text = displayValue(cell)
        if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`
        return text
      })
      .join(','),
  )
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

export function applyCellEdit(sheets, sheetName, rowIndex, colIndex, raw) {
  const next = cloneSheets(sheets)
  const sheet = next.find((item) => item.name === sheetName)
  if (!sheet) return sheets
  while (sheet.grid.length <= rowIndex) {
    sheet.grid.push(Array.from({ length: sheet.grid[0]?.length || 8 }, emptyCell))
  }
  while (sheet.grid[rowIndex].length <= colIndex) sheet.grid[rowIndex].push(emptyCell())
  const cell = sheet.grid[rowIndex][colIndex]
  const text = raw == null ? '' : String(raw)
  if (text.startsWith('=')) {
    cell.f = text.slice(1)
    cell.auto = true
    cell.v = text
  } else {
    cell.f = null
    cell.auto = false
    const trimmed = text.trim()
    cell.v = trimmed !== '' && /^-?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : text
  }
  recalcWorkbook(next)
  return next
}

export function addSheetRow(sheets, sheetName) {
  const next = cloneSheets(sheets)
  const sheet = next.find((item) => item.name === sheetName)
  if (!sheet) return { sheets, rowIndex: 0 }
  const cols = Math.max(sheet.grid[0]?.length || 8, 8)
  sheet.grid.push(Array.from({ length: cols }, emptyCell))
  sheet.grid.forEach((row) => {
    while (row.length < cols) row.push(emptyCell())
  })
  return { sheets: next, rowIndex: sheet.grid.length - 1 }
}

export function deleteSheetRow(sheets, sheetName, rowIndex) {
  const next = cloneSheets(sheets)
  const sheet = next.find((item) => item.name === sheetName)
  if (!sheet?.grid[rowIndex]) return sheets
  sheet.grid[rowIndex] = sheet.grid[rowIndex].map(() => emptyCell())
  recalcWorkbook(next)
  return next
}

export function rowMatches(row, query) {
  if (!query) return true
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return row.some((cell) => displayValue(cell).toLowerCase().includes(needle))
}

export { cloneSheets, recalcWorkbook }
