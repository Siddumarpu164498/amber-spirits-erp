import XLSX from 'xlsx';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDir = path.resolve(process.env.DATA_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../data'));
const files = [
  path.join(dataDir, 'source-excel/AP-STOCK-WORKING-1.xlsx'),
  path.join(dataDir, 'source-excel/wens-cc-Latest-Copy-3.xlsx'),
];

function cellSamples(sheet: XLSX.WorkSheet, max = 12): string[] {
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' }) as unknown[][];
  return rows.slice(0, 10).map((r, i) => {
    const line = (Array.isArray(r) ? r : []).slice(0, max).map((c) => String(c ?? '').trim()).join(' | ');
    return `R${i + 1}: ${line}`.slice(0, 240);
  });
}

function formulaCount(sheet: XLSX.WorkSheet): number {
  let n = 0;
  const ref = sheet['!ref'];
  if (!ref) return 0;
  const range = XLSX.utils.decode_range(ref);
  for (let R = range.s.r; R <= Math.min(range.e.r, range.s.r + 200); R++) {
    for (let C = range.s.c; C <= Math.min(range.e.c, range.s.c + 40); C++) {
      const addr = XLSX.utils.encode_cell({ r: R, c: C });
      const cell = sheet[addr];
      if (cell?.f) n += 1;
    }
  }
  return n;
}

for (const file of files) {
  if (!existsSync(file)) {
    console.log(`MISSING: ${file}`);
    continue;
  }
  const buf = readFileSync(file);
  const wb = XLSX.read(buf, { type: 'buffer', cellFormula: true, cellDates: true });
  console.log(`\n${'='.repeat(80)}\nFILE: ${file}\nSheets: ${wb.SheetNames.length}\n`);
  for (const name of wb.SheetNames) {
    const sh = wb.Sheets[name];
    console.log(`\n--- ${name} (${sh['!ref'] ?? 'empty'}) formulas~${formulaCount(sh)} ---`);
    for (const line of cellSamples(sh)) console.log(line);
  }
}
