import ExcelJS from 'exceljs';

export type ContiField =
  | 'opening_balance'
  | 'receipts'
  | 'production_cases'
  | 'consumption'
  | 'wastage'
  | 'wastage_pct'
  | 'other_unit'
  | 'total_utilized'
  | 'closing_balance'
  | 'stock_in_cases';

export type ParsedProductionLine = {
  sheetName: string;
  reportingYear: number;
  reportingMonth: number;
  brandName: string;
  excelRowNumber: number;
  opening_balance: number | null;
  production_qty: number | null;
  despatch_qty: number | null;
  closing_balance: number | null;
  excel_formulas: Record<string, string>;
  validation_issues: string[];
};

export type ParsedContiLine = {
  sheetName: string;
  reportingYear: number;
  reportingMonth: number;
  brandName: string;
  itemName: string;
  rowOrd: number;
  opening_balance: number | null;
  receipts: number | null;
  production_cases: number | null;
  consumption: number | null;
  wastage: number | null;
  wastage_pct: number | null;
  other_unit: number | null;
  total_utilized: number | null;
  closing_balance: number | null;
  stock_in_cases: number | null;
  remarks: string | null;
  excelRowNumber: number;
  excel_formulas: Partial<Record<ContiField, string>>;
  value_sources: Partial<Record<ContiField, 'excel' | 'missing_formula' | 'empty'>>;
  validation_issues: string[];
};

export type ParsedContiSheet = {
  sheetName: string;
  reportingYear: number | null;
  reportingMonth: number | null;
  isEmpty: boolean;
  skippedReason?: string;
  headerRowIndex: number | null;
  lines: ParsedContiLine[];
  productionLines: ParsedProductionLine[];
};

export type ContiWorkbookPreview = {
  fileName: string;
  worksheetCount: number;
  sheets: ParsedContiSheet[];
  validSheets: ParsedContiSheet[];
  emptySheets: string[];
  totalBrands: number;
  totalItems: number;
  totalRecords: number;
  duplicateKeys: string[];
  formulaAttentionCount: number;
  totalProductionRecords: number;
};

const MONTH_LOOKUP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const HEADER_ALIASES: Record<ContiField, string[]> = {
  opening_balance: ['opening balance', 'opening stock', 'ob'],
  receipts: ['receipts', 'receipt', 'received'],
  production_cases: ['production in casses', 'production in cases', 'production cases', 'production'],
  consumption: ['consumption', 'consumed'],
  wastage: ['wastage', 'waste'],
  wastage_pct: ['wastage %', 'wastage percent', 'wastage%'],
  other_unit: ['other unit', 'other units', 'other'],
  total_utilized: ['total utilized', 'total util', 'utilized'],
  closing_balance: ['phy.closing balance', "closing balance in no's", 'closing balance', 'closing stock', 'cb'],
  stock_in_cases: ['stock in casses', 'stock in cases'],
};

function normHeader(text: string) {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function cellString(value: ExcelJS.CellValue | null | undefined): string {
  if (value == null) return '';
  if (typeof value === 'object' && 'text' in value && value.text) return String(value.text).trim();
  if (typeof value === 'object' && 'richText' in value && Array.isArray(value.richText)) {
    return value.richText.map((p) => p.text).join('').trim();
  }
  return String(value).trim();
}

function parseNumber(raw: string): number | null {
  const text = raw.replace(/,/g, '').trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

export function parsePeriodFromReportTitle(text: string, defaultYear = 2026): { year: number; month: number } | null {
  const raw = text.replace(/\s+/g, ' ');
  const dated = raw.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);
  if (dated) {
    let year = Number(dated[3]);
    if (year < 100) year += 2000;
    const month = Number(dated[2]);
    if (month >= 1 && month <= 12) return { year, month };
  }
  const named = raw.match(
    /(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[\s'-]*(\d{4}|\d{2})/i,
  );
  if (named) {
    const month = MONTH_LOOKUP[named[1]!.toLowerCase().slice(0, 3)] ?? MONTH_LOOKUP[named[1]!.toLowerCase()];
    if (month) {
      let year = Number(named[2]);
      if (year < 100) year += 2000;
      return { year, month };
    }
  }
  return parseSheetPeriod(raw, defaultYear);
}

export function parseSheetPeriod(sheetName: string, defaultYear = 2026): { year: number; month: number } | null {
  const name = sheetName.trim();
  if (/^sheet\s*1$/i.test(name)) return null;

  const quoted = name.match(/^([A-Za-z]+)[''`]?\s*(\d{2}|\d{4})$/);
  if (quoted) {
    const month = MONTH_LOOKUP[quoted[1]!.toLowerCase()];
    if (!month) return null;
    let year = Number(quoted[2]);
    if (year < 100) year += 2000;
    return { year, month };
  }

  const monthOnly = MONTH_LOOKUP[name.toLowerCase()];
  if (monthOnly) return { year: defaultYear, month: monthOnly };

  return null;
}

function detectHeaderRow(sheet: ExcelJS.Worksheet): { rowIndex: number; colMap: Map<ContiField, number> } | null {
  for (let r = 1; r <= Math.min(25, sheet.rowCount); r += 1) {
    const row = sheet.getRow(r);
    const texts: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      texts[col] = normHeader(cellString(cell.value));
    });
    const hasBrand = texts.some((t) => t === 'brand name' || t === 'brand');
    const hasItem = texts.some((t) => t === 'item name' || t === 'material' || t === 'item');
    if (!hasBrand || !hasItem) continue;

    const colMap = new Map<ContiField, number>();
    for (let c = 1; c < texts.length; c += 1) {
      const h = texts[c];
      if (!h) continue;
      for (const [field, aliases] of Object.entries(HEADER_ALIASES) as [ContiField, string[]][]) {
        if (aliases.some((a) => h === a || h.includes(a))) {
          if (!colMap.has(field)) colMap.set(field, c);
        }
      }
    }
    if (colMap.size >= 4) return { rowIndex: r, colMap };
  }
  return null;
}

function readNumericCell(
  cell: ExcelJS.Cell,
  _field: ContiField,
): { value: number | null; formula?: string; source: 'excel' | 'missing_formula' | 'empty' } {
  const formula = cell.formula ? String(cell.formula) : undefined;
  if (formula) {
    const result = cell.result;
    if (result == null || result === '') {
      return { value: null, formula, source: 'missing_formula' };
    }
    if (typeof result === 'number') return { value: result, formula, source: 'excel' };
    const parsed = parseNumber(String(result));
    if (parsed == null) return { value: null, formula, source: 'missing_formula' };
    return { value: parsed, formula, source: 'excel' };
  }
  const raw = cellString(cell.value);
  if (!raw) return { value: null, source: 'empty' };
  const parsed = parseNumber(raw);
  if (parsed == null && !/^-?\d/.test(raw)) {
    return { value: null, source: 'empty' };
  }
  return { value: parsed, source: 'excel' };
}

function readReportTitle(ws: ExcelJS.Worksheet): string {
  for (let r = 1; r <= 5; r += 1) {
    const row = ws.getRow(r);
    for (let c = 1; c <= 6; c += 1) {
      const t = cellString(row.getCell(c).value);
      if (t.length > 40 && /report|material|consumption|amber spirits/i.test(t)) return t;
    }
  }
  return cellString(ws.getRow(2).getCell(2).value);
}

function isProductionSectionTitle(row: ExcelJS.Row): boolean {
  for (let c = 1; c <= 5; c += 1) {
    const t = cellString(row.getCell(c).value).toLowerCase();
    if (t.includes('production and despatch') || t.includes('production and dispatch')) return true;
  }
  return false;
}

function parseProductionBlock(
  ws: ExcelJS.Worksheet,
  startRow: number,
  sheetName: string,
  period: { year: number; month: number },
): ParsedProductionLine[] {
  let headerRow = -1;
  for (let r = startRow; r <= Math.min(startRow + 5, ws.rowCount); r += 1) {
    const texts: string[] = [];
    ws.getRow(r).eachCell({ includeEmpty: true }, (cell, col) => {
      texts[col] = normHeader(cellString(cell.value));
    });
    if (texts.some((t) => t === 'brand name') && texts.some((t) => t.includes('despatch') || t.includes('dispatch'))) {
      headerRow = r;
      break;
    }
  }
  if (headerRow < 0) return [];

  const header = ws.getRow(headerRow);
  const cols: Record<string, number> = {};
  header.eachCell({ includeEmpty: true }, (cell, col) => {
    const h = normHeader(cellString(cell.value));
    if (h === 'brand name' || h === 'brand') cols.brand = col;
    if (h === 'opening balance' || h === 'opening') cols.opening = col;
    if (h === 'production') cols.production = col;
    if (h.includes('despatch') || h.includes('dispatch')) cols.despatch = col;
    if (h.includes('closing')) cols.closing = col;
  });

  const out: ParsedProductionLine[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const brand = cols.brand ? cellString(row.getCell(cols.brand).value) : '';
    if (!brand) continue;
    if (normHeader(brand) === 'brand name') continue;

    const read = (key: string) => {
      const ci = cols[key];
      if (!ci) return { v: null as number | null, f: undefined as string | undefined };
      const cell = row.getCell(ci);
      const { value, formula } = readNumericCell(cell, 'opening_balance');
      return { v: value, f: formula };
    };
    const opening = read('opening');
    const production = read('production');
    const despatch = read('despatch');
    const closing = read('closing');
  const formulas: Record<string, string> = {};
    if (opening.f) formulas.opening_balance = opening.f;
    if (production.f) formulas.production_qty = production.f;
    if (despatch.f) formulas.despatch_qty = despatch.f;
    if (closing.f) formulas.closing_balance = closing.f;

    out.push({
      sheetName,
      reportingYear: period.year,
      reportingMonth: period.month,
      brandName: brand,
      excelRowNumber: r,
      opening_balance: opening.v,
      production_qty: production.v,
      despatch_qty: despatch.v,
      closing_balance: closing.v,
      excel_formulas: formulas,
      validation_issues: [],
    });
    if (out.length > 500) break;
  }
  return out;
}

function sheetHasData(sheet: ExcelJS.Worksheet): boolean {
  let count = 0;
  sheet.eachRow({ includeEmpty: false }, () => {
    count += 1;
  });
  return count > 3;
}

export async function parseContiWorkbook(
  buffer: Buffer | ArrayBuffer | Uint8Array,
  fileName: string,
  defaultYear = 2026,
): Promise<ContiWorkbookPreview> {
  const wb = new ExcelJS.Workbook();
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  await wb.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);

  const sheets: ParsedContiSheet[] = [];
  const emptySheets: string[] = [];

  for (const ws of wb.worksheets) {
    const sheetName = ws.name;
    if (!sheetHasData(ws)) {
      emptySheets.push(sheetName);
      sheets.push({
        sheetName,
        reportingYear: null,
        reportingMonth: null,
        isEmpty: true,
        skippedReason: 'Worksheet is empty',
        headerRowIndex: null,
        lines: [],
        productionLines: [],
      });
      continue;
    }

    const titlePeriod = parsePeriodFromReportTitle(readReportTitle(ws), defaultYear);
    const period = titlePeriod ?? parseSheetPeriod(sheetName, defaultYear);
    if (/^sheet\s*1$/i.test(sheetName) && titlePeriod) {
      /* October (etc.) from report heading */
    }
    const header = detectHeaderRow(ws);
    if (!header) {
      sheets.push({
        sheetName,
        reportingYear: period?.year ?? null,
        reportingMonth: period?.month ?? null,
        isEmpty: true,
        skippedReason: 'Could not find a report header row (Brand Name / Item Name)',
        headerRowIndex: null,
        lines: [],
        productionLines: [],
      });
      continue;
    }

    const resolvedPeriod = period ?? (titlePeriod ? titlePeriod : null);
    const brandCol = ws.getRow(header.rowIndex).values as ExcelJS.CellValue[];
    let brandColumn = 2;
    for (let c = 1; c < brandCol.length; c += 1) {
      if (normHeader(cellString(brandCol[c])) === 'brand name' || normHeader(cellString(brandCol[c])) === 'brand') {
        brandColumn = c;
        break;
      }
    }
    let itemColumn = brandColumn + 1;
    for (let c = 1; c < brandCol.length; c += 1) {
      const h = normHeader(cellString(brandCol[c]));
      if (h === 'item name' || h === 'material') itemColumn = c;
    }

    const remarksCol = header.colMap.get('closing_balance')
      ? header.colMap.get('closing_balance')! + 1
      : 16;
    const lines: ParsedContiLine[] = [];
    let currentBrand = '';
    let rowOrd = 0;
    let productionStartRow: number | null = null;

    for (let r = header.rowIndex + 1; r <= ws.rowCount; r += 1) {
      const row = ws.getRow(r);
      if (isProductionSectionTitle(row)) {
        productionStartRow = r;
        break;
      }
      const brandCell = cellString(row.getCell(brandColumn).value);
      const itemCell = cellString(row.getCell(itemColumn).value);
      if (brandCell) currentBrand = brandCell;
      if (!itemCell && !brandCell) continue;
      if (!itemCell) continue;
      if (normHeader(itemCell) === 'item name' || normHeader(itemCell) === 'brand name') continue;

      const line: ParsedContiLine = {
        sheetName,
        reportingYear: resolvedPeriod?.year ?? defaultYear,
        reportingMonth: resolvedPeriod?.month ?? 0,
        brandName: currentBrand || brandCell || '',
        itemName: itemCell,
        rowOrd: rowOrd++,
        excelRowNumber: r,
        opening_balance: null,
        receipts: null,
        production_cases: null,
        consumption: null,
        wastage: null,
        wastage_pct: null,
        other_unit: null,
        total_utilized: null,
        closing_balance: null,
        stock_in_cases: null,
        remarks: null,
        excel_formulas: {},
        value_sources: {},
        validation_issues: [],
      };

      if (!resolvedPeriod?.month) {
        line.validation_issues.push('Reporting month could not be detected from the sheet name; confirm before import.');
      }

      const remarkText = cellString(row.getCell(remarksCol).value);
      if (remarkText && !/^-?\d+(\.\d+)?$/.test(remarkText.replace(/,/g, ''))) {
        line.remarks = remarkText;
      }

      for (const [field, colIndex] of header.colMap.entries()) {
        const cell = row.getCell(colIndex);
        const { value, formula, source } = readNumericCell(cell, field);
        (line as Record<string, unknown>)[field] = value;
        if (formula) line.excel_formulas[field] = formula;
        if (source) line.value_sources[field] = source;
        if (source === 'missing_formula') {
          line.validation_issues.push(`${field}: formula present but calculated value is missing`);
        }
      }

      const hasAnyValue = Object.keys(HEADER_ALIASES).some((f) => (line as Record<string, unknown>)[f] != null);
      if (hasAnyValue || line.brandName) lines.push(line);
    }

    const productionLines =
      productionStartRow && resolvedPeriod?.month
        ? parseProductionBlock(ws, productionStartRow, sheetName, {
            year: resolvedPeriod.year,
            month: resolvedPeriod.month,
          })
        : [];

    const monthMissing = !resolvedPeriod?.month;
    const isEmpty = lines.length === 0 || monthMissing;
    if (isEmpty) emptySheets.push(sheetName);

    sheets.push({
      sheetName,
      reportingYear: resolvedPeriod?.year ?? defaultYear,
      reportingMonth: resolvedPeriod?.month ?? null,
      isEmpty,
      skippedReason: isEmpty
        ? monthMissing
          ? 'Could not detect reporting month from sheet name or title'
          : 'No material rows found below the header'
        : undefined,
      headerRowIndex: header.rowIndex,
      lines,
      productionLines,
    });
  }

  const validSheets = sheets.filter((s) => !s.isEmpty && s.lines.length > 0);
  const brands = new Set<string>();
  const items = new Set<string>();
  let formulaAttentionCount = 0;
  for (const sheet of validSheets) {
    for (const line of sheet.lines) {
      if (line.brandName) brands.add(line.brandName.toLowerCase());
      items.add(line.itemName.toLowerCase());
      formulaAttentionCount += line.validation_issues.length;
    }
  }

  const keyCounts = new Map<string, number>();
  for (const sheet of validSheets) {
    for (const line of sheet.lines) {
      if (!line.reportingMonth) continue;
      const key = `${line.reportingYear}-${line.reportingMonth}|${line.brandName.toLowerCase()}|${line.itemName.toLowerCase()}`;
      keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
    }
  }
  const duplicateKeys = [...keyCounts.entries()].filter(([, n]) => n > 1).map(([k]) => k);

  return {
    fileName,
    worksheetCount: wb.worksheets.length,
    sheets,
    validSheets,
    emptySheets,
    totalBrands: brands.size,
    totalItems: items.size,
    totalRecords: validSheets.reduce((n, s) => n + s.lines.length, 0),
    duplicateKeys,
    formulaAttentionCount,
    totalProductionRecords: validSheets.reduce((n, s) => n + s.productionLines.length, 0),
  };
}

export function lineDuplicateKey(line: Pick<ParsedContiLine, 'reportingYear' | 'reportingMonth' | 'brandName' | 'itemName'>) {
  return `${line.reportingYear}|${line.reportingMonth}|${line.brandName.trim().toLowerCase()}|${line.itemName.trim().toLowerCase()}`;
}