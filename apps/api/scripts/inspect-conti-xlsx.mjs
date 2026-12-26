import * as XLSX from 'xlsx'
import { readFileSync, existsSync } from 'fs'

const p = process.argv[2] || 'C:/Users/vasanth/Downloads/Raw & Packing Material Report (Conti).xlsx'
if (!existsSync(p)) {
  console.error('File not found:', p)
  process.exit(1)
}
const wb = XLSX.read(readFileSync(p), { type: 'buffer', cellDates: true, cellFormula: true })
console.log('Sheets:', wb.SheetNames.length)
console.log(wb.SheetNames.join(' | '))
for (const name of wb.SheetNames) {
  const ws = wb.Sheets[name]
  if (!ws?.['!ref']) {
    console.log('EMPTY', name)
    continue
  }
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' })
  const nonEmpty = rows.filter((r) => r.some((c) => String(c).trim() !== '')).length
  console.log('---', name, 'nonEmptyRows', nonEmpty)
  for (let i = 0; i < Math.min(12, rows.length); i++) {
    const line = (rows[i] || []).slice(0, 13).map((c) => String(c).slice(0, 20))
    if (line.some(Boolean)) console.log(' ', i, line.join(' | '))
  }
}