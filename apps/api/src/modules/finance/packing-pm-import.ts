import ExcelJS from 'exceljs';
import type { ParsedMaterialLine, ParsedMaterialsWorkbook } from './materials-stock-import.js';

function cellText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'object' && v !== null && 'result' in v) return String((v as { result: unknown }).result ?? '').trim();
  if (typeof v === 'object' && v !== null && 'text' in v) return String((v as { text: unknown }).text ?? '').trim();
  return String(v).trim();
}

function cellNum(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const t = String(v).replace(/,/g, '').trim();
  if (!t || t === '-' || t.startsWith('=')) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function parseSizeMl(text: string): number | null {
  const m = text.match(/(\d{2,4})\s*ml\b/i);
  return m ? Number(m[1]) : null;
}

function inferCategory(material: string): string | null {
  const u = material.toUpperCase();
  if (u.includes('BOTTEL') || u.includes('BOTTLE')) return 'bottles';
  if (u.includes('CAP')) return 'caps';
  if (u.includes('LABEL')) return 'labels';
  if (u.includes('CC BOX') || u.includes('CC BOXES')) return 'cc_box';
  if (u.includes('CARTON') || u.includes('MONO')) return 'mono_cartoon';
  if (u.includes('EAL')) return 'eals';
  return 'other';
}

export type PackingPmLine = ParsedMaterialLine & {
  soa_cont_qty: number | null;
  previous_wastage_pct: number | null;
  cases_qty: number | null;
  material_code: string | null;
  category_code: string | null;
};

export type ParsedPackingPm = ParsedMaterialsWorkbook & {
  sheet_name: string;
  period_month: string | null;
  lines: PackingPmLine[];
};

function getRowNums(row: ExcelJS.Row, maxCol: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let c = 1; c <= maxCol; c++) {
    const cell = row.getCell(c);
    const v = cell.value;
    const n = cellNum(v);
    if (n != null) {
      out[c - 1] = n;
      continue;
    }
    const t = cellText(v);
    out[c - 1] = cellNum(t);
  }
  return out;
}

function getRowTexts(row: ExcelJS.Row, maxCol: number): string[] {
  const out: string[] = [];
  for (let c = 1; c <= maxCol; c++) {
    out.push(cellText(row.getCell(c).value));
  }
  return out;
}

/** Parse the PM sheet from DEC-P-26 / novm-p-26 workbooks. */
export async function parsePackingPmWorkbook(buffer: Buffer): Promise<ParsedPackingPm> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const sheet = wb.getWorksheet('PM') ?? wb.worksheets.find((s) => /^pm$/i.test(s.name));
  if (!sheet) {
    throw new Error('Could not find a "PM" worksheet in this file.');
  }

  let statement_label: string | null = null;
  let period_month: string | null = null;
  const titleRow = sheet.getRow(1);
  const titleText = getRowTexts(titleRow, 20).join(' ');
  if (/packing material statement/i.test(titleText)) {
    statement_label = titleText.replace(/\s+/g, ' ').trim();
    const mon = titleText.match(/\(\s*([A-Z]{3})-(\d{2})\s*\)/i);
    if (mon) period_month = `${mon[1]}-${mon[2]}`.toUpperCase();
  }

  const lines: PackingPmLine[] = [];
  let currentBrand: string | null = null;
  let currentSize: number | null = null;
  let rowOrd = 0;

  const maxRow = Math.min(sheet.rowCount, 45);
  const maxCol = 16;

  for (let r = 4; r <= maxRow; r++) {
    const row = sheet.getRow(r);
    const texts = getRowTexts(row, maxCol);
    const nums = getRowNums(row, maxCol);

    const colA = texts[0]?.trim() ?? '';
    const colB = texts[1]?.trim() ?? '';
    const material = texts[3]?.trim() ?? '';

    if (/^s\.?\s*no/i.test(colA) || /^dec-|^nov-|upto pro|grand|total dec/i.test(colA + material)) continue;

    if (/^(AHW|GHB)$/i.test(colA)) {
      currentBrand = colA.toUpperCase();
    }
    const sizeFromB = parseSizeMl(colB);
    if (sizeFromB != null) currentSize = sizeFromB;

    if (!material || material.startsWith('=')) continue;
    if (/^(BRAND|FLAVOUR|CARAMEL|GUM|EXCISE|HEALS|F\.G|E\.D)/i.test(material)) continue;

    const opening = nums[5];
    const soa = nums[6];
    const receipts = nums[7];
    const total = nums[8];
    const utilized = nums[9];
    const wastage = nums[10];
    const wastagePct = nums[11];
    const transfer = nums[13];
    const closing = nums[14];
    const cases = nums[15];
    const production = nums[2];
    const prevPct = nums[4];

    const hasNumbers =
      opening != null ||
      receipts != null ||
      total != null ||
      utilized != null ||
      closing != null ||
      production != null;

    if (!hasNumbers && material.length < 4) continue;

    rowOrd += 1;
    const category_code = inferCategory(material);

    lines.push({
      material_name: material,
      material_code: null,
      uom: 'Nos',
      bottle_size_ml: currentSize,
      brand: currentBrand,
      opening_stock: opening,
      soa_cont_qty: soa,
      received_qty: receipts,
      total_qty: total,
      production_qty: production,
      consumed_qty: utilized,
      wastage_qty: wastage,
      wastage_pct: wastagePct,
      previous_wastage_pct: prevPct,
      transfer_qty: transfer,
      closing_stock: closing,
      cases_qty: cases,
      rate: null,
      basic_amount: null,
      gst_amount: null,
      freight_amount: null,
      total_amount: null,
      category_code,
    });
  }

  if (!lines.length) {
    throw new Error('No packing material rows found on the PM sheet.');
  }

  return {
    statement_label,
    brand_section: 'Packing Material Statement',
    sheet_name: sheet.name,
    period_month,
    lines,
  };
}

export function packingPmToMaterialLines(parsed: ParsedPackingPm): ParsedMaterialsWorkbook & { lines: PackingPmLine[] } {
  return parsed;
}