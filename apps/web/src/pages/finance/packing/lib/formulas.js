function colToIndex(label) {
  let n = 0
  for (const ch of label) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

function toNum(value) {
  if (Array.isArray(value)) return toNum(value[0])
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value == null || value === '') return 0
  const n = Number(String(value).replace(/,/g, ''))
  return Number.isFinite(n) ? n : 0
}

function sameValue(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-8
  return String(a ?? '') === String(b ?? '')
}

function roundNice(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value
  return Math.round(value * 1e8) / 1e8
}

function findSheet(sheets, name) {
  if (!name) return null
  if (sheets[name]) return sheets[name]
  const target = String(name).trim().toUpperCase()
  return Object.values(sheets).find((sheet) => sheet.name.trim().toUpperCase() === target) || null
}

function getCell(sheets, sheetName, row, col) {
  const sheet = findSheet(sheets, sheetName)
  if (!sheet) return null
  return sheet.grid[row]?.[col] || null
}

function cellValue(cell) {
  if (!cell || cell.v == null || cell.v === '') return 0
  return cell.v
}

class FormulaParser {
  constructor(input, currentSheet, sheets) {
    this.s = String(input || '')
    this.i = 0
    this.currentSheet = currentSheet
    this.sheets = sheets
  }

  peek() {
    return this.s[this.i]
  }

  skip() {
    while (this.s[this.i] === ' ') this.i += 1
  }

  parse() {
    const value = this.expr()
    this.skip()
    return value
  }

  expr() {
    let value = this.term()
    while (true) {
      this.skip()
      const op = this.peek()
      if (op !== '+' && op !== '-') break
      this.i += 1
      const right = this.term()
      value = op === '+' ? toNum(value) + toNum(right) : toNum(value) - toNum(right)
    }
    return value
  }

  term() {
    let value = this.factor()
    while (true) {
      this.skip()
      const op = this.peek()
      if (op !== '*' && op !== '/') break
      this.i += 1
      const right = this.factor()
      value = op === '*' ? toNum(value) * toNum(right) : toNum(right) === 0 ? 0 : toNum(value) / toNum(right)
    }
    return value
  }

  factor() {
    this.skip()
    if (this.peek() === '+') {
      this.i += 1
      return this.factor()
    }
    if (this.peek() === '-') {
      this.i += 1
      return -toNum(this.factor())
    }
    if (this.peek() === '(') {
      this.i += 1
      const value = this.expr()
      this.skip()
      if (this.peek() === ')') this.i += 1
      return value
    }
    if (this.peek() === '"') return this.readString()
    if (/[0-9.]/.test(this.peek() || '')) return this.readNumber()
    return this.readRefOrFunc()
  }

  readString() {
    this.i += 1
    let out = ''
    while (this.i < this.s.length && this.s[this.i] !== '"') {
      out += this.s[this.i]
      this.i += 1
    }
    if (this.peek() === '"') this.i += 1
    return out
  }

  readNumber() {
    const start = this.i
    while (/[0-9.]/.test(this.s[this.i] || '')) this.i += 1
    return Number(this.s.slice(start, this.i))
  }

  readArgs() {
    const args = []
    this.skip()
    if (this.peek() === ')') {
      this.i += 1
      return args
    }
    while (this.i < this.s.length) {
      args.push(this.parseArg())
      this.skip()
      if (this.peek() === ',') {
        this.i += 1
        continue
      }
      if (this.peek() === ')') {
        this.i += 1
        break
      }
      break
    }
    return args
  }

  parseArg() {
    this.skip()
    const saved = this.i
    try {
      const range = this.tryRange()
      if (range) return range
    } catch {
      this.i = saved
    }
    this.i = saved
    return this.expr()
  }

  tryRange() {
    const start = this.i
    const parsed = this.readReference(false)
    this.skip()
    if (this.peek() !== ':') {
      this.i = start
      return null
    }
    this.i += 1
    this.skip()
    const end = this.readReference(false, parsed.sheetName)
    const values = []
    const r1 = Math.min(parsed.row, end.row)
    const r2 = Math.max(parsed.row, end.row)
    const c1 = Math.min(parsed.col, end.col)
    const c2 = Math.max(parsed.col, end.col)
    for (let r = r1; r <= r2; r += 1) {
      for (let c = c1; c <= c2; c += 1) {
        values.push(cellValue(getCell(this.sheets, parsed.sheetName, r, c)))
      }
    }
    return values
  }

  readReference(allowRange = true, fallbackSheet) {
    this.skip()
    let sheetName = fallbackSheet || this.currentSheet

    if (this.peek() === "'") {
      const quoteStart = this.i
      this.i += 1
      let name = ''
      while (this.i < this.s.length && this.s[this.i] !== "'") {
        name += this.s[this.i]
        this.i += 1
      }
      if (this.peek() === "'") this.i += 1
      if (this.peek() === '!') {
        this.i += 1
        sheetName = name.replace(/^\[\d+\]/, '')
      } else {
        this.i = quoteStart
      }
    } else {
      const rest = this.s.slice(this.i)
      const sheetMatch = rest.match(/^([A-Za-z_][A-Za-z0-9_. ]*)!/)
      if (sheetMatch) {
        sheetName = sheetMatch[1].trim()
        this.i += sheetMatch[0].length
      }
    }

    const ref = this.s.slice(this.i).match(/^\$?([A-Za-z]{1,3})\$?(\d+)/)
    if (!ref) throw new Error('Expected cell reference')
    this.i += ref[0].length
    const col = colToIndex(ref[1].toUpperCase())
    const row = Number(ref[2]) - 1

    if (allowRange) {
      this.skip()
      if (this.peek() === ':') {
        this.i += 1
        const end = this.readReference(false, sheetName)
        const values = []
        for (let r = Math.min(row, end.row); r <= Math.max(row, end.row); r += 1) {
          for (let c = Math.min(col, end.col); c <= Math.max(col, end.col); c += 1) {
            values.push(cellValue(getCell(this.sheets, sheetName, r, c)))
          }
        }
        return values
      }
    }

    return { sheetName, row, col }
  }

  readRefOrFunc() {
    this.skip()
    const rest = this.s.slice(this.i)
    const fn = rest.match(/^([A-Za-z][A-Za-z0-9.]*)\s*\(/)
    if (fn) {
      const name = fn[1].toUpperCase()
      this.i += fn[0].length
      const args = this.readArgs()
      return this.call(name, args)
    }

    const ref = this.readReference(true)
    if (Array.isArray(ref)) return ref
    const cell = getCell(this.sheets, ref.sheetName, ref.row, ref.col)
    if (!cell || cell.v == null || cell.v === '') return 0
    return cell.v
  }

  call(name, args) {
    const flat = []
    const walk = (item) => {
      if (Array.isArray(item)) item.forEach(walk)
      else flat.push(item)
    }
    args.forEach(walk)

    if (name === 'SUM') return flat.reduce((sum, item) => sum + toNum(item), 0)
    if (name === 'AVERAGE') {
      const nums = flat.map(toNum)
      return nums.length ? nums.reduce((sum, item) => sum + item, 0) / nums.length : 0
    }
    if (name === 'MIN') return Math.min(...flat.map(toNum))
    if (name === 'MAX') return Math.max(...flat.map(toNum))
    if (name === 'ABS') return Math.abs(toNum(args[0]))
    if (name === 'ROUND') {
      const digits = toNum(args[1] ?? 0)
      const factor = 10 ** digits
      return Math.round(toNum(args[0]) * factor) / factor
    }
    if (name === 'IF') return args[0] ? args[1] : args[2]
    return toNum(args[0])
  }
}

export function evaluateFormula(formula, sheetName, sheets, hostCell) {
  const source = String(formula || '').replace(/^=/, '')
  if (!source) return hostCell?.v ?? ''
  if (source.includes('[')) return hostCell?.cached ?? hostCell?.v ?? ''
  try {
    const parser = new FormulaParser(source, sheetName, sheets)
    const result = parser.parse()
    if (Array.isArray(result)) return result[0] ?? ''
    if (typeof result === 'number') return roundNice(result)
    return result ?? ''
  } catch {
    return hostCell?.v ?? ''
  }
}

function num(cell) {
  return toNum(cell?.v)
}

function headerIndex(sheet, labels) {
  const wanted = labels.map((label) => label.toUpperCase())
  for (let r = 0; r < Math.min(sheet.grid.length, 8); r += 1) {
    const names = sheet.grid[r].map((cell) => String(cell?.v ?? '').trim().toUpperCase())
    if (wanted.every((label) => names.some((name) => name === label || name.includes(label)))) {
      const cols = {}
      names.forEach((name, index) => {
        if (name) cols[name] = index
      })
      return { row: r, names, cols }
    }
  }
  return null
}

function findCol(names, label) {
  const target = label.toUpperCase()
  const exact = names.findIndex((name) => name === target)
  if (exact >= 0) return exact
  return names.findIndex((name) => name.includes(target))
}

function setAuto(cell, value) {
  if (!cell) return
  if (cell.f || cell.auto || cell.v === '' || cell.v == null) {
    cell.v = roundNice(value)
    cell.auto = true
  }
}

function applyHeaderRules(sheet) {
  const header = headerIndex(sheet, ['OB']) || headerIndex(sheet, ['DATE'])
  if (!header) return

  const ob = findCol(header.names, 'OB')
  const receipts = findCol(header.names, 'RECEIPTS')
  const total = findCol(header.names, 'TOTAL')
  const utilized = header.names.findIndex((name) => name.startsWith('UTIL'))
  const wastage = findCol(header.names, 'WASTAGE')
  const cb = findCol(header.names, 'CB')
  const remittance = findCol(header.names, 'REMITTANCE')
  const balance = findCol(header.names, 'BALANCE')
  const soa = header.names.findIndex((name) => name.includes('SOA'))
  const transfer = header.names.findIndex((name) => name.includes('TRANSFER'))

  for (let r = header.row + 1; r < sheet.grid.length; r += 1) {
    const row = sheet.grid[r]
    const hasInput = row.some((cell) => cell?.v !== '' && cell?.v != null)
    if (!hasInput) continue

    if (sheet.name === 'PM' && total >= 0 && ob >= 0) {
      const totalValue = num(row[ob]) + (soa >= 0 ? num(row[soa]) : 0) + (receipts >= 0 ? num(row[receipts]) : 0)
      if (row[total]?.f || row[total]?.auto) setAuto(row[total], totalValue)
      else if ((row[total]?.v === '' || row[total]?.v == null) && String(row[3]?.v || '').trim()) {
        setAuto(row[total], totalValue)
      }

      if (cb >= 0 && (row[cb]?.f || row[cb]?.auto || row[cb]?.v === '' || row[cb]?.v == null)) {
        const cbValue =
          num(row[total]) -
          (utilized >= 0 ? num(row[utilized]) : 0) -
          (wastage >= 0 ? num(row[wastage]) : 0) -
          (transfer >= 0 && String(row[cb]?.f || '').includes('N') ? num(row[transfer]) : 0)
        if (row[cb]?.f || row[cb]?.auto || String(row[3]?.v || '').trim()) setAuto(row[cb], cbValue)
      }
    }

    if (sheet.name === 'ENA UTI' && total >= 0 && ob >= 0 && receipts >= 0) {
      if (row[total]?.f || row[total]?.auto || row[total]?.v === '' || row[total]?.v == null) {
        setAuto(row[total], num(row[ob]) + num(row[receipts]))
      }
      if (cb >= 0 && (row[cb]?.f || row[cb]?.auto || row[cb]?.v === '' || row[cb]?.v == null)) {
        setAuto(row[cb], num(row[total]) - (utilized >= 0 ? num(row[utilized]) : 0))
      }
    }

    if (sheet.name === 'ED' && balance >= 0 && ob >= 0 && remittance >= 0) {
      if (row[balance]?.f || row[balance]?.auto || row[balance]?.v === '' || row[balance]?.v == null) {
        setAuto(row[balance], num(row[ob]) + num(row[remittance]) - (utilized >= 0 ? num(row[utilized]) : 0))
      }
    }

    if (sheet.name === 'DESPATCHESS') {
      const totalCol = row.length > 13 ? 13 : findCol(header.names, 'TOTAL')
      if (totalCol >= 0 && (row[totalCol]?.f || row[totalCol]?.auto || row[totalCol]?.v === '' || row[totalCol]?.v == null)) {
        const sum = [7, 8, 9, 10, 11, 12].reduce((acc, index) => acc + num(row[index]), 0)
        if (row.some((cell, index) => index >= 7 && index <= 12 && cell?.v !== '' && cell?.v != null)) {
          setAuto(row[totalCol], sum)
        }
      }
    }
  }
}

export function recalcWorkbook(sheets) {
  const byName = Object.fromEntries(sheets.map((sheet) => [sheet.name, sheet]))
  for (let pass = 0; pass < 10; pass += 1) {
    let changed = false
    for (const sheet of sheets) {
      for (let r = 0; r < sheet.grid.length; r += 1) {
        for (let c = 0; c < sheet.grid[r].length; c += 1) {
          const cell = sheet.grid[r][c]
          if (!cell?.f) continue
          const next = evaluateFormula(cell.f, sheet.name, byName, cell)
          if (!sameValue(next, cell.v)) {
            cell.v = next
            changed = true
          }
        }
      }
    }
    if (!changed) break
  }
  sheets.forEach(applyHeaderRules)
  return sheets
}

export function cloneSheets(sheets) {
  return sheets.map((sheet) => ({
    ...sheet,
    merges: (sheet.merges || []).map((merge) => ({
      s: { ...merge.s },
      e: { ...merge.e },
    })),
    grid: sheet.grid.map((row) => row.map((cell) => ({ ...cell }))),
  }))
}
