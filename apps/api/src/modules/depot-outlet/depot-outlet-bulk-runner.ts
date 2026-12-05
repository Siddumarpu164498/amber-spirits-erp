import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { parse as csvParse } from 'csv-parse';
import ExcelJS from 'exceljs';
import { query, queryOne } from '../../db/pool.js';
import {
  countSheetRows,
  fingerprint,
  getJob,
  type ColumnMapping,
  type FieldKey,
  type ImportJob,
} from './depot-outlet-bulk.js';
import { mappingMeta } from './depot-outlet-bulk-layout.js';
import { COMPETITORS_SHEET_ID, indexParts, listColumns } from './spreadsheet.service.js';
import { randomUUID } from 'node:crypto';

const DEFAULT_BATCH = 5000;

type MappedRow = {
  depot_code: string;
  retailer_type: string | null;
  outlet_code: string;
  icdc_date: string | null;
  product_code: string | null;
  product_name: string | null;
  brand_name: string | null;
  category: string | null;
  unit_per_case: number | null;
  size: string | null;
  cases: number;
  bottles: number;
  mrp: number | null;
  value: number | null;
  row_fingerprint: string;
};

function cellText(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (obj.result != null) return String(obj.result);
    if (obj.text != null) return String(obj.text);
  }
  return String(value);
}

function cellCode(value: unknown): string {
  const text = cellText(value).trim();
  if (!text) return '';
  if (/^\d+\.0+$/.test(text)) return text.replace(/\.0+$/, '');
  return text;
}

function parseDate(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const dmy = text.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return Number.isNaN(Date.parse(iso)) ? null : iso;
  }
  const serial = Number(text);
  if (Number.isFinite(serial) && serial > 20000 && serial < 80000) {
    const epoch = Date.UTC(1899, 11, 30);
    const d = new Date(epoch + Math.round(serial) * 86400000);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  return null;
}

function parseNumber(raw: string): number | null {
  const cleaned = raw.replace(/[₹,\s]/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function sanitizeSku(code: string): string | null {
  const sku = code.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 40);
  return sku.length >= 2 ? sku : null;
}

function guessBrand(productName: string | null, brandName: string | null): string | null {
  if (brandName?.trim()) return brandName.trim().slice(0, 120);
  if (!productName) return null;
  return productName.trim().split(/\s+/).slice(0, 3).join(' ').slice(0, 120) || null;
}

async function updateJob(id: string, patch: Record<string, unknown>) {
  const entries = Object.entries(patch);
  if (!entries.length) return;
  const sets = entries.map(([k], i) => `${k} = $${i + 2}`).join(', ');
  await query(`update depot_outlet_import_jobs set ${sets} where id = $1`, [id, ...entries.map(([, v]) => v)]);
}

function mapRecord(
  mapping: ColumnMapping,
  record: Record<string, string>,
): { ok: true; row: MappedRow } | { ok: false; reason: string } {
  const get = (field: FieldKey): string => {
    const header = mapping[field];
    if (!header) return '';
    const raw = record[header] ?? '';
    if (field === 'product_code' || field === 'outlet_code' || field === 'depot_code') return cellCode(raw).trim();
    return String(raw ?? '').trim();
  };

  const depot_code = get('depot_code').slice(0, 40);
  const outlet_code = get('outlet_code').slice(0, 80);
  if (!depot_code) return { ok: false, reason: 'Depot Code is required' };
  if (!outlet_code) return { ok: false, reason: 'Outlet Code is required' };

  const product_name = get('product_name').slice(0, 255) || null;
  const product_code = get('product_code').slice(0, 80) || null;
  if (!product_name && !product_code) return { ok: false, reason: 'Product Name or Product Code is required' };

  const mrpRaw = get('mrp');
  const mrp = mrpRaw ? parseNumber(mrpRaw) : null;
  if (mrpRaw && mrp == null) return { ok: false, reason: 'Invalid MRP' };
  if (mrp != null && mrp < 0) return { ok: false, reason: 'MRP cannot be negative' };

  const row: MappedRow = {
    depot_code,
    retailer_type: get('retailer_type').slice(0, 80) || null,
    outlet_code,
    icdc_date: parseDate(get('icdc_date')),
    product_code,
    product_name,
    brand_name: get('brand_name').slice(0, 120) || null,
    category: get('category').slice(0, 40) || null,
    unit_per_case: parseNumber(get('unit_per_case')),
    size: get('size').slice(0, 40) || null,
    cases: parseNumber(get('cases')) ?? 0,
    bottles: parseNumber(get('bottles')) ?? 0,
    mrp,
    value: parseNumber(get('value')),
    row_fingerprint: '',
  };
  row.row_fingerprint = fingerprint(row);
  return { ok: true, row };
}

function mapSegmentRow(
  mapping: ColumnMapping,
  record: Record<string, string>,
  brandColumn: string,
  value: number,
): MappedRow | null {
  const get = (field: FieldKey): string => {
    const header = mapping[field];
    if (!header) return '';
    return String(record[header] ?? '').trim();
  };
  const depot_code = cellCode(get('depot_code') || record.Depot || record.depot || '').slice(0, 40);
  const outlet_code = cellCode(get('outlet_code') || record['Outlet Code'] || '').slice(0, 80);
  if (!depot_code || !outlet_code) return null;
  const product_name = brandColumn.slice(0, 255);
  const row: MappedRow = {
    depot_code,
    retailer_type: (get('retailer_type') || record.Syndicate || '').slice(0, 80) || null,
    outlet_code,
    icdc_date: null,
    product_code: null,
    product_name,
    brand_name: product_name.slice(0, 120),
    category: null,
    unit_per_case: null,
    size: null,
    cases: 0,
    bottles: 0,
    mrp: null,
    value,
    row_fingerprint: '',
  };
  row.row_fingerprint = fingerprint({
    depot_code: row.depot_code,
    outlet_code: row.outlet_code,
    icdc_date: null,
    product_code: product_name,
    size: null,
    cases: 0,
    bottles: 0,
    mrp: null,
  });
  return row;
}

async function insertBatchAccurate(rows: MappedRow[], importedBy: string | null, policy: 'skip' | 'insert') {
  if (!rows.length) return { success: 0, duplicates: 0 };

  const unique = new Map<string, MappedRow>();
  let intra = 0;
  for (const row of rows) {
    if (unique.has(row.row_fingerprint)) intra += 1;
    else unique.set(row.row_fingerprint, row);
  }
  const list = [...unique.values()];

  // skip policy: check fingerprints; insert policy: salt fingerprints so duplicates still append
  let work = list;
  let duplicates = intra;
  if (policy === 'skip') {
    const fps = list.map((r) => r.row_fingerprint);
    const existing = fps.length
      ? await query<{ row_fingerprint: string }>(
          `select row_fingerprint from depot_outlet_rows where row_fingerprint in (${fps.map((_, i) => `$${i + 1}`).join(',')})`,
          fps,
        )
      : [];
    const existingSet = new Set(existing.map((r) => r.row_fingerprint));
    work = list.filter((r) => !existingSet.has(r.row_fingerprint));
    duplicates = intra + (list.length - work.length);
  }

  let success = 0;
  const chunk = 1000;
  for (let i = 0; i < work.length; i += chunk) {
    const part = work.slice(i, i + chunk);
    const placeholders: string[] = [];
    const values: unknown[] = [];
    const rowIds: string[] = [];
    let p = 1;
    for (const row of part) {
      const id = randomUUID();
      rowIds.push(id);
      const fp =
        policy === 'insert' ? `${row.row_fingerprint}:${randomUUID().slice(0, 8)}` : row.row_fingerprint;
      placeholders.push(
        `($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++})`,
      );
      values.push(
        id,
        row.depot_code,
        row.retailer_type,
        row.outlet_code,
        row.icdc_date,
        row.product_code,
        row.product_name,
        row.brand_name,
        row.category,
        row.unit_per_case,
        row.size,
        row.cases,
        row.bottles,
        row.mrp,
        row.value,
        importedBy,
        fp,
      );
      // Spreadsheet mirror uses the same logical fingerprint (unsalted) for skip detection
      (row as MappedRow & { _insert_fp?: string })._insert_fp = fp;
    }
    await query(
      `insert into depot_outlet_rows
        (id, depot_code, retailer_type, outlet_code, icdc_date, product_code, product_name,
         brand_name, category, unit_per_case, size, cases, bottles, mrp, value, imported_by, row_fingerprint)
       values ${placeholders.join(',')}
       on conflict do nothing`,
      values,
    );
    await mirrorToSpreadsheet(part, rowIds, importedBy, policy);
    success += part.length;
  }
  return { success, duplicates };
}

async function mirrorToSpreadsheet(
  rows: MappedRow[],
  ids: string[],
  importedBy: string | null,
  policy: 'skip' | 'insert',
) {
  if (!rows.length) return;
  const sheetId = COMPETITORS_SHEET_ID;
  const columns = await listColumns(sheetId);
  let nextOrd =
    Number(
      (
        await queryOne<{ n: number }>(
          `select cast(coalesce(max(row_ord), 0) as bigint) as n from spreadsheet_rows where spreadsheet_id = $1`,
          [sheetId],
        )
      )?.n ?? 0,
    ) || 0;

  const placeholders: string[] = [];
  const values: unknown[] = [];
  const indexRows: Array<{ id: string; cells: Record<string, unknown> }> = [];
  let p = 1;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const id = ids[i]!;
    nextOrd += 1;
    const cells: Record<string, unknown> = {
      depot_code: row.depot_code,
      retailer_type: row.retailer_type,
      outlet_code: row.outlet_code,
      icdc_date: row.icdc_date,
      product_code: row.product_code,
      product_name: row.product_name,
      unit_per_case: row.unit_per_case,
      size: row.size,
      cases: row.cases,
      bottles: row.bottles,
      mrp: row.mrp,
      value: row.value,
    };
    const fp =
      policy === 'insert'
        ? ((row as MappedRow & { _insert_fp?: string })._insert_fp ?? row.row_fingerprint)
        : row.row_fingerprint;
    placeholders.push(`($${p++},$${p++},$${p++},$${p++},$${p++},$${p++})`);
    values.push(id, sheetId, nextOrd, JSON.stringify(cells), fp, importedBy);
    indexRows.push({ id, cells });
  }
  if (placeholders.length) {
    await query(
      `insert into spreadsheet_rows (id, spreadsheet_id, row_ord, cells, row_fingerprint, updated_by)
       values ${placeholders.join(',')}
       on conflict do nothing`,
      values,
    );
  }
  const indexedCols = columns.filter((c) => c.indexed);
  for (const { id, cells } of indexRows) {
    for (const col of indexedCols) {
      const { vText, vNum, vDate } = indexParts(col.data_type, cells[col.col_key]);
      await query(
        `insert into spreadsheet_index_values (row_id, column_id, v_text, v_num, v_date)
         values ($1,$2,$3,$4,$5)
         on conflict (row_id, column_id) do update set v_text = excluded.v_text, v_num = excluded.v_num, v_date = excluded.v_date`,
        [id, col.id, vText, vNum, vDate],
      );
    }
  }
}

async function syncProductsBatch(rows: MappedRow[]) {
  let created = 0;
  let skipped = 0;
  const seen = new Map<string, MappedRow>();
  for (const row of rows) {
    if (!row.product_code) continue;
    const sku = sanitizeSku(row.product_code);
    if (!sku) continue;
    if (!seen.has(sku)) seen.set(sku, row);
  }
  if (!seen.size) return { created, skipped };

  const skus = [...seen.keys()];
  const existing = await query<{ sku: string }>(
    `select sku from products where sku_upper in (${skus.map((_, i) => `upper($${i + 1})`).join(',')})`,
    skus,
  );
  const existingSet = new Set(existing.map((r) => r.sku.toUpperCase()));

  for (const [sku, row] of seen) {
    if (existingSet.has(sku)) {
      skipped += 1;
      continue;
    }
    const volume = row.size ? Number(String(row.size).replace(/[^\d.]/g, '')) : null;
    const volumeMl = volume && Number.isFinite(volume) ? Math.round(volume) : null;
    const mrp = row.mrp ?? 0;
    try {
      await query(
        `insert into products
          (id, sku, name, brand, product_type, volume_ml, cost_price, selling_price, mrp, tax_rate, tax_inclusive, unit, is_active)
         values ($1,$2,$3,$4,'spirits',$5,0,$6,$7,0,true,'bottle',true)`,
        [
          randomUUID(),
          sku,
          (row.product_name || sku).slice(0, 200),
          guessBrand(row.product_name, row.brand_name),
          volumeMl && volumeMl > 0 && volumeMl <= 100000 ? volumeMl : null,
          mrp,
          row.mrp,
        ],
      );
      created += 1;
      existingSet.add(sku);
    } catch {
      skipped += 1;
    }
  }
  return { created, skipped };
}

async function countCsvRows(filePath: string): Promise<number> {
  let n = 0;
  let first = true;
  const rl = createInterface({ input: createReadStream(filePath), crlfDelay: Infinity });
  for await (const _line of rl) {
    if (first) {
      first = false;
      continue;
    }
    n += 1;
  }
  return n;
}

export async function runImportJob(jobId: string) {
  const job = await getJob(jobId);
  if (!job?.column_mapping) return;
  if (['cancelled', 'completed', 'partially_completed'].includes(job.status)) return;

  const mapping = job.column_mapping;
  const layoutMeta = mappingMeta(mapping);
  const headerRow = layoutMeta.headerRow;
  const importMode = layoutMeta.importMode;
  const brandColumns = layoutMeta.brandColumns;
  const policy = job.duplicate_policy === 'insert' ? 'insert' : 'skip';
  const syncProducts = Boolean(job.sync_products);
  const batchSize = Math.min(10000, Math.max(500, Number((job as ImportJob & { batch_size?: number }).batch_size) || DEFAULT_BATCH));
  const resumeFrom = Math.max(0, Number((job as ImportJob & { resume_from_row?: number }).resume_from_row) || job.processed_rows || 0);
  const isCsv = /\.csv$/i.test(job.file_name) || (job as ImportJob & { file_format?: string }).file_format === 'csv';
  const sheetName = job.sheet_name || 'Sheet1';

  let processed = resumeFrom;
  let success = job.success_rows || 0;
  let duplicates = job.duplicate_rows || 0;
  let failed = job.failed_rows || 0;
  let productsCreated = job.products_created || 0;
  let productsSkipped = job.products_skipped || 0;
  let batch: MappedRow[] = [];
  const errorBuffer: { excel_row: number; reason: string; raw: Record<string, string> }[] = [];

  try {
    await updateJob(jobId, {
      status: 'running',
      started_at: job.started_at ?? new Date(),
      error_message: null,
      batch_size: batchSize,
    });

    if (!job.total_rows) {
      const dataRows = isCsv ? await countCsvRows(job.file_path) : await countSheetRows(job.file_path, sheetName, headerRow);
      const total =
        importMode === 'segment_matrix' && brandColumns.length
          ? Math.max(dataRows * brandColumns.length, dataRows)
          : dataRows;
      await updateJob(jobId, { total_rows: total });
      job.total_rows = total;
    }

    const flushErrors = async () => {
      if (!errorBuffer.length) return;
      const part = errorBuffer.splice(0, errorBuffer.length);
      const placeholders: string[] = [];
      const values: unknown[] = [];
      let p = 1;
      for (const err of part) {
        placeholders.push(`($${p++},$${p++},$${p++},$${p++})`);
        values.push(jobId, err.excel_row, err.reason.slice(0, 500), JSON.stringify(err.raw));
      }
      await query(
        `insert into depot_outlet_import_errors (job_id, excel_row, error_reason, raw_json) values ${placeholders.join(',')}`,
        values,
      );
    };

    const flushBatch = async () => {
      if (!batch.length) return;
      const part = batch;
      batch = [];
      const result = await insertBatchAccurate(part, job.created_by, policy);
      success += result.success;
      duplicates += result.duplicates;
      if (syncProducts) {
        const prod = await syncProductsBatch(part);
        productsCreated += prod.created;
        productsSkipped += prod.skipped;
      }
      await updateJob(jobId, {
        processed_rows: processed,
        resume_from_row: processed,
        success_rows: success,
        duplicate_rows: duplicates,
        failed_rows: failed,
        products_created: productsCreated,
        products_skipped: productsSkipped,
      });
      await flushErrors();
    };

    const handleRecord = async (record: Record<string, string>) => {
      processed += 1;
      if (processed <= resumeFrom) return;
      const mapped = mapRecord(mapping, record);
      if (!mapped.ok) {
        failed += 1;
        errorBuffer.push({ excel_row: processed, reason: mapped.reason, raw: record });
        if (errorBuffer.length >= 500) await flushErrors();
      } else {
        batch.push(mapped.row);
        if (batch.length >= batchSize) await flushBatch();
      }
      if (processed % 5000 === 0) {
        await updateJob(jobId, {
          processed_rows: processed,
          resume_from_row: processed,
          success_rows: success,
          duplicate_rows: duplicates,
          failed_rows: failed,
        });
      }
    };

    if (isCsv) {
      const parser = createReadStream(job.file_path).pipe(
        csvParse({
          columns: true,
          skip_empty_lines: true,
          relax_column_count: true,
          bom: true,
          trim: true,
        }),
      );
      for await (const record of parser) {
        await handleRecord(record as Record<string, string>);
      }
    } else {
      let headerIndex = new Map<string, number>();
      let headerReady = false;
      let rowNum = 0;
      const reader = new ExcelJS.stream.xlsx.WorkbookReader(createReadStream(job.file_path), {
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
            /* skip */
          }
          continue;
        }
        for await (const row of ws) {
          rowNum += 1;
          if (rowNum < headerRow) continue;
          const values = ((row.values as ExcelJS.CellValue[]) ?? []).slice();
          if (!headerReady) {
            headerIndex = new Map();
            for (let i = 1; i < values.length; i += 1) {
              const h = cellText(values[i]).trim();
              if (h && !/^__empty/i.test(h)) headerIndex.set(h, i);
            }
            headerReady = true;
            continue;
          }
          const hasData = values.some((v, i) => i > 0 && cellText(v).trim() !== '');
          if (!hasData) continue;
          const record: Record<string, string> = {};
          for (const [h, idx] of headerIndex) record[h] = cellText(values[idx]);

          if (importMode === 'segment_matrix') {
            processed += 1;
            if (processed <= resumeFrom) continue;
            for (const brandCol of brandColumns) {
              const num = parseNumber(record[brandCol] ?? '');
              if (num == null || num <= 0) continue;
              const mapped = mapSegmentRow(mapping, record, brandCol, num);
              if (!mapped) {
                failed += 1;
                errorBuffer.push({
                  excel_row: processed,
                  reason: 'Missing depot/outlet on segment row',
                  raw: record,
                });
                continue;
              }
              batch.push(mapped);
              if (batch.length >= batchSize) await flushBatch();
            }
            if (processed % 5000 === 0) {
              await updateJob(jobId, {
                processed_rows: processed,
                resume_from_row: processed,
                success_rows: success,
                duplicate_rows: duplicates,
                failed_rows: failed,
              });
            }
            continue;
          }

          await handleRecord(record);
        }
        break;
      }
    }

    await flushBatch();
    await flushErrors();

    const status =
      failed > 0 && success > 0 ? 'partially_completed' : failed > 0 && success === 0 ? 'failed' : 'completed';
    await updateJob(jobId, {
      status,
      processed_rows: processed,
      resume_from_row: processed,
      success_rows: success,
      duplicate_rows: duplicates,
      failed_rows: failed,
      products_created: productsCreated,
      products_skipped: productsSkipped,
      completed_at: new Date(),
    });
  } catch (err) {
    await updateJob(jobId, {
      status: 'failed',
      processed_rows: processed,
      resume_from_row: processed,
      success_rows: success,
      duplicate_rows: duplicates,
      failed_rows: failed,
      error_message: err instanceof Error ? err.message : 'Import failed',
      completed_at: new Date(),
    });
  }
}

