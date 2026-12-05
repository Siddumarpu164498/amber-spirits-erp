import * as XLSX from 'xlsx';
import { badRequest } from '../../lib/errors.js';

export const MAX_IMPORT_ROWS = 5000;

export type FieldType = 'text' | 'number' | 'integer' | 'date' | 'time' | 'enum' | 'boolean';

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** Alternative header names recognised when auto-mapping columns. */
  aliases?: string[];
  /** Accepted values for enum fields, with synonyms mapped to canonical values. */
  options?: Record<string, string>;
  min?: number;
  max?: number;
  maxLength?: number;
  help?: string;
}

export type CellValue = string | number | boolean | Date | null;
export type RawRow = Record<string, CellValue>;

export interface ParsedSheet {
  sheetNames: string[];
  sheetName: string;
  headers: string[];
  rows: RawRow[];
}

/** Reads a workbook buffer into header names and row objects (one object per non-empty data row). */
export function readWorkbook(buffer: Buffer, requestedSheet?: string | null): ParsedSheet {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true, dense: true });
  } catch {
    throw badRequest('The file could not be read. Make sure it is a valid .xlsx or .xls workbook.');
  }
  const sheetNames = workbook.SheetNames;
  if (sheetNames.length === 0) throw badRequest('The workbook has no sheets');
  const sheetName = requestedSheet && sheetNames.includes(requestedSheet) ? requestedSheet : sheetNames[0]!;
  const sheet = workbook.Sheets[sheetName]!;
  const matrix = XLSX.utils.sheet_to_json<CellValue[]>(sheet, { header: 1, raw: true, defval: null, blankrows: false });
  const headerIndex = matrix.findIndex((row) => row.some((cell) => cell !== null && String(cell).trim() !== ''));
  if (headerIndex < 0) throw badRequest(`Sheet "${sheetName}" is empty`);

  const seen = new Map<string, number>();
  const headers = matrix[headerIndex]!.map((cell, index) => {
    const base = cell === null || String(cell).trim() === '' ? `Column ${index + 1}` : String(cell).trim();
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });

  const rows: RawRow[] = [];
  for (const line of matrix.slice(headerIndex + 1)) {
    if (!line.some((cell) => cell !== null && String(cell).trim() !== '')) continue;
    const row: RawRow = {};
    headers.forEach((header, index) => {
      const value = line[index] ?? null;
      row[header] = typeof value === 'string' ? value.trim() || null : value;
    });
    rows.push(row);
  }
  if (rows.length === 0) throw badRequest(`Sheet "${sheetName}" has a header row but no data`);
  if (rows.length > MAX_IMPORT_ROWS) throw badRequest(`Imports are limited to ${MAX_IMPORT_ROWS} rows per file; this sheet has ${rows.length}. Split the file and import it in parts.`);
  return { sheetNames, sheetName, headers, rows };
}

const normalise = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Suggests a header for each field by comparing normalised names and aliases. */
export function suggestMapping(fields: FieldDef[], headers: string[]): Record<string, string | null> {
  const available = new Map(headers.map((header) => [normalise(header), header]));
  const mapping: Record<string, string | null> = {};
  for (const field of fields) {
    const candidates = [field.key, field.label, ...(field.aliases ?? [])].map(normalise);
    mapping[field.key] = candidates.map((candidate) => available.get(candidate)).find(Boolean) ?? null;
  }
  return mapping;
}

/** Serialises cells for JSON storage (dates become ISO strings tagged so they can be revived). */
export function toStorable(row: RawRow): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = value instanceof Date ? `__date:${localDate(value)}` : value;
  }
  return out;
}

function localDate(value: Date) {
  // SheetJS builds dates in the server's local timezone; read them back the same way.
  const y = value.getFullYear();
  const m = String(value.getMonth() + 1).padStart(2, '0');
  const d = String(value.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const isValidDate = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d && y >= 1990 && y <= 2200;
};

function parseDate(value: unknown): string | null {
  if (typeof value === 'string' && value.startsWith('__date:')) return value.slice(7);
  if (typeof value === 'number') {
    const parts = XLSX.SSF.parse_date_code(value);
    if (parts && isValidDate(parts.y, parts.m, parts.d)) return `${parts.y}-${String(parts.m).padStart(2, '0')}-${String(parts.d).padStart(2, '0')}`;
    return null;
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (match) {
    const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
    return isValidDate(y, m, d) ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
  }
  // Day-first (DD/MM/YYYY) is the convention used in India.
  match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text);
  if (match) {
    const [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    return isValidDate(y, m, d) ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null;
  }
  return null;
}

function parseTime(value: unknown): string | null {
  if (typeof value === 'number' && value >= 0 && value < 1) {
    const minutes = Math.round(value * 24 * 60);
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  }
  if (typeof value === 'string' && value.startsWith('__date:')) return null;
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i.exec(value.trim());
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[3]?.toLowerCase();
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'pm' && hours !== 12) hours += 12;
    if (meridiem === 'am' && hours === 12) hours = 0;
  }
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function parseNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[,\s₹]/g, '').replace(/^rs\.?/i, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

export type MappedValues = Record<string, string | number | boolean | null>;

/** Converts one stored row into typed field values, collecting a message for every problem. */
export function mapRow(fields: FieldDef[], mapping: Record<string, string | null>, raw: Record<string, unknown>) {
  const values: MappedValues = {};
  const errors: string[] = [];
  for (const field of fields) {
    const header = mapping[field.key];
    const cell = header ? raw[header] : null;
    const empty = cell === null || cell === undefined || (typeof cell === 'string' && cell.trim() === '');
    if (empty) {
      values[field.key] = null;
      if (field.required) errors.push(`${field.label} is required`);
      continue;
    }
    const shown = typeof cell === 'string' && cell.startsWith('__date:') ? cell.slice(7) : String(cell);
    switch (field.type) {
      case 'text': {
        const text = String(typeof cell === 'string' && cell.startsWith('__date:') ? cell.slice(7) : cell).trim();
        if (field.maxLength && text.length > field.maxLength) errors.push(`${field.label} is longer than ${field.maxLength} characters`);
        values[field.key] = text;
        break;
      }
      case 'number':
      case 'integer': {
        const number = parseNumber(cell);
        if (number === null) { errors.push(`${field.label} "${shown}" is not a number`); values[field.key] = null; break; }
        if (field.type === 'integer' && !Number.isInteger(number)) errors.push(`${field.label} must be a whole number`);
        if (field.min !== undefined && number < field.min) errors.push(`${field.label} must be at least ${field.min}`);
        if (field.max !== undefined && number > field.max) errors.push(`${field.label} must be at most ${field.max}`);
        values[field.key] = field.type === 'number' ? Math.round(number * 100) / 100 : number;
        break;
      }
      case 'date': {
        const date = parseDate(cell);
        if (!date) errors.push(`${field.label} "${shown}" is not a valid date (use YYYY-MM-DD or DD/MM/YYYY)`);
        values[field.key] = date;
        break;
      }
      case 'time': {
        const time = parseTime(cell);
        if (!time) errors.push(`${field.label} "${shown}" is not a valid time (use HH:MM)`);
        values[field.key] = time;
        break;
      }
      case 'boolean': {
        const text = String(cell).trim().toLowerCase();
        if (['yes', 'y', 'true', '1', 'received'].includes(text)) values[field.key] = true;
        else if (['no', 'n', 'false', '0', 'pending'].includes(text)) values[field.key] = false;
        else { errors.push(`${field.label} must be Yes or No`); values[field.key] = null; }
        break;
      }
      case 'enum': {
        const key = String(cell).trim().toLowerCase().replace(/[\s-]+/g, '_');
        const canonical = field.options?.[key];
        if (!canonical) errors.push(`${field.label} "${shown}" is not one of: ${[...new Set(Object.values(field.options ?? {}))].join(', ')}`);
        values[field.key] = canonical ?? null;
        break;
      }
    }
  }
  return { values, errors };
}

/** Builds a workbook from rows of plain values. */
export function buildWorkbook(sheets: { name: string; rows: (string | number | boolean | null)[][] }[]) {
  const workbook = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const worksheet = XLSX.utils.aoa_to_sheet(sheet.rows);
    worksheet['!cols'] = (sheet.rows[0] ?? []).map((_, index) => ({
      wch: Math.min(60, Math.max(10, ...sheet.rows.slice(0, 200).map((row) => String(row[index] ?? '').length + 2))),
    }));
    XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name.slice(0, 31));
  }
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
