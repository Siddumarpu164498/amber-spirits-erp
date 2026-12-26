import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import { badRequest } from '../../../lib/errors.js';
import type { ReportDefinition, ReportField } from './stock-working.reports.js';

export type Cell = string | number | boolean | Date | null;
export type FieldValue = string | number | null;
export type Mapping = Record<string, number | null>;
export type MatchKind = 'exact' | 'similar';

export const MAX_IMPORT_ROWS = 100_000;
const HEADER_SCAN_ROWS = 40;
const SAMPLE_ROWS = 5;

export interface WorkbookSheet {
  index: number;
  name: string;
  /** Cell matrix; rows[i] is Excel row `firstRow + i`, rows[i][j] is Excel column `firstCol + j`. */
  rows: Cell[][];
  firstRow: number;
  firstCol: number;
  width: number;
}

export interface ParsedWorkbook {
  sheets: WorkbookSheet[];
}

export interface SheetHeader {
  index: number;
  letter: string;
  label: string;
}

export interface SheetPreview {
  index: number;
  name: string;
  empty: boolean;
  /** Excel row number (1-based) of the detected header row. */
  headerRow: number | null;
  headers: SheetHeader[];
  mapping: Mapping;
  matchKind: Record<string, MatchKind | null>;
  /** At least two report columns were recognised, so the sheet is selected by default. */
  recognised: boolean;
  dataRowCount: number;
  sampleRows: (string | number | null)[][];
  sheetDate: string | null;
}

// ---------------------------------------------------------------------------
// Workbook reading
// ---------------------------------------------------------------------------

const isBlank = (cell: Cell | undefined) => cell === null || cell === undefined || (typeof cell === 'string' && cell.trim() === '');

export function readWorkbook(buffer: Buffer): ParsedWorkbook {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, dense: true });
  } catch {
    throw badRequest('The file could not be read. Make sure it is a valid .xlsx or .xls workbook.');
  }
  if (workbook.SheetNames.length === 0) throw badRequest('The workbook has no sheets');

  const sheets = workbook.SheetNames.map((name, index): WorkbookSheet => {
    const sheet = workbook.Sheets[name]!;
    const ref = sheet['!ref'];
    if (!ref) return { index, name, rows: [], firstRow: 1, firstCol: 0, width: 0 };
    const range = XLSX.utils.decode_range(ref);
    const rows = XLSX.utils.sheet_to_json<Cell[]>(sheet, { header: 1, raw: true, defval: null, blankrows: true });
    const width = range.e.c - range.s.c + 1;
    fillVerticalMerges(rows, sheet['!merges'] ?? [], range.s.r, range.s.c);
    let last = rows.length - 1;
    while (last >= 0 && rows[last]!.every(isBlank)) last -= 1;
    return { index, name, rows: rows.slice(0, last + 1), firstRow: range.s.r + 1, firstCol: range.s.c, width };
  });
  return { sheets };
}

/**
 * A vertically merged text/date cell (brand, party, invoice date…) shows its value on every row it spans,
 * so each row gets the value. Numbers are left alone: a merged quantity must not be counted once per row.
 */
function fillVerticalMerges(rows: Cell[][], merges: XLSX.Range[], rowOffset: number, colOffset: number) {
  for (const merge of merges) {
    if (merge.e.r <= merge.s.r) continue;
    const top = merge.s.r - rowOffset;
    const col = merge.s.c - colOffset;
    const value = rows[top]?.[col];
    if (isBlank(value) || typeof value === 'number' || typeof value === 'boolean') continue;
    for (let r = top + 1; r <= merge.e.r - rowOffset && r < rows.length; r += 1) {
      const row = rows[r]!;
      if (isBlank(row[col])) row[col] = value!;
    }
  }
}

// ---------------------------------------------------------------------------
// Header detection & column mapping
// ---------------------------------------------------------------------------

const DATE_IN_TEXT = /\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{2,4}/g;

/** "INV. NO", "Inv_No", " inv no " → "invno"; "Wastage %" → "wastagepct"; dates inside headers are dropped. */
export function normaliseHeader(text: string) {
  return text.toLowerCase().replace(/%/g, ' pct ').replace(DATE_IN_TEXT, ' ').replace(/[^a-z0-9]/g, '');
}

const columnLetter = (index: number) => XLSX.utils.encode_col(index);

function cellText(cell: Cell | undefined): string {
  if (isBlank(cell)) return '';
  if (cell instanceof Date) return formatDisplayDate(cell);
  return String(cell).replace(/\s+/g, ' ').trim();
}

function headersAt(sheet: WorkbookSheet, rowIndex: number): SheetHeader[] {
  const row = sheet.rows[rowIndex] ?? [];
  const above = rowIndex > 0 ? sheet.rows[rowIndex - 1] ?? [] : [];
  const width = Math.max(sheet.width, row.length);
  const headers: SheetHeader[] = [];
  for (let c = 0; c < width; c += 1) {
    let label = cellText(row[c]);
    // Two-row headers: "Basic / GST / Freight" often sit one row above the main header line.
    if (!label && typeof above[c] === 'string') label = cellText(above[c]);
    const letter = columnLetter(sheet.firstCol + c);
    headers.push({ index: c, letter, label: label || `Column ${letter}` });
  }
  return headers;
}

/** Matches report fields to sheet columns: exact alias matches first, then close spellings. */
export function suggestMapping(report: ReportDefinition, headers: SheetHeader[]) {
  const mapping: Mapping = {};
  const matchKind: Record<string, MatchKind | null> = {};
  for (const field of report.fields) {
    mapping[field.key] = null;
    matchKind[field.key] = null;
  }
  const used = new Set<number>();
  const normalised = headers.map((header) => (header.label.startsWith('Column ') ? '' : normaliseHeader(header.label)));

  for (const field of report.fields) {
    const candidates = new Set([normaliseHeader(field.label), ...field.aliases]);
    const column = normalised.findIndex((name, index) => name !== '' && !used.has(index) && candidates.has(name));
    if (column >= 0) {
      mapping[field.key] = column;
      matchKind[field.key] = 'exact';
      used.add(column);
    }
  }

  for (const field of report.fields) {
    if (mapping[field.key] !== null) continue;
    const aliases = [normaliseHeader(field.label), ...field.aliases].filter((alias) => alias.length >= 6);
    let best: { column: number; length: number } | null = null;
    normalised.forEach((name, index) => {
      if (!name || used.has(index)) return;
      for (const alias of aliases) {
        if (name.includes(alias) && (!best || alias.length > best.length)) best = { column: index, length: alias.length };
      }
    });
    if (best) {
      const { column } = best;
      mapping[field.key] = column;
      matchKind[field.key] = 'similar';
      used.add(column);
    }
  }
  return { mapping, matchKind };
}

const aliasCache = new Map<string, Set<string>>();
function aliasLookup(report: ReportDefinition) {
  let set = aliasCache.get(report.key);
  if (!set) {
    set = new Set(report.fields.flatMap((field) => [normaliseHeader(field.label), ...field.aliases]));
    for (const extra of ['opbal', 'wast', 'wastpct', 'uom', 'value']) set.add(extra);
    aliasCache.set(report.key, set);
  }
  return set;
}

const matchedCount = (mapping: Mapping) => Object.values(mapping).filter((value) => value !== null).length;

function detectHeaderRow(report: ReportDefinition, sheet: WorkbookSheet) {
  let best: { rowIndex: number; score: number } | null = null;
  const limit = Math.min(sheet.rows.length, HEADER_SCAN_ROWS);
  for (let r = 0; r < limit; r += 1) {
    const textCells = (sheet.rows[r] ?? []).filter((cell) => typeof cell === 'string' && cell.trim() !== '').length;
    if (textCells < 2) continue;
    const { mapping, matchKind } = suggestMapping(report, headersAt(sheet, r));
    const score = Object.values(matchKind).reduce((sum, kind) => sum + (kind === 'exact' ? 2 : kind === 'similar' ? 1 : 0), 0);
    if (matchedCount(mapping) >= 2 && (!best || score > best.score)) best = { rowIndex: r, score };
  }
  if (best) return { rowIndex: best.rowIndex, recognised: true };
  // Nothing recognisable: fall back to the first row with several text cells so the user can map by hand.
  const fallback = sheet.rows.slice(0, limit).findIndex((row) => row.filter((cell) => typeof cell === 'string' && cell.trim() !== '').length >= 2);
  return { rowIndex: fallback >= 0 ? fallback : sheet.rows.findIndex((row) => !row.every(isBlank)), recognised: false };
}

export function previewSheet(report: ReportDefinition, sheet: WorkbookSheet, headerRowOverride?: number | null): SheetPreview {
  const empty = sheet.rows.every((row) => row.every(isBlank));
  if (empty) {
    return {
      index: sheet.index, name: sheet.name, empty: true, headerRow: null, headers: [], mapping: {}, matchKind: {},
      recognised: false, dataRowCount: 0, sampleRows: [], sheetDate: null,
    };
  }
  let rowIndex: number;
  let recognised: boolean;
  if (headerRowOverride) {
    rowIndex = Math.min(Math.max(headerRowOverride - sheet.firstRow, 0), sheet.rows.length - 1);
    recognised = true;
  } else {
    ({ rowIndex, recognised } = detectHeaderRow(report, sheet));
  }
  const headers = headersAt(sheet, rowIndex);
  const { mapping, matchKind } = suggestMapping(report, headers);
  const dataRows = sheet.rows.slice(rowIndex + 1).filter((row) => !row.every(isBlank));
  return {
    index: sheet.index,
    name: sheet.name,
    empty: false,
    headerRow: sheet.firstRow + rowIndex,
    headers,
    mapping,
    matchKind,
    recognised: recognised && matchedCount(mapping) >= 2
      && report.fields.every((field) => !field.required || field.sheetDefault || mapping[field.key] !== null),
    dataRowCount: dataRows.length,
    sampleRows: dataRows.slice(0, SAMPLE_ROWS).map((row) => headers.map((header) => displayCell(row[header.index]))),
    sheetDate: report.sheetDateFromTitle ? detectSheetDate(sheet, rowIndex) : null,
  };
}

function displayCell(cell: Cell | undefined): string | number | null {
  if (isBlank(cell)) return null;
  if (cell instanceof Date) return formatDisplayDate(cell);
  if (typeof cell === 'boolean') return cell ? 'TRUE' : 'FALSE';
  return typeof cell === 'string' ? cell.trim() : cell!;
}

// ---------------------------------------------------------------------------
// Value parsing
// ---------------------------------------------------------------------------

const pad = (value: number) => String(value).padStart(2, '0');
const isoDate = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const formatDisplayDate = (date: Date) => `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;

function validDate(y: number, m: number, d: number) {
  if (y < 1990 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? isoDate(y, m, d) : null;
}

const fullYear = (y: number) => (y < 100 ? 2000 + y : y);

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

/** Excel dates, serial numbers and the usual Indian spellings (DD.MM.YYYY, DD/MM/YY, 12-Oct-2026, 2026-10-12). */
export function parseDateValue(cell: Cell | undefined): string | null {
  if (isBlank(cell)) return null;
  if (cell instanceof Date) {
    // SheetJS builds dates in the server's local timezone; read them back the same way.
    return Number.isNaN(cell.getTime()) ? null : validDate(cell.getFullYear(), cell.getMonth() + 1, cell.getDate());
  }
  if (typeof cell === 'number') {
    if (cell < 1 || cell > 2_958_465) return null;
    const parts = XLSX.SSF.parse_date_code(cell);
    return parts ? validDate(parts.y, parts.m, parts.d) : null;
  }
  const text = String(cell).trim().replace(/\s+/g, ' ');
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(text);
  if (match) return validDate(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{2}|\d{4})$/.exec(text);
  if (match) return validDate(fullYear(Number(match[3])), Number(match[2]), Number(match[1]));
  match = /^(\d{1,2})[\s-/.]*([a-z]{3,9})[\s-/.,']*(\d{2}|\d{4})$/i.exec(text);
  if (match) {
    const month = MONTHS[match[2]!.toLowerCase().slice(0, match[2]!.toLowerCase().startsWith('sept') ? 4 : 3)];
    if (month) return validDate(fullYear(Number(match[3])), month, Number(match[1]));
  }
  match = /^([a-z]{3,9})[\s-/.]*(\d{1,2}),?[\s-/.]*(\d{4})$/i.exec(text);
  if (match) {
    const month = MONTHS[match[1]!.toLowerCase().slice(0, 3)];
    if (month) return validDate(Number(match[3]), month, Number(match[2]));
  }
  return null;
}

/** "1,23,456.50", " 7,550 ", "(1,200)", "₹ 450", "3%" → numbers; "-" (Excel accounting zero) → 0. */
export function parseNumberValue(cell: Cell | undefined): number | null | 'invalid' {
  if (isBlank(cell)) return null;
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : 'invalid';
  if (typeof cell === 'boolean' || cell instanceof Date) return 'invalid';
  let text = String(cell).trim();
  if (/^[-–—]+$/.test(text)) return 0;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  text = text.replace(/^(rs\.?|inr|₹)/i, '').replace(/[,\s₹]/g, '').replace(/%$/, '').replace(/\/-$/, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text)) return 'invalid';
  const value = Number(text);
  if (!Number.isFinite(value)) return 'invalid';
  return negative ? -value : value;
}

const roundTo = (value: number, scale: number) => {
  const factor = 10 ** scale;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

export const MAX_TEXT_LENGTH = 500;
const NUMBER_LIMIT = 1e15;

/** Converts one raw cell (Excel or typed in the grid) into the stored value, or an error message. */
export function coerceField(field: ReportField, cell: Cell | undefined): { value: FieldValue; error?: string } {
  if (isBlank(cell)) return { value: null };
  const shown = cell instanceof Date ? formatDisplayDate(cell) : String(cell).trim();
  switch (field.type) {
    case 'text': {
      const text = cellText(cell);
      if (text.length > MAX_TEXT_LENGTH) return { value: null, error: `${field.label} is longer than ${MAX_TEXT_LENGTH} characters` };
      return { value: text };
    }
    case 'date': {
      const date = parseDateValue(cell);
      return date ? { value: date } : { value: null, error: `${field.label} "${shown}" is not a valid date (use DD.MM.YYYY)` };
    }
    case 'number':
    case 'integer': {
      const number = parseNumberValue(cell);
      if (number === 'invalid') return { value: null, error: `${field.label} "${shown}" is not a number` };
      if (number === null) return { value: null };
      if (Math.abs(number) >= NUMBER_LIMIT) return { value: null, error: `${field.label} is too large` };
      if (field.type === 'integer') {
        if (!Number.isInteger(number)) return { value: null, error: `${field.label} must be a whole number` };
        if (number < 0 || number > 2_147_483_647) return { value: null, error: `${field.label} is out of range` };
        return { value: number };
      }
      return { value: roundTo(number, field.scale ?? 2) };
    }
  }
}

// ---------------------------------------------------------------------------
// Statement date & section headings (AP STOCK WORKING)
// ---------------------------------------------------------------------------

function datesIn(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{2,4})/g)) {
    const y = fullYear(Number(match[3]));
    const m = Number(match[2]);
    let d = Number(match[1]);
    if (m < 1 || m > 12) continue;
    // Statements are often dated "31.04.2026" or "31.09.2026": treat them as the last day of that month.
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (d > lastDay && d <= 31) d = lastDay;
    const iso = validDate(y, m, d);
    if (iso) out.push(iso);
  }
  return out;
}

function monthInName(name: string): number | null {
  const match = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.exec(name);
  if (match) return MONTHS[match[1]!.toLowerCase()] ?? null;
  const numeric = /(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/.exec(name);
  return numeric ? Number(numeric[2]) : null;
}

/**
 * The closing date of a stock statement: "… To 31.10.2025" in the title or "Closing Stock as on 31.10.2025"
 * in the header. Titles are sometimes copied from the previous month, so the candidate whose month matches
 * the sheet name ("SSPL Oct'26") wins.
 */
function detectSheetDate(sheet: WorkbookSheet, headerIndex: number): string | null {
  const candidates: string[] = [];
  for (let r = 0; r < headerIndex; r += 1) {
    for (const cell of sheet.rows[r] ?? []) {
      if (typeof cell !== 'string') continue;
      const to = /\bto\b\s*(.+)$/i.exec(cell);
      const found = datesIn(to ? to[1]! : cell);
      if (found.length) candidates.push(found[found.length - 1]!);
    }
  }
  for (const cell of sheet.rows[headerIndex] ?? []) {
    if (typeof cell === 'string' && /as\s*on|closing/i.test(cell)) candidates.push(...datesIn(cell));
  }
  if (candidates.length === 0) return null;
  const month = monthInName(sheet.name);
  return candidates.find((date) => Number(date.slice(5, 7)) === month) ?? candidates[0]!;
}

/** "Hyd Blue Superior Whisky Stocks", "Amber Horse Wisky Stock 01.04.2026 To 30.04.2026" → brand names. */
export function cleanSectionHeading(text: string) {
  return text
    .replace(DATE_IN_TEXT, ' ')
    .replace(/\b(to|from)\b\s*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s*\b(to|from)\b\s*$/i, '')
    .replace(/\s*\bstocks?\b\s*$/i, '')
    .trim();
}

function sectionHeadingText(row: Cell[]): string | null {
  const filled = row.map((cell, index) => ({ cell, index })).filter(({ cell }) => !isBlank(cell));
  if (filled.length !== 1) return null;
  const { cell, index } = filled[0]!;
  if (typeof cell !== 'string' || index > 1) return null;
  const text = cell.trim();
  return /[a-z]{3}/i.test(text) && text.length >= 4 ? text : null;
}

// ---------------------------------------------------------------------------
// Row conversion
// ---------------------------------------------------------------------------

export interface SheetSelection {
  index: number;
  headerRow: number;
  mapping: Mapping;
  sheetDate?: string | null;
}

export interface ConvertedRecord {
  values: Record<string, FieldValue>;
  extra: Record<string, string | number>;
  sourceSheet: string;
  sourceRow: number;
}

export interface RowProblem {
  sheet: string;
  row: number;
  messages: string[];
}

export interface SheetConversion {
  index: number;
  name: string;
  records: ConvertedRecord[];
  invalid: RowProblem[];
  blankRows: number;
  summaryRows: number;
  headingRows: number;
}

export function convertSheet(report: ReportDefinition, sheet: WorkbookSheet, selection: SheetSelection): SheetConversion {
  const headerIndex = Math.min(Math.max(selection.headerRow - sheet.firstRow, 0), Math.max(sheet.rows.length - 1, 0));
  const headers = headersAt(sheet, headerIndex);
  const mappedColumns = new Set(Object.values(selection.mapping).filter((value): value is number => value !== null));
  // Two columns can share a heading ("Remarks" twice): later ones carry their letter so neither value is lost.
  const extraLabels = headers.map((header, i) =>
    headers.findIndex((other) => other.label === header.label) < i ? `${header.label} (${header.letter})` : header.label);
  const result: SheetConversion = {
    index: sheet.index, name: sheet.name, records: [], invalid: [], blankRows: 0, summaryRows: 0, headingRows: 0,
  };

  const carried: Record<string, FieldValue> = {};
  if (report.sectionHeadings && headerIndex > 0) {
    const above = sectionHeadingText([sheet.rows[headerIndex - 1]?.[0] ?? null]);
    if (above && !/statement|statemnt|report|m\/s/i.test(above)) carried.brand = cleanSectionHeading(above);
  }
  let previous: Record<string, FieldValue> | null = null;

  for (let r = headerIndex + 1; r < sheet.rows.length; r += 1) {
    const row = sheet.rows[r]!;
    const excelRow = sheet.firstRow + r;
    if (row.every(isBlank)) continue;

    const mappedCells = report.fields.map((field) => {
      const column = selection.mapping[field.key];
      return column === null || column === undefined ? null : row[column];
    });
    const mappedHasData = mappedCells.some((cell) => !isBlank(cell));

    if (report.sectionHeadings) {
      const heading = sectionHeadingText(row);
      if (heading && !report.summaryPattern.test(heading)) {
        carried.brand = cleanSectionHeading(heading);
        delete carried.size;
        result.headingRows += 1;
        continue;
      }
    }
    if (!mappedHasData) {
      result.blankRows += 1;
      continue;
    }
    // "Total Packaging Ltd" with its own invoice date is a party, not a totals line.
    const dateColumn = report.fields.findIndex((field) => field.key === report.dateField);
    const isDated = parseDateValue(mappedCells[dateColumn]) !== null;
    if (!isDated && report.fields.some((field, i) => field.type === 'text' && typeof mappedCells[i] === 'string' && report.summaryPattern.test(mappedCells[i] as string))) {
      result.summaryRows += 1;
      continue;
    }

    // A repeated header line or the heading of a second table: words where the numbers should be.
    let numbers = 0;
    let wordsInNumberColumns = 0;
    report.fields.forEach((field, i) => {
      if (field.type !== 'number' && field.type !== 'integer') return;
      const parsed = parseNumberValue(mappedCells[i]);
      if (parsed === 'invalid') wordsInNumberColumns += 1;
      else if (parsed !== null) numbers += 1;
    });
    if (numbers === 0 && wordsInNumberColumns >= 2) {
      const headerWords = mappedCells.filter((cell) => typeof cell === 'string' && aliasLookup(report).has(normaliseHeader(cell))).length;
      if (report.sectionHeadings && headerWords < 2) {
        const label = [row[0], row[1]].find((cell) => typeof cell === 'string' && cell.trim() !== '');
        if (typeof label === 'string') {
          carried.brand = cleanSectionHeading(label);
          delete carried.size;
        }
      }
      result.headingRows += 1;
      continue;
    }

    // Rows with no describing text at all are placeholders (all zero) or unlabelled subtotals.
    const describingText = report.fields.some((field, i) => {
      const describes = report.sectionHeadings ? field.type === 'text' && field.required : field.type === 'text' || field.type === 'date';
      return describes && !isBlank(mappedCells[i]);
    });
    if (!describingText) {
      const nonZero = report.fields.some((field, i) => {
        if (field.type !== 'number') return false;
        const parsed = parseNumberValue(mappedCells[i]);
        return typeof parsed === 'number' && parsed !== 0;
      });
      if (nonZero) result.summaryRows += 1;
      else result.blankRows += 1;
      continue;
    }

    const values: Record<string, FieldValue> = {};
    const notes: Record<string, string> = {};
    const errors: string[] = [];
    report.fields.forEach((field, i) => {
      const { value, error } = coerceField(field, mappedCells[i]);
      if (error && field.lenient) notes[field.label] = cellText(mappedCells[i]);
      else if (error) errors.push(error);
      values[field.key] = value;
    });

    // Continuation line of the invoice above (date, invoice and party left blank).
    if (previous && report.continuationFields.length > 0 && report.continuationFields.every((key) => values[key] === null)) {
      for (const key of report.continuationFields) values[key] = previous[key] ?? null;
    }
    for (const field of report.fields) {
      if (field.fillDown) {
        if (values[field.key] === null && carried[field.key] !== undefined) values[field.key] = carried[field.key]!;
        else if (values[field.key] !== null) carried[field.key] = values[field.key]!;
      }
      if (values[field.key] === null && field.sheetDefault === 'sheet_name') values[field.key] = sheet.name.trim();
      if (values[field.key] === null && field.sheetDefault === 'sheet_date') values[field.key] = selection.sheetDate ?? null;
    }
    if (!report.keepBlankValueOnImport) fillDerivedValue(report, values);
    for (const field of report.fields) {
      if (field.required && (values[field.key] === null || values[field.key] === '')) errors.push(`${field.label} is required`);
    }

    previous = values;
    if (errors.length) {
      result.invalid.push({ sheet: sheet.name, row: excelRow, messages: [...new Set(errors)] });
      continue;
    }

    const extra: Record<string, string | number> = { ...notes };
    headers.forEach((header) => {
      if (mappedColumns.has(header.index)) return;
      const shown = displayCell(row[header.index]);
      if (shown !== null && shown !== '') extra[extraLabels[header.index]!] = shown;
    });

    result.records.push({ values, extra, sourceSheet: sheet.name, sourceRow: excelRow });
  }
  return result;
}

/** Value = Qty × Rate when the sheet leaves Value blank. */
export function fillDerivedValue(report: ReportDefinition, values: Record<string, FieldValue>) {
  if (!report.qtyField || !report.rateField) return;
  const qty = values[report.qtyField];
  const rate = values[report.rateField];
  if (values[report.valueField] === null && typeof qty === 'number' && typeof rate === 'number') {
    values[report.valueField] = roundTo(qty * rate, 2);
  }
}

// ---------------------------------------------------------------------------
// Duplicate detection
// ---------------------------------------------------------------------------

const keyPart = (field: ReportField, value: FieldValue | undefined) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return roundTo(value, field.scale ?? 0).toString();
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
};

/** Same values in every business column (S.No excluded) = the same record. */
export function recordFingerprint(report: ReportDefinition, values: Record<string, FieldValue | undefined>) {
  const parts = report.fields.filter((field) => field.key !== 's_no').map((field) => keyPart(field, values[field.key]));
  return createHash('sha1').update(`${report.key}|${parts.join('|')}`).digest('hex');
}

/** Identity used when an upload should update existing records; null when a key column is empty. */
export function businessKey(report: ReportDefinition, values: Record<string, FieldValue | undefined>) {
  const parts: string[] = [];
  for (const key of report.businessKey) {
    const field = report.fields.find((candidate) => candidate.key === key)!;
    const part = keyPart(field, values[key]);
    if (!part && !report.optionalKeyFields?.includes(key)) return null;
    parts.push(part);
  }
  return parts.join('|');
}
