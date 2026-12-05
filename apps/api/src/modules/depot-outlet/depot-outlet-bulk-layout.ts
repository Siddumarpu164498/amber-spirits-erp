import { createReadStream } from 'node:fs';
import ExcelJS from 'exceljs';
import { FIELD_DEFS } from './depot-outlet-bulk.js';

export type ImportLayoutMode = 'transactional' | 'segment_matrix';

export type SheetLayout = {
  sheetName: string;
  headerRow: number;
  headers: string[];
  importMode: ImportLayoutMode;
  brandColumns: string[];
  headerScore: number;
};

const SEGMENT_SKIP = new Set([
  'depot',
  'depot code',
  'region',
  'outlet code',
  'outlet name',
  'syndicate',
  'total',
  'grand total',
  'ms%',
  'ms %',
  'market share',
]);

export function normHeader(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_./]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function cellText(value: ExcelJS.CellValue | undefined | null): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const obj = value as unknown as Record<string, unknown>;
    if ('result' in obj && obj.result != null) return String(obj.result);
    if ('text' in obj && obj.text != null) return String(obj.text);
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return (obj.richText as { text?: string }[]).map((p) => p.text ?? '').join('');
    }
  }
  return String(value);
}

function scoreHeaderCells(headers: string[]): number {
  let score = 0;
  const norms = headers.map(normHeader).filter(Boolean);
  for (const n of norms) {
    for (const field of FIELD_DEFS) {
      for (const alias of field.aliases) {
        if (n === alias) score += 4;
        else if (n.includes(alias) && alias.length >= 4) score += 2;
      }
    }
    if (n === 'depot' || n === 'depot code') score += 5;
    if (n === 'outlet code') score += 5;
    if (n.startsWith('s no') || n === 'sn' || n === 's n') score += 3;
    if (n.includes('product code')) score += 4;
  }
  return score;
}

function classifyMode(headers: string[]): { importMode: ImportLayoutMode; brandColumns: string[] } {
  const norms = headers.map((h, i) => ({ h, n: normHeader(h), i }));
  const hasProduct = norms.some((x) => x.n.includes('product code') || x.n === 'product name');
  const hasDepot = norms.some((x) => x.n === 'depot code' || x.n === 'depot');
  const hasOutlet = norms.some((x) => x.n === 'outlet code');
  const brandColumns = norms
    .filter((x) => x.h && !SEGMENT_SKIP.has(x.n) && !x.n.endsWith(' ms%'))
    .map((x) => x.h)
    .filter((h) => {
      const n = normHeader(h);
      return !FIELD_DEFS.some((f) => (f.aliases as readonly string[]).includes(n));
    });

  if (hasDepot && hasOutlet && !hasProduct && brandColumns.length >= 2) {
    return { importMode: 'segment_matrix', brandColumns };
  }
  return { importMode: 'transactional', brandColumns: [] };
}

function layoutFromRowMatrix(sheetName: string, rows: string[][]): SheetLayout {
  let best = { row: 1, score: 0, headers: [] as string[] };
  for (let i = 0; i < rows.length; i += 1) {
    const headers = rows[i]!.map((c) => String(c ?? '').trim());
    const score = scoreHeaderCells(headers);
    if (score > best.score) best = { row: i + 1, score, headers };
  }
  const headers = best.headers.filter((h) => h && !/^__empty/i.test(h));
  const { importMode, brandColumns } = classifyMode(headers);
  return {
    sheetName,
    headerRow: best.row,
    headers,
    importMode,
    brandColumns,
    headerScore: best.score,
  };
}

/** Read first ~40 rows of one sheet for header detection. */
export async function analyzeSheetLayout(filePath: string, sheetName: string): Promise<SheetLayout> {
  const rows: string[][] = [];
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(createReadStream(filePath), {
    entries: 'emit',
    sharedStrings: 'cache',
    styles: 'ignore',
    hyperlinks: 'ignore',
    worksheets: 'emit',
  });
  for await (const worksheetReader of reader) {
    const ws = worksheetReader as ExcelJS.stream.xlsx.WorksheetReader & { name?: string };
    if (ws.name && ws.name !== sheetName) {
      for await (const _ of ws) {
        /* drain */
      }
      continue;
    }
    for await (const row of ws) {
      const values = (row.values as ExcelJS.CellValue[]) ?? [];
      const line: string[] = [];
      for (let i = 1; i < values.length; i += 1) line.push(cellText(values[i]).trim());
      if (line.some((c) => c)) rows.push(line);
      if (rows.length >= 40) break;
    }
    break;
  }
  return layoutFromRowMatrix(sheetName, rows);
}

export async function pickBestSheetName(filePath: string, sheetNames: string[]): Promise<string> {
  let best: SheetLayout | null = null;
  for (const name of sheetNames) {
    const layout = await analyzeSheetLayout(filePath, name);
    if (!best || layout.headerScore > best.headerScore) best = layout;
  }
  return best?.sheetName ?? sheetNames[0] ?? 'Sheet1';
}

export type ColumnMapping = import('./depot-outlet-bulk.js').ColumnMapping;

export const META_HEADER_ROW = '__header_row__';
export const META_IMPORT_MODE = '__import_mode__';
export const META_BRAND_COLUMNS = '__brand_columns__';

export function suggestMapping(headers: string[], layout?: SheetLayout): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<string>();
  for (const field of FIELD_DEFS) {
    const aliases = field.aliases as readonly string[];
    let hit =
      headers.find((h) => {
        const n = normHeader(h);
        return !used.has(h) && aliases.includes(n);
      }) ?? null;
    if (!hit && field.key === 'depot_code') {
      hit = headers.find((h) => !used.has(h) && normHeader(h) === 'depot') ?? null;
    }
    if (!hit && field.key === 'retailer_type') {
      hit = headers.find((h) => !used.has(h) && normHeader(h) === 'syndicate') ?? null;
    }
    if (hit) {
      mapping[field.key] = hit;
      used.add(hit);
    } else {
      mapping[field.key] = null;
    }
  }
  if (layout) {
    mapping[META_HEADER_ROW as keyof ColumnMapping] = String(layout.headerRow);
    mapping[META_IMPORT_MODE as keyof ColumnMapping] = layout.importMode;
    if (layout.brandColumns.length) {
      mapping[META_BRAND_COLUMNS as keyof ColumnMapping] = layout.brandColumns.join('\t');
    }
  }
  return mapping;
}

export function mappingMeta(mapping: ColumnMapping) {
  const m = mapping as ColumnMapping & Record<string, string | null | undefined>;
  return {
    headerRow: Math.max(1, Number(m[META_HEADER_ROW] ?? 1) || 1),
    importMode: (m[META_IMPORT_MODE] as ImportLayoutMode | undefined) ?? 'transactional',
    brandColumns: (m[META_BRAND_COLUMNS] ?? '')
      .split(/\t|,/)
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

export function stripMappingMeta(mapping: ColumnMapping): ColumnMapping {
  const next = { ...mapping };
  delete (next as Record<string, unknown>)[META_HEADER_ROW];
  delete (next as Record<string, unknown>)[META_IMPORT_MODE];
  delete (next as Record<string, unknown>)[META_BRAND_COLUMNS];
  return next;
}