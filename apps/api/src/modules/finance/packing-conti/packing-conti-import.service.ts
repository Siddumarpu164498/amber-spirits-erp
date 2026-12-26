import ExcelJS from 'exceljs';
import { isExternalPostgres, query, queryOne, withTransaction, type PoolClient } from '../../../db/pool.js';
import {
  type ContiWorkbookPreview,
  type ParsedContiLine,
  type ParsedProductionLine,
  parseContiWorkbook,
} from './packing-conti-parser.js';
import { persistSourceWorkbookFile, readSourceWorkbookFile } from './packing-conti-workbook-store.js';

export type DuplicatePolicy = 'skip' | 'update' | 'new_version';

export async function createImportPreview(
  buffer: Buffer,
  fileName: string,
  userId: string,
): Promise<{ batchId: string; preview: ContiWorkbookPreview; existingMonths: string[] }> {
  const preview = await parseContiWorkbook(buffer, fileName);
  const existingMonths = await findExistingPeriods(preview);

  const row = await queryOne<{ id: string }>(
    `insert into finance_packing_import_batches (
      original_filename, file_size_bytes, uploaded_by, status, worksheet_count, valid_sheet_count,
      record_count, brand_count, item_count, validation_summary, preview_payload
    ) values ($1, $2, $3, 'preview', $4, $5, $6, $7, $8, $9, $10)
    returning id`,
    [
      fileName,
      buffer.length,
      userId,
      preview.worksheetCount,
      preview.validSheets.length,
      preview.totalRecords,
      preview.totalBrands,
      preview.totalItems,
      JSON.stringify({
        emptySheets: preview.emptySheets,
        duplicateKeys: preview.duplicateKeys,
        formulaAttentionCount: preview.formulaAttentionCount,
        existingMonths,
      }),
      JSON.stringify(preview),
    ],
  );

  const batchId = row!.id;
  persistSourceWorkbookFile(batchId, buffer);
  if (isExternalPostgres) {
    await query(
      `update finance_packing_import_batches set source_workbook = $2 where id = $1`,
      [batchId, buffer],
    ).catch(() => undefined);
  }

  return { batchId, preview, existingMonths };
}

async function findExistingPeriods(preview: ContiWorkbookPreview): Promise<string[]> {
  const periods = new Set<string>();
  for (const sheet of preview.validSheets) {
    if (sheet.reportingMonth && sheet.reportingYear) {
      periods.add(`${sheet.reportingYear}-${String(sheet.reportingMonth).padStart(2, '0')}`);
    }
  }
  if (periods.size === 0) return [];
  const rows = await query<{ y: number; m: number }>(
    `select distinct reporting_year as y, reporting_month as m
       from finance_packing_conti_lines
      where is_current and deleted_at is null`,
  );
  return rows
    .map((r) => `${r.y}-${String(r.m).padStart(2, '0')}`)
    .filter((p) => periods.has(p));
}

export async function confirmImport(
  batchId: string,
  userId: string,
  options: { sheetNames: string[]; duplicatePolicy: DuplicatePolicy },
): Promise<{ imported: number; skipped: number; updated: number; versioned: number }> {
  return withTransaction(async (client) => {
    const batch = await queryOne<{ preview_payload: ContiWorkbookPreview; status: string }>(
      `select preview_payload, status from finance_packing_import_batches where id = $1 for update`,
      [batchId],
      client,
    );
    if (!batch) throw new Error('Import batch not found');
    if (batch.status !== 'preview') throw new Error('This import was already processed or cancelled');

    const rawPreview = batch.preview_payload;
    const preview = (typeof rawPreview === 'string' ? JSON.parse(rawPreview) : rawPreview) as ContiWorkbookPreview;
    const selected = new Set(options.sheetNames);
    const lines = preview.validSheets
      .filter((s) => selected.has(s.sheetName))
      .flatMap((s) => s.lines)
      .filter((l) => l.reportingMonth >= 1 && l.reportingMonth <= 12);

    let imported = 0;
    let skipped = 0;
    let updated = 0;
    let versioned = 0;

    const productionLines = preview.validSheets
      .filter((s) => selected.has(s.sheetName))
      .flatMap((s) => s.productionLines ?? []);

    for (const line of lines) {
      const result = await upsertLine(client, batchId, userId, line, options.duplicatePolicy);
      if (result === 'insert') imported += 1;
      else if (result === 'skip') skipped += 1;
      else if (result === 'update') updated += 1;
      else if (result === 'version') versioned += 1;
    }

    const prodPeriods = new Set(productionLines.map((l) => `${l.reportingYear}-${l.reportingMonth}`));
    for (const key of prodPeriods) {
      const [y, m] = key.split('-').map(Number);
      await query(
        `update finance_packing_production_entries set is_current = false, updated_at = now()
          where is_current and reporting_year = $1 and reporting_month = $2`,
        [y, m],
        client,
      );
    }

    for (const pl of productionLines) {
      await insertProductionLine(client, batchId, userId, pl);
    }

    await query(
      `update finance_packing_import_batches
          set status = 'committed', duplicate_policy = $2, committed_at = now(), preview_payload = null,
              record_count = $3, updated_at = now()
        where id = $1`,
      [batchId, options.duplicatePolicy, imported + updated + versioned],
      client,
    );

    return { imported, skipped, updated, versioned };
  });
}

async function upsertLine(
  client: PoolClient,
  batchId: string,
  userId: string,
  line: ParsedContiLine,
  policy: DuplicatePolicy,
): Promise<'insert' | 'skip' | 'update' | 'version'> {
  const existing = await queryOne<{ id: string }>(
    `select id from finance_packing_conti_lines
      where is_current and deleted_at is null
        and reporting_year = $1 and reporting_month = $2
        and lower(brand_name) = lower($3) and lower(item_name) = lower($4)
      limit 1`,
    [line.reportingYear, line.reportingMonth, line.brandName, line.itemName],
    client,
  );

  if (!existing) {
    await insertLine(client, batchId, userId, line);
    return 'insert';
  }

  if (policy === 'skip') return 'skip';

  if (policy === 'new_version') {
    await query(
      `update finance_packing_conti_lines
          set is_current = false, superseded_at = now(), updated_at = now()
        where id = $1`,
      [existing.id],
      client,
    );
    await insertLine(client, batchId, userId, line);
    return 'version';
  }

  await query(
    `update finance_packing_conti_lines set
      batch_id = $2,
      sheet_name = $3,
      opening_balance = $4, receipts = $5, production_cases = $6, consumption = $7,
      wastage = $8, wastage_pct = $9, other_unit = $10, total_utilized = $11, closing_balance = $12,
      stock_in_cases = $13, remarks = $14, excel_row_number = $15,
      excel_formulas = $16, value_sources = $17, validation_issues = $18,
      row_ord = $19, updated_by = $20, updated_at = now()
     where id = $1`,
    [
      existing.id,
      batchId,
      line.sheetName,
      line.opening_balance,
      line.receipts,
      line.production_cases,
      line.consumption,
      line.wastage,
      line.wastage_pct,
      line.other_unit,
      line.total_utilized,
      line.closing_balance,
      line.stock_in_cases,
      line.remarks,
      line.excelRowNumber,
      JSON.stringify(line.excel_formulas),
      JSON.stringify(line.value_sources),
      JSON.stringify(line.validation_issues),
      line.rowOrd,
      userId,
    ],
    client,
  );
  return 'update';
}

async function insertLine(client: PoolClient, batchId: string, userId: string, line: ParsedContiLine) {
  await query(
    `insert into finance_packing_conti_lines (
      batch_id, reporting_year, reporting_month, sheet_name, brand_name, item_name,
      opening_balance, receipts, production_cases, consumption, wastage, wastage_pct,
      other_unit, total_utilized, closing_balance, stock_in_cases, remarks, excel_row_number,
      excel_formulas, value_sources, validation_issues, row_ord, updated_by
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
    [
      batchId,
      line.reportingYear,
      line.reportingMonth,
      line.sheetName,
      line.brandName,
      line.itemName,
      line.opening_balance,
      line.receipts,
      line.production_cases,
      line.consumption,
      line.wastage,
      line.wastage_pct,
      line.other_unit,
      line.total_utilized,
      line.closing_balance,
      line.stock_in_cases,
      line.remarks,
      line.excelRowNumber,
      JSON.stringify(line.excel_formulas),
      JSON.stringify(line.value_sources),
      JSON.stringify(line.validation_issues),
      line.rowOrd,
      userId,
    ],
    client,
  );
}

async function insertProductionLine(client: PoolClient, batchId: string, userId: string, line: ParsedProductionLine) {
  await query(
    `insert into finance_packing_production_entries (
      batch_id, reporting_year, reporting_month, sheet_name, brand_name,
      opening_balance, production_qty, despatch_qty, closing_balance, excel_row_number,
      excel_formulas, updated_by
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      batchId,
      line.reportingYear,
      line.reportingMonth,
      line.sheetName,
      line.brandName,
      line.opening_balance,
      line.production_qty,
      line.despatch_qty,
      line.closing_balance,
      line.excelRowNumber,
      JSON.stringify(line.excel_formulas),
      userId,
    ],
    client,
  );
}

export async function listAvailableMonths() {
  return query<{ reporting_year: number; reporting_month: number; sheet_name: string; record_count: number }>(
    `select reporting_year, reporting_month, max(sheet_name) as sheet_name, count(*)::int as record_count
       from finance_packing_conti_lines
      where is_current and deleted_at is null
      group by reporting_year, reporting_month
      order by reporting_year desc, reporting_month desc`,
  );
}

export async function monthSummary(year: number, month: number) {
  return queryOne<{
    total_brands: number;
    total_items: number;
    total_receipts: number;
    total_consumption: number;
    total_wastage: number;
    total_closing: number;
  }>(
    `select
      count(distinct nullif(lower(brand_name), ''))::int as total_brands,
      count(distinct lower(item_name))::int as total_items,
      coalesce(sum(receipts), 0)::float as total_receipts,
      coalesce(sum(consumption), 0)::float as total_consumption,
      coalesce(sum(wastage), 0)::float as total_wastage,
      coalesce(sum(closing_balance), 0)::float as total_closing
     from finance_packing_conti_lines
    where is_current and deleted_at is null and reporting_year = $1 and reporting_month = $2`,
    [year, month],
  );
}

export async function getLatestSourceWorkbook(): Promise<{ filename: string; buffer: Buffer } | null> {
  const row = await queryOne<{ id: string; original_filename: string; source_workbook: Buffer | null }>(
    `select id, original_filename, source_workbook from finance_packing_import_batches
      where status = 'committed'
      order by committed_at desc nulls last limit 1`,
  );
  if (!row) return null;
  const fromFile = readSourceWorkbookFile(row.id);
  const buffer = fromFile ?? (row.source_workbook ? Buffer.from(row.source_workbook) : null);
  if (!buffer?.length) return null;
  return { filename: row.original_filename, buffer };
}

export async function listLines(filters: {
  year?: number;
  month?: number;
  brand?: string;
  q?: string;
  limit: number;
  offset: number;
}) {
  const clauses = ['l.is_current', 'l.deleted_at is null'];
  const params: unknown[] = [];
  const add = (sql: string, val: unknown) => {
    params.push(val);
    clauses.push(sql.replace('$i', `$${params.length}`));
  };
  if (filters.year) add('l.reporting_year = $i', filters.year);
  if (filters.month) add('l.reporting_month = $i', filters.month);
  if (filters.brand?.trim()) add('lower(l.brand_name) = lower($i)', filters.brand.trim());
  if (filters.q?.trim()) {
    params.push(`%${filters.q.trim().toLowerCase()}%`);
    clauses.push(`(lower(l.item_name) like $${params.length} or lower(l.brand_name) like $${params.length})`);
  }

  const where = clauses.join(' and ');
  const countRow = await queryOne<{ count: number }>(
    `select count(*)::int as count from finance_packing_conti_lines l where ${where}`,
    params,
  );
  params.push(filters.limit, filters.offset);
  const rows = await query(
    `select l.*, b.original_filename, b.uploaded_at as batch_uploaded_at
       from finance_packing_conti_lines l
       join finance_packing_import_batches b on b.id = l.batch_id
      where ${where}
      order by l.reporting_year desc, l.reporting_month desc, l.brand_name, l.row_ord
      limit $${params.length - 1} offset $${params.length}`,
    params,
  );
  return { rows, total: countRow?.count ?? 0 };
}

export async function listProductionLines(filters: { year?: number; month?: number }) {
  const clauses = ['is_current'];
  const params: unknown[] = [];
  if (filters.year) {
    params.push(filters.year);
    clauses.push(`reporting_year = $${params.length}`);
  }
  if (filters.month) {
    params.push(filters.month);
    clauses.push(`reporting_month = $${params.length}`);
  }
  const where = clauses.join(' and ');
  return query(
    `select * from finance_packing_production_entries where ${where} order by brand_name, excel_row_number nulls last`,
    params,
  );
}

export async function listImportHistory(limit: number, offset: number) {
  const total = await queryOne<{ count: number }>(
    `select count(*)::int as count from finance_packing_import_batches where status = 'committed'`,
  );
  const rows = await query(
    `select b.*, u.full_name as uploaded_by_name
       from finance_packing_import_batches b
       left join users u on u.id = b.uploaded_by
      where b.status = 'committed'
      order by b.committed_at desc nulls last, b.uploaded_at desc
      limit $1 offset $2`,
    [limit, offset],
  );
  return { rows, total: total?.count ?? 0 };
}

export async function buildExportWorkbook(filters: {
  year?: number;
  month?: number;
  brand?: string;
  ids?: string[];
}): Promise<Buffer> {
  const { rows } = await listLinesForExport(filters);
  const wb = new ExcelJS.Workbook();
  const bySheet = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = `${row.reporting_year}-${String(row.reporting_month).padStart(2, '0')}`;
    if (!bySheet.has(key)) bySheet.set(key, []);
    bySheet.get(key)!.push(row);
  }

  for (const [period, sheetRows] of bySheet.entries()) {
    const ws = wb.addWorksheet(period.slice(0, 31));
    const [y, m] = period.split('-');
    ws.addRow([`Raw & Packing Material Report — ${period}`]);
    ws.addRow([]);
    ws.addRow([
      'Brand Name',
      'Item Name',
      'Opening Balance',
      'Receipts',
      'Production in Cases',
      'Consumption',
      'Wastage',
      'Wastage %',
      'Other Unit',
      'Total Utilized',
      'Closing Balance',
    ]);
    const header = ws.lastRow!;
    header.font = { bold: true };
    header.eachCell((c) => {
      c.border = { bottom: { style: 'thin' } };
    });
    ws.views = [{ state: 'frozen', ySplit: 3 }];
    for (const r of sheetRows) {
      ws.addRow([
        r.brand_name,
        r.item_name,
        r.opening_balance,
        r.receipts,
        r.production_cases,
        r.consumption,
        r.wastage,
        r.wastage_pct,
        r.other_unit,
        r.total_utilized,
        r.closing_balance,
      ]);
    }
    ws.columns.forEach((col) => {
      col.width = 16;
    });
    ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: 11 } };
    void y;
    void m;
  }

  if (bySheet.size === 0) {
    const ws = wb.addWorksheet('No data');
    ws.addRow(['No records match the export filters.']);
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

async function listLinesForExport(filters: { year?: number; month?: number; brand?: string; ids?: string[] }) {
  if (filters.ids?.length) {
    const rows = await query(
      `select * from finance_packing_conti_lines
        where id = any($1::uuid[]) and deleted_at is null
        order by reporting_year, reporting_month, brand_name, row_ord`,
      [filters.ids],
    );
    return { rows };
  }
  const result = await listLines({
    year: filters.year,
    month: filters.month,
    brand: filters.brand,
    limit: 50_000,
    offset: 0,
  });
  return { rows: result.rows };
}

export async function updateLine(
  id: string,
  userId: string,
  patch: Partial<
    Pick<
      ParsedContiLine,
      | 'opening_balance'
      | 'receipts'
      | 'production_cases'
      | 'consumption'
      | 'wastage'
      | 'wastage_pct'
      | 'other_unit'
      | 'total_utilized'
      | 'closing_balance'
      | 'stock_in_cases'
      | 'remarks'
    >
  >,
) {
  await query(
    `update finance_packing_conti_lines set
      opening_balance = coalesce($2, opening_balance),
      receipts = coalesce($3, receipts),
      production_cases = coalesce($4, production_cases),
      consumption = coalesce($5, consumption),
      wastage = coalesce($6, wastage),
      wastage_pct = coalesce($7, wastage_pct),
      other_unit = coalesce($8, other_unit),
      total_utilized = coalesce($9, total_utilized),
      closing_balance = coalesce($10, closing_balance),
      stock_in_cases = coalesce($11, stock_in_cases),
      remarks = coalesce($12, remarks),
      updated_by = $13, updated_at = now()
     where id = $1 and deleted_at is null and is_current`,
    [
      id,
      patch.opening_balance ?? null,
      patch.receipts ?? null,
      patch.production_cases ?? null,
      patch.consumption ?? null,
      patch.wastage ?? null,
      patch.wastage_pct ?? null,
      patch.other_unit ?? null,
      patch.total_utilized ?? null,
      patch.closing_balance ?? null,
      patch.stock_in_cases ?? null,
      patch.remarks ?? null,
      userId,
    ],
  );
}

export async function softDeleteLine(id: string, userId: string) {
  await query(
    `update finance_packing_conti_lines
        set deleted_at = now(), deleted_by = $2, is_current = false, updated_at = now()
      where id = $1 and deleted_at is null`,
    [id, userId],
  );
}
