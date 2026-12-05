import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import { queryOne } from '../../db/pool.js';
import { privateUploadsDir } from '../../config/paths.js';

export const DEPOT_BULK_UPLOAD_DIR = path.join(privateUploadsDir, 'depot-outlet-bulk');

export const FIELD_DEFS = [
  {
    key: 'depot_code',
    label: 'Depot Code',
    required: true,
    aliases: ['depot code', 'depot', 'depot_code', 'depotcode', 'depot name'],
  },
  { key: 'retailer_type', label: 'Retailer Type', required: false, aliases: ['retailer type', 'retailer', 'retailer_type'] },
  { key: 'outlet_code', label: 'Outlet Code', required: true, aliases: ['outlet code', 'outlet', 'outlet_code'] },
  { key: 'icdc_date', label: 'ICDC Date', required: false, aliases: ['icdc date', 'icdc', 'icdc_date', 'date'] },
  { key: 'product_code', label: 'Product Code', required: false, aliases: ['product code', 'product_code', 'sku', 'code'] },
  { key: 'product_name', label: 'Product Name', required: false, aliases: ['product name', 'product_name', 'product', 'name'] },
  { key: 'brand_name', label: 'Brand Name', required: false, aliases: ['brand', 'brand name', 'brand_name'] },
  { key: 'category', label: 'Category', required: false, aliases: ['category', 'cat', 'beverage type'] },
  { key: 'unit_per_case', label: 'Unit Per Case', required: false, aliases: ['unit per case', 'unit_per_case', 'units per case', 'upc'] },
  { key: 'size', label: 'Size', required: false, aliases: ['size', 'ml', 'volume', 'pack size'] },
  { key: 'cases', label: 'Cases', required: false, aliases: ['cases', 'case', 'cs'] },
  { key: 'bottles', label: 'Bottle', required: false, aliases: ['bottles', 'bottle', 'btl'] },
  { key: 'mrp', label: 'MRP', required: false, aliases: ['mrp', 'price', 'rate'] },
  { key: 'value', label: 'Value', required: false, aliases: ['value', 'amount', 'total value', 'total'] },
] as const;

export type FieldKey = (typeof FIELD_DEFS)[number]['key'];
export type ColumnMapping = Partial<Record<FieldKey, string | null>>;

export type JobStatus =
  | 'uploaded'
  | 'previewed'
  | 'queued'
  | 'running'
  | 'completed'
  | 'partially_completed'
  | 'failed'
  | 'cancelled';

export interface ImportJob {
  id: string;
  file_name: string;
  file_format?: string | null;
  file_path: string;
  file_hash: string;
  file_size: number;
  sheet_name: string | null;
  status: JobStatus;
  column_mapping: ColumnMapping | null;
  duplicate_policy: 'skip' | 'insert';
  batch_size?: number;
  sync_products: number | boolean;
  force_reimport: number | boolean;
  total_rows: number;
  processed_rows: number;
  resume_from_row?: number;
  success_rows: number;
  duplicate_rows: number;
  failed_rows: number;
  products_created: number;
  products_skipped: number;
  preview_headers: string[] | null;
  preview_rows: Record<string, string>[] | null;
  error_message: string | null;
  created_by: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  mrp_near_pct?: number | null;
}

const runningJobs = new Set<string>();

import {
  analyzeSheetLayout,
  pickBestSheetName,
  type ImportLayoutMode,
  type SheetLayout,
} from './depot-outlet-bulk-layout.js';

export {
  META_BRAND_COLUMNS,
  META_HEADER_ROW,
  META_IMPORT_MODE,
  analyzeSheetLayout,
  mappingMeta,
  pickBestSheetName,
  stripMappingMeta,
  suggestMapping,
} from './depot-outlet-bulk-layout.js';
export type { ImportLayoutMode, SheetLayout };

export function fileHash(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export async function ensureUploadDir() {
  await mkdir(DEPOT_BULK_UPLOAD_DIR, { recursive: true });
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
    if ('hyperlink' in obj && 'text' in obj) return String(obj.text ?? '');
  }
  return String(value);
}

/** Preserve leading zeros: treat Excel numbers as integers when whole. */



export function fingerprint(parts: {
  depot_code: string;
  outlet_code: string;
  icdc_date: string | null;
  product_code: string | null;
  size: string | null;
  cases: number;
  bottles: number;
  mrp: number | null;
}): string {
  const base = [
    parts.depot_code,
    parts.outlet_code,
    parts.icdc_date ?? '',
    parts.product_code ?? '',
    parts.size ?? '',
    String(parts.cases),
    String(parts.bottles),
    parts.mrp == null ? '' : String(parts.mrp),
  ].join('|');
  return createHash('sha256').update(base).digest('hex');
}



export async function listSheetNames(filePath: string): Promise<string[]> {
  const buffer = await readFile(filePath);
  const wb = XLSX.read(buffer, { type: 'buffer', bookSheets: true });
  return wb.SheetNames;
}

/** Fast preview: headers + first N data rows (CSV or Excel). */
export async function previewSheet(filePath: string, sheetName: string | undefined, previewCount = 10) {
  if (/\.csv$/i.test(filePath)) {
    const { parse } = await import('csv-parse/sync');
    const text = await readFile(filePath, 'utf8');
    // Only parse enough for preview — truncate large CSV text to first ~64KB for header+preview
    const sample = text.length > 256_000 ? text.slice(0, 256_000) : text;
    const rows = parse(sample, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
      trim: true,
      to: previewCount,
    }) as Record<string, string>[];
    const headers = rows[0] ? Object.keys(rows[0]) : [];
    return {
      sheetName: 'CSV',
      sheetNames: ['CSV'],
      headers,
      previewRows: rows.slice(0, previewCount).map((row) => {
        const out: Record<string, string> = {};
        for (const h of headers) out[h] = String(row[h] ?? '');
        return out;
      }),
    };
  }

  const buffer = await readFile(filePath);
  const wb = XLSX.read(buffer, { type: 'buffer', bookSheets: true });
  const sheetNames = wb.SheetNames;
  const name =
    sheetName && sheetNames.includes(sheetName)
      ? sheetName
      : await pickBestSheetName(filePath, sheetNames);
  if (!name) throw new Error('Excel file has no sheets');

  const layout = await analyzeSheetLayout(filePath, name);
  const headers = layout.headers;

  const previewRows: Record<string, string>[] = [];
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(createReadStream(filePath), {
    entries: 'emit',
    sharedStrings: 'cache',
    styles: 'ignore',
    hyperlinks: 'ignore',
    worksheets: 'emit',
  });
  for await (const worksheetReader of reader) {
    const ws = worksheetReader as ExcelJS.stream.xlsx.WorksheetReader & { name?: string };
    if (ws.name && ws.name !== name) {
      for await (const _ of ws) {
        /* skip */
      }
      continue;
    }
    let rowNum = 0;
    let headerIndex = new Map<string, number>();
    for await (const row of ws) {
      rowNum += 1;
      const values = (row.values as ExcelJS.CellValue[]) ?? [];
      if (rowNum === layout.headerRow) {
        headerIndex = new Map();
        for (let i = 1; i < values.length; i += 1) {
          const h = cellText(values[i]).trim();
          if (h && !/^__empty/i.test(h)) headerIndex.set(h, i);
        }
        continue;
      }
      if (rowNum <= layout.headerRow) continue;
      const record: Record<string, string> = {};
      for (const [h, idx] of headerIndex) record[h] = cellText(values[idx]);
      if (!Object.values(record).some((v) => v.trim())) continue;
      previewRows.push(record);
      if (previewRows.length >= previewCount) break;
    }
    break;
  }

  return {
    sheetName: name,
    sheetNames,
    headers,
    previewRows,
    import_mode: layout.importMode,
    header_row: layout.headerRow,
  };
}

/** Count data rows quickly (header + rows) for progress total. */
export async function countSheetRows(filePath: string, sheetName: string, headerRow = 1): Promise<number> {
  let count = 0;
  let rowNum = 0;
  let headerSeen = false;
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
      // drain unread sheet quickly by skipping iteration? still need to consume
      for await (const _ of ws) {
        /* skip */
      }
      continue;
    }
    for await (const row of ws) {
      rowNum += 1;
      if (rowNum < headerRow) continue;
      if (!headerSeen) {
        headerSeen = true;
        continue;
      }
      const values = (row.values as ExcelJS.CellValue[]) ?? [];
      const hasData = values.some((v, i) => i > 0 && cellText(v).trim() !== '');
      if (hasData) count += 1;
    }
    break;
  }
  return count;
}

export async function getJob(id: string): Promise<ImportJob | null> {
  const row = await queryOne<ImportJob>(`select * from depot_outlet_import_jobs where id = $1`, [id]);
  if (!row) return null;
  return {
    ...row,
    column_mapping: typeof row.column_mapping === 'string' ? JSON.parse(row.column_mapping) : row.column_mapping,
    preview_headers: typeof row.preview_headers === 'string' ? JSON.parse(row.preview_headers) : row.preview_headers,
    preview_rows: typeof row.preview_rows === 'string' ? JSON.parse(row.preview_rows) : row.preview_rows,
  };
}

export function progressOf(job: ImportJob) {
  const total = Math.max(job.total_rows, 0);
  const processed = Math.max(job.processed_rows, 0);
  const remaining = Math.max(0, total - processed);
  const pct =
    total > 0
      ? Math.min(100, Math.round((processed / total) * 1000) / 10)
      : ['completed', 'partially_completed'].includes(job.status)
        ? 100
        : 0;
  return {
    total_records: total,
    processed,
    successful: job.success_rows,
    duplicates: job.duplicate_rows,
    failed: job.failed_rows,
    remaining,
    products_created: job.products_created,
    products_skipped: job.products_skipped,
    progress_pct: pct,
    status: job.status,
    started_at: job.started_at,
    completed_at: job.completed_at,
    batch_size: job.batch_size ?? 5000,
  };
}

export async function startJobProcessing(jobId: string) {
  if (runningJobs.has(jobId)) return;
  runningJobs.add(jobId);
  const { runImportJob } = await import('./depot-outlet-bulk-runner.js');
  setImmediate(() => {
    void runImportJob(jobId).finally(() => runningJobs.delete(jobId));
  });
}

export async function claimNextQueuedJob(): Promise<string | null> {
  const job = await queryOne<{ id: string }>(
    `select id from depot_outlet_import_jobs where status = 'queued' order by created_at asc limit 1`,
  );
  return job?.id ?? null;
}

export async function cleanupJobFile(filePath: string) {
  try {
    await unlink(filePath);
  } catch {
    /* ignore */
  }
}
