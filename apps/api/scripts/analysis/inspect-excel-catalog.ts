/**
 * Phase 1 inventory: list Excel/CSV files under uploads and summarize sheet names + header row.
 * Does not modify source files.
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';

const ROOT = path.resolve(process.cwd(), 'uploads', 'private');

type FileSummary = {
  rel: string;
  sizeKb: number;
  sheets: Array<{ name: string; rows: number; cols: number; headers: string[] }>;
};

async function walk(dir: string, acc: string[] = []): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, acc);
    else if (/\.(xlsx|xls|csv)$/i.test(e.name)) acc.push(p);
  }
  return acc;
}

function headerRow(sheet: ExcelJS.Worksheet, maxCol = 40): string[] {
  const row = sheet.getRow(1);
  const out: string[] = [];
  for (let c = 1; c <= Math.min(maxCol, sheet.columnCount || maxCol); c++) {
    const cell = row.getCell(c);
    const v = cell.text?.trim() ?? '';
    if (v || out.length) out.push(v);
  }
  while (out.length && !out[out.length - 1]) out.pop();
  return out;
}

async function summarizeXlsx(file: string): Promise<FileSummary['sheets']> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const sheets: FileSummary['sheets'] = [];
  for (const ws of wb.worksheets) {
    sheets.push({
      name: ws.name,
      rows: ws.rowCount,
      cols: ws.columnCount,
      headers: headerRow(ws),
    });
  }
  return sheets;
}

async function summarizeXls(file: string): Promise<FileSummary['sheets']> {
  const wb = XLSX.readFile(file, { bookSheets: true, sheetRows: 5 });
  return wb.SheetNames.map((name) => {
    const sheet = wb.Sheets[name]!;
    const ref = sheet['!ref'];
    const rows = ref ? XLSX.utils.decode_range(ref).e.r + 1 : 0;
    const cols = ref ? XLSX.utils.decode_range(ref).e.c + 1 : 0;
    const matrix = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, defval: '' }) as string[][];
    const headers = (matrix[0] ?? []).map((h) => String(h ?? '').trim()).filter((h, i, a) => h || i < (a.length - 1));
    return { name, rows, cols, headers: headers.filter(Boolean).length ? headers : (matrix[0] ?? []).map(String) };
  });
}

async function main() {
  const files = await walk(ROOT);
  const byName = new Map<string, FileSummary>();

  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const base = path.basename(file);
    const st = await stat(file);
    let sheets: FileSummary['sheets'] = [];
    try {
      if (/\.csv$/i.test(file)) {
        sheets = [{ name: '(csv)', rows: 0, cols: 0, headers: ['(see first line in file)'] }];
      } else if (/\.xlsx$/i.test(file)) {
        sheets = await summarizeXlsx(file);
      } else {
        sheets = await summarizeXls(file);
      }
    } catch (err) {
      sheets = [{ name: '(error)', rows: 0, cols: 0, headers: [String(err)] }];
    }

    const existing = byName.get(base);
    if (!existing || existing.sizeKb < Math.round(st.size / 1024)) {
      byName.set(base, { rel, sizeKb: Math.round(st.size / 1024), sheets });
    }
  }

  const named = [...byName.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const businessLike = named.filter(([n]) =>
    /depot|production|stock|sales|mtd|unit|brand|syndicate|department|cb|comp/i.test(n),
  );

  console.log(JSON.stringify({ totalFiles: files.length, uniqueBasenames: named.length, businessLike, all: named }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});