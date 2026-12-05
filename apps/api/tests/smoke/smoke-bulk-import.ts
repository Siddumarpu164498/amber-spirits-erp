/**
 * Generates a sample Depot Wise Outlet Excel and verifies streaming parse helpers.
 * Usage: npx tsx scripts/smoke-bulk-import.ts [rows=1000]
 */
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { endPool } from '../../src/db/pool.js'
import { DEPOT_BULK_UPLOAD_DIR, countSheetRows, previewSheet } from '../../src/modules/depot-outlet/depot-outlet-bulk.js'

async function main() {
  const rows = Math.max(10, Number(process.argv[2] ?? 1000))
  await mkdir(DEPOT_BULK_UPLOAD_DIR, { recursive: true })
  const filePath = path.join(DEPOT_BULK_UPLOAD_DIR, `smoke-${rows}.xlsx`)

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('IMFL')
  ws.addRow([
    'S.No.',
    'Depot Code',
    'Retailer Type',
    'Outlet Code',
    'ICDC Date',
    'Product Code',
    'Product Name',
    'Unit Per Case',
    'Size',
    'Cases',
    'Bottles',
    'MRP',
    'Value',
  ])
  for (let i = 1; i <= rows; i += 1) {
    const mrp = 100 + (i % 40) * 10
    ws.addRow([
      i,
      '72',
      'A4',
      `2409${String(i).padStart(4, '0')}`,
      '01-10-2026',
      `TEST${String(i).padStart(6, '0')}PQQ`,
      `SMOKE TEST PRODUCT ${i}`,
      12,
      750,
      1,
      0,
      mrp,
      mrp * 12,
    ])
  }
  await wb.xlsx.writeFile(filePath)

  const preview = await previewSheet(filePath, 'IMFL', 10)
  console.log('Preview headers:', preview.headers.join(' | '))
  console.log('Preview rows:', preview.previewRows.length)

  const counted = await countSheetRows(filePath, 'IMFL')
  console.log(`Counted rows: ${counted} (expected ${rows})`)
  if (counted !== rows) throw new Error(`Row count mismatch: ${counted} !== ${rows}`)

  console.log('Smoke file:', filePath)
  console.log('PASS')
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => endPool())
