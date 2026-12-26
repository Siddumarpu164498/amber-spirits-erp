import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import { query, queryOne, withTransaction, type Queryable } from '../../../db/pool.js';
import { AppError, badRequest, conflict, notFound, validationError } from '../../../lib/errors.js';
import { pagedQuery } from '../../../lib/paging.js';
import { readDocument, removeObject, uploadSpreadsheet } from '../../../services/storage.service.js';
import {
  businessKey,
  coerceField,
  convertSheet,
  fillDerivedValue,
  MAX_IMPORT_ROWS,
  previewSheet,
  readWorkbook,
  recordFingerprint,
  type FieldValue,
  type ParsedWorkbook,
  type SheetConversion,
  type SheetSelection,
} from './stock-working.parser.js';
import type { ReportDefinition, ReportField } from './stock-working.reports.js';

const SQL_TYPES: Record<ReportField['type'], string> = { text: 'text', number: 'numeric', integer: 'int', date: 'date' };
const SORTABLE_META = ['created_at', 'updated_at', 'row_order'];
const INSERT_CHUNK = 1000;
const EXPORT_LIMIT = 250_000;
const MAX_EXTRA_EXPORT_COLUMNS = 500;

const fieldKeys = (report: ReportDefinition) => report.fields.map((field) => field.key);

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

export interface ListFilters {
  search?: string;
  from?: string;
  to?: string;
  party?: string;
  brand?: string;
  sheet?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
}

const likeTerm = (term: string) => `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

function buildWhere(report: ReportDefinition, filters: ListFilters) {
  const clauses = ['r.deleted_at is null'];
  const params: unknown[] = [];
  const add = (sql: (n: number) => string, value: unknown) => {
    params.push(value);
    clauses.push(sql(params.length));
  };
  if (filters.search) {
    const searchable = report.fields.filter((field) => field.searchable).map((field) => field.key);
    add((n) => `(${searchable.map((key) => `r.${key} ilike $${n}`).join(' or ')} or cast(r.s_no as text) = $${n + 1})`, likeTerm(filters.search));
    params.push(filters.search.trim());
  }
  if (filters.from) add((n) => `r.${report.dateField} >= $${n}::date`, filters.from);
  if (filters.to) add((n) => `r.${report.dateField} <= $${n}::date`, filters.to);
  if (filters.party && report.partyField) add((n) => `lower(r.${report.partyField}) = lower($${n})`, filters.party);
  if (filters.brand && report.brandField) add((n) => `lower(r.${report.brandField}) = lower($${n})`, filters.brand);
  if (filters.sheet && report.sheetField) add((n) => `lower(r.${report.sheetField}) = lower($${n})`, filters.sheet);
  return { where: `where ${clauses.join(' and ')}`, params };
}

function buildOrder(report: ReportDefinition, filters: ListFilters) {
  const dir = filters.dir === 'desc' ? 'desc' : 'asc';
  const field = report.fields.find((candidate) => candidate.key === filters.sort);
  if (field) {
    const column = field.type === 'text' ? `lower(r.${field.key})` : `r.${field.key}`;
    return `${column} ${dir} nulls last, r.row_order asc, r.id`;
  }
  if (filters.sort && SORTABLE_META.includes(filters.sort)) return `r.${filters.sort} ${dir}, r.id`;
  return 'r.row_order asc, r.id';
}

const recordSelect = (report: ReportDefinition) =>
  `r.id, ${fieldKeys(report).map((key) => `r.${key}`).join(', ')}, r.extra, r.source, r.source_filename, r.source_sheet,
   r.source_row, r.import_id, r.created_at, r.updated_at, u.full_name as updated_by_name`;

const recordFrom = (report: ReportDefinition, where: string) =>
  `from ${report.table} r left join users u on u.id = coalesce(r.updated_by, r.created_by) ${where}`;

export async function listRecords(report: ReportDefinition, filters: ListFilters, page: number, pageSize: number) {
  const { where, params } = buildWhere(report, filters);
  const [result, summary, overall, lastImport] = await Promise.all([
    pagedQuery({ select: recordSelect(report), from: recordFrom(report, where), orderBy: buildOrder(report, filters), params, page, pageSize }),
    queryOne<{ total_records: number; total_value: number }>(
      `select count(*)::bigint as total_records, coalesce(sum(r.${report.valueField}), 0) as total_value from ${report.table} r ${where}`,
      params,
    ),
    queryOne<{ count: number }>(`select count(*)::bigint as count from ${report.table} where deleted_at is null`),
    queryOne(
      `select i.id, i.original_filename, i.committed_at, i.inserted_count, i.updated_count, u.full_name as uploaded_by_name
         from finance_stock_working_imports i left join users u on u.id = i.uploaded_by
        where i.report_key = $1 and i.status = 'committed' order by i.committed_at desc limit 1`,
      [report.key],
    ),
  ]);
  return {
    ...result,
    summary: {
      total_records: Number(summary?.total_records ?? 0),
      total_value: Number(summary?.total_value ?? 0),
      all_records: Number(overall?.count ?? 0),
      last_import: lastImport,
    },
  };
}

export async function listFacets(report: ReportDefinition) {
  const distinct = (column: string | null) =>
    column
      ? query<{ value: string }>(
          `select min(${column}) as value from ${report.table}
            where deleted_at is null and ${column} is not null and ${column} <> ''
            group by lower(${column}) order by lower(min(${column})) limit 5000`,
        ).then((rows) => rows.map((row) => row.value))
      : Promise.resolve([] as string[]);
  const [parties, brands, sheets, range] = await Promise.all([
    distinct(report.partyField),
    distinct(report.brandField),
    distinct(report.sheetField),
    queryOne<{ min: string | null; max: string | null }>(
      `select min(${report.dateField}) as min, max(${report.dateField}) as max from ${report.table} where deleted_at is null`,
    ),
  ]);
  return { parties, brands, sheets, date_range: { min: range?.min ?? null, max: range?.max ?? null } };
}

// ---------------------------------------------------------------------------
// Saving grid edits
// ---------------------------------------------------------------------------

export interface SaveInput {
  upserts: { key: string; id?: string; updated_at?: string | null; values: Record<string, unknown> }[];
  deletes: { id: string; updated_at?: string | null }[];
}

function validateValues(report: ReportDefinition, raw: Record<string, unknown>, errorPrefix: string, errors: Record<string, string>) {
  const values: Record<string, FieldValue> = {};
  for (const field of report.fields) {
    const input = raw[field.key];
    const cell = input === undefined || input === null ? null : typeof input === 'number' || typeof input === 'string' ? input : String(input);
    const { value, error } = coerceField(field, cell);
    if (error) errors[`${errorPrefix}.${field.key}`] = error;
    values[field.key] = value;
  }
  fillDerivedValue(report, values);
  for (const field of report.fields) {
    const errorKey = `${errorPrefix}.${field.key}`;
    if (field.required && values[field.key] === null && !errors[errorKey]) errors[errorKey] = `${field.label} is required`;
  }
  return values;
}

async function nextNumbers(report: ReportDefinition, client: Queryable) {
  const row = await queryOne<{ max_order: number; max_sno: number }>(
    `select coalesce(max(row_order), 0)::bigint as max_order, coalesce(max(s_no), 0)::int as max_sno from ${report.table} where deleted_at is null`,
    [],
    client,
  );
  return { order: Number(row?.max_order ?? 0), sno: Number(row?.max_sno ?? 0) };
}

const sameInstant = 'date_trunc(\'milliseconds\', updated_at) = date_trunc(\'milliseconds\', $2::timestamptz)';

export async function saveRecords(report: ReportDefinition, input: SaveInput, userId: string) {
  const errors: Record<string, string> = {};
  const prepared = input.upserts.map((row) => ({ ...row, values: validateValues(report, row.values, row.key, errors) }));
  if (Object.keys(errors).length) throw validationError(errors);

  const keys = fieldKeys(report);
  return withTransaction(async (client) => {
    let deleted = 0;
    for (const row of input.deletes) {
      const result = await query(
        `update ${report.table} set deleted_at = now(), deleted_by = $3
          where id = $1 and deleted_at is null and ($2::timestamptz is null or ${sameInstant}) returning id`,
        [row.id, row.updated_at ?? null, userId],
        client,
      );
      if (result.length === 0) await assertUnchanged(report, row.id, client);
      deleted += result.length;
    }

    let updated = 0;
    for (const row of prepared.filter((candidate) => candidate.id)) {
      const assignments = keys.map((key, i) => `${key} = $${i + 4}`).join(', ');
      const result = await query(
        `update ${report.table} set ${assignments}, fingerprint = $3, updated_by = $${keys.length + 4}
          where id = $1 and deleted_at is null and ($2::timestamptz is null or ${sameInstant}) returning id`,
        [row.id, row.updated_at ?? null, recordFingerprint(report, row.values), ...keys.map((key) => row.values[key]), userId],
        client,
      );
      if (result.length === 0) await assertUnchanged(report, row.id!, client);
      updated += result.length;
    }

    const creates = prepared.filter((candidate) => !candidate.id);
    if (creates.length) {
      const next = await nextNumbers(report, client);
      const rows = creates.map((row, i) => {
        const values = { ...row.values };
        if (values.s_no === null) {
          next.sno += 1;
          values.s_no = next.sno;
        }
        return { ...values, row_order: next.order + i + 1, extra: {}, source: 'manual', fingerprint: recordFingerprint(report, values), created_by: userId, updated_by: userId };
      });
      await insertRows(report, rows, client);
    }
    return { created: creates.length, updated, deleted };
  });
}

async function assertUnchanged(report: ReportDefinition, id: string, client: Queryable) {
  const exists = await queryOne<{ deleted_at: string | null }>(`select deleted_at from ${report.table} where id = $1`, [id], client);
  if (!exists) throw notFound('A record you edited no longer exists. Reload the page.');
  throw conflict('Someone else changed or deleted a record you edited. Reload the page to see the latest data, then re-apply your changes.');
}

async function insertRows(report: ReportDefinition, rows: Record<string, unknown>[], client: Queryable) {
  const columns = [
    ...report.fields.map((field) => ({ name: field.key, type: SQL_TYPES[field.type] })),
    { name: 'row_order', type: 'bigint' }, { name: 'extra', type: 'jsonb' }, { name: 'source', type: 'text' },
    { name: 'import_id', type: 'uuid' }, { name: 'source_filename', type: 'text' }, { name: 'source_sheet', type: 'text' },
    { name: 'source_row', type: 'int' }, { name: 'fingerprint', type: 'text' }, { name: 'created_by', type: 'uuid' },
    { name: 'updated_by', type: 'uuid' },
  ];
  const names = columns.map((column) => column.name).join(', ');
  const definitions = columns.map((column) => `${column.name} ${column.type}`).join(', ');
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    await query(
      `insert into ${report.table} (${names}) select ${names} from jsonb_to_recordset($1::jsonb) as x(${definitions})`,
      [JSON.stringify(rows.slice(i, i + INSERT_CHUNK))],
      client,
    );
  }
}

// ---------------------------------------------------------------------------
// Excel import: preview → analyse (live, while mapping) → commit
// ---------------------------------------------------------------------------

/** Parsed workbooks of open previews, so re-mapping does not re-read a large file each time. */
const workbookCache = new Map<string, { workbook: ParsedWorkbook; at: number }>();
const CACHE_TTL_MS = 30 * 60_000;
const CACHE_SIZE = 6;

function cacheWorkbook(id: string, workbook: ParsedWorkbook) {
  const now = Date.now();
  for (const [key, entry] of workbookCache) if (now - entry.at > CACHE_TTL_MS) workbookCache.delete(key);
  while (workbookCache.size >= CACHE_SIZE) workbookCache.delete(workbookCache.keys().next().value!);
  workbookCache.set(id, { workbook, at: now });
}

const isSpreadsheet = (buffer: Buffer) =>
  (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) ||
  (buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0);

interface ImportRow {
  id: string;
  report_key: string;
  original_filename: string;
  file_sha256: string;
  file_object_path: string | null;
  status: string;
}

async function duplicateOf(report: ReportDefinition, sha256: string) {
  return queryOne<{ id: string; original_filename: string; committed_at: string; uploaded_by_name: string | null }>(
    `select i.id, i.original_filename, i.committed_at, u.full_name as uploaded_by_name
       from finance_stock_working_imports i left join users u on u.id = i.uploaded_by
      where i.report_key = $1 and i.file_sha256 = $2 and i.status = 'committed'
      order by i.committed_at desc limit 1`,
    [report.key, sha256],
  );
}

async function discardStalePreviews() {
  const stale = await query<{ id: string; file_object_path: string | null }>(
    `update finance_stock_working_imports set status = 'cancelled'
      where status = 'preview' and uploaded_at < now() - interval '1 day' returning id, file_object_path`,
  );
  for (const row of stale) {
    workbookCache.delete(row.id);
    if (row.file_object_path) await removeObject(row.file_object_path).catch(() => undefined);
  }
}

export async function createPreview(
  report: ReportDefinition,
  file: { buffer: Buffer; originalname: string; mimetype: string },
  userId: string,
) {
  if (!isSpreadsheet(file.buffer)) throw badRequest('This is not an Excel workbook. Upload a .xlsx or .xls file.');
  const workbook = readWorkbook(file.buffer);
  const totalRows = workbook.sheets.reduce((sum, sheet) => sum + sheet.rows.length, 0);
  if (totalRows > MAX_IMPORT_ROWS) {
    throw badRequest(`The workbook has ${totalRows.toLocaleString('en-IN')} rows; one upload can hold up to ${MAX_IMPORT_ROWS.toLocaleString('en-IN')}. Split the file and upload it in parts.`);
  }
  await discardStalePreviews().catch(() => undefined);

  const sha256 = createHash('sha256').update(file.buffer).digest('hex');
  const sheets = workbook.sheets.map((sheet) => previewSheet(report, sheet));
  const stored = await uploadSpreadsheet('stock-working', file);
  const row = await queryOne<{ id: string; uploaded_at: string }>(
    `insert into finance_stock_working_imports (report_key, original_filename, file_size_bytes, file_sha256, file_object_path, sheet_summary, uploaded_by)
     values ($1, $2, $3, $4, $5, $6, $7) returning id, uploaded_at`,
    [
      report.key, file.originalname, file.buffer.length, sha256, stored.path,
      JSON.stringify(sheets.map(({ index, name, headerRow, dataRowCount, recognised, empty }) => ({ index, name, headerRow, dataRowCount, recognised, empty }))),
      userId,
    ],
  );
  cacheWorkbook(row!.id, workbook);
  const [duplicate, existing] = await Promise.all([
    duplicateOf(report, sha256),
    queryOne<{ count: number }>(`select count(*)::bigint as count from ${report.table} where deleted_at is null`),
  ]);
  return {
    importId: row!.id,
    filename: file.originalname,
    fileSize: file.buffer.length,
    uploadedAt: row!.uploaded_at,
    sheets,
    duplicateOf: duplicate,
    existingRecords: Number(existing?.count ?? 0),
  };
}

async function openImport(report: ReportDefinition, id: string): Promise<{ row: ImportRow; workbook: ParsedWorkbook }> {
  const row = await queryOne<ImportRow>(`select * from finance_stock_working_imports where id = $1 and report_key = $2`, [id, report.key]);
  if (!row) throw notFound('Upload not found');
  if (row.status !== 'preview') throw badRequest('This upload has already been imported or cancelled. Upload the file again.');
  const cached = workbookCache.get(id);
  if (cached) {
    cached.at = Date.now();
    return { row, workbook: cached.workbook };
  }
  if (!row.file_object_path) throw badRequest('The uploaded file is no longer available. Upload it again.');
  const file = await readDocument(row.file_object_path);
  const workbook = readWorkbook(file.buffer);
  cacheWorkbook(id, workbook);
  return { row, workbook };
}

export async function sheetPreview(report: ReportDefinition, id: string, sheetIndex: number, headerRow: number) {
  const { workbook } = await openImport(report, id);
  const sheet = workbook.sheets[sheetIndex];
  if (!sheet) throw badRequest('Sheet not found');
  return previewSheet(report, sheet, headerRow);
}

function convertSelections(report: ReportDefinition, workbook: ParsedWorkbook, selections: SheetSelection[]) {
  return selections.map((selection) => {
    const sheet = workbook.sheets[selection.index];
    if (!sheet) throw badRequest(`Sheet ${selection.index + 1} does not exist in this workbook`);
    for (const [key, column] of Object.entries(selection.mapping)) {
      if (!report.fields.some((field) => field.key === key)) throw badRequest(`Unknown column "${key}"`);
      if (column !== null && (column < 0 || column >= Math.max(sheet.width, 1))) throw badRequest(`Column ${column + 1} does not exist in sheet "${sheet.name}"`);
    }
    return convertSheet(report, sheet, selection);
  });
}

async function existingIndex(report: ReportDefinition, client?: Queryable) {
  const rows = await query<Record<string, FieldValue> & { id: string; fingerprint: string }>(
    `select id, fingerprint, ${report.businessKey.join(', ')} from ${report.table} where deleted_at is null`,
    [],
    client,
  );
  const fingerprints = new Set(rows.map((row) => row.fingerprint));
  const byKey = new Map<string, { id: string; fingerprint: string }[]>();
  for (const row of rows) {
    const key = businessKey(report, row);
    if (!key) continue;
    const list = byKey.get(key);
    if (list) list.push(row);
    else byKey.set(key, [row]);
  }
  return { fingerprints, byKey, count: rows.length };
}

/**
 * Pairs file rows with the saved records they update. Each saved record is used once, and never when the
 * file also holds an identical copy of it, so two lines sharing a key cannot overwrite each other.
 */
function updateMatcher(report: ReportDefinition, existing: Awaited<ReturnType<typeof existingIndex>>, fileFingerprints: Set<string>) {
  const available = new Map<string, string[]>();
  return (values: Record<string, FieldValue>): string | undefined => {
    const key = businessKey(report, values);
    if (!key) return undefined;
    let ids = available.get(key);
    if (!ids) {
      ids = (existing.byKey.get(key) ?? []).filter((row) => !fileFingerprints.has(row.fingerprint)).map((row) => row.id);
      available.set(key, ids);
    }
    return ids.shift();
  };
}

const PROBLEM_LIMIT = 200;
const SAMPLE_LIMIT = 8;

export async function analyseImport(report: ReportDefinition, id: string, selections: SheetSelection[]) {
  const { workbook } = await openImport(report, id);
  const conversions = convertSelections(report, workbook, selections);
  const existing = await existingIndex(report);
  const fileFingerprints = new Set(conversions.flatMap((conversion) => conversion.records.map((record) => recordFingerprint(report, record.values))));
  const matchExisting = updateMatcher(report, existing, fileFingerprints);
  const seen = new Set<string>();
  const sheets = conversions.map((conversion) => {
    let duplicates = 0;
    let repeated = 0;
    let matching = 0;
    for (const record of conversion.records) {
      const fingerprint = recordFingerprint(report, record.values);
      if (existing.fingerprints.has(fingerprint)) duplicates += 1;
      if (seen.has(fingerprint)) repeated += 1;
      seen.add(fingerprint);
      if (!existing.fingerprints.has(fingerprint) && matchExisting(record.values)) matching += 1;
    }
    return {
      index: conversion.index,
      name: conversion.name,
      records: conversion.records.length,
      invalid: conversion.invalid.length,
      blankRows: conversion.blankRows,
      summaryRows: conversion.summaryRows,
      headingRows: conversion.headingRows,
      duplicates,
      repeatedInFile: repeated,
      matchingExisting: matching,
      sample: conversion.records.slice(0, SAMPLE_LIMIT).map((record) => ({ ...record.values, _row: record.sourceRow, _extra: record.extra })),
      problems: conversion.invalid.slice(0, PROBLEM_LIMIT),
    };
  });
  const sum = (key: 'records' | 'invalid' | 'duplicates' | 'matchingExisting' | 'summaryRows' | 'blankRows' | 'repeatedInFile') =>
    sheets.reduce((total, sheet) => total + sheet[key], 0);
  return {
    sheets,
    totals: {
      records: sum('records'),
      invalid: sum('invalid'),
      duplicates: sum('duplicates'),
      matchingExisting: sum('matchingExisting'),
      summaryRows: sum('summaryRows'),
      blankRows: sum('blankRows'),
      repeatedInFile: sum('repeatedInFile'),
    },
    existingRecords: existing.count,
  };
}

export type ImportMode = 'append' | 'update' | 'replace';

export interface CommitInput {
  sheets: SheetSelection[];
  mode: ImportMode;
  confirmDuplicateFile?: boolean;
  confirmOverwrite?: boolean;
}

export async function commitImport(report: ReportDefinition, id: string, input: CommitInput, userId: string) {
  const { row, workbook } = await openImport(report, id);
  const duplicate = await duplicateOf(report, row.file_sha256);
  if (duplicate && !input.confirmDuplicateFile) {
    throw new AppError(409, `This exact file was already imported (${duplicate.original_filename}). Confirm to import it again.`, 'DUPLICATE_FILE', duplicate);
  }
  if (input.mode !== 'append' && !input.confirmOverwrite) {
    throw new AppError(409, 'Updating or replacing saved records needs your confirmation.', 'CONFIRM_OVERWRITE');
  }
  const conversions: SheetConversion[] = convertSelections(report, workbook, input.sheets);
  const records = conversions.flatMap((conversion) => conversion.records);
  const invalid = conversions.reduce((total, conversion) => total + conversion.invalid.length, 0);
  if (records.length === 0) throw badRequest('No valid rows to import. Check the column mapping and the rows listed with problems.');

  const stats = await withTransaction(async (client) => {
    const locked = await queryOne(`select id from finance_stock_working_imports where id = $1 and status = 'preview' for update`, [id], client);
    if (!locked) throw badRequest('This upload has already been imported.');

    let replaced = 0;
    if (input.mode === 'replace') {
      const removed = await query(
        `update ${report.table} set deleted_at = now(), deleted_by = $1 where deleted_at is null returning id`,
        [userId],
        client,
      );
      replaced = removed.length;
    }
    const existing = await existingIndex(report, client);
    const matchExisting = updateMatcher(report, existing, new Set(records.map((record) => recordFingerprint(report, record.values))));
    const next = await nextNumbers(report, client);
    const sheetSerial = new Map<string, number>();
    const inserts: Record<string, unknown>[] = [];
    const updates: Record<string, unknown>[] = [];
    let duplicates = 0;

    for (const record of records) {
      const values = { ...record.values };
      const fingerprint = recordFingerprint(report, values);
      if (input.mode !== 'replace' && existing.fingerprints.has(fingerprint)) {
        duplicates += 1;
        continue;
      }
      const matchId = input.mode === 'update' ? matchExisting(values) : undefined;
      if (matchId) {
        updates.push({ id: matchId, ...values, extra: record.extra, fingerprint, import_id: id, source_filename: row.original_filename, source_sheet: record.sourceSheet, source_row: record.sourceRow });
        continue;
      }
      if (values.s_no === null) {
        if (report.sheetField) {
          const serial = (sheetSerial.get(record.sourceSheet) ?? 0) + 1;
          sheetSerial.set(record.sourceSheet, serial);
          values.s_no = serial;
        } else {
          next.sno += 1;
          values.s_no = next.sno;
        }
      }
      next.order += 1;
      inserts.push({
        ...values, row_order: next.order, extra: record.extra, source: 'upload', import_id: id,
        source_filename: row.original_filename, source_sheet: record.sourceSheet, source_row: record.sourceRow,
        fingerprint, created_by: userId, updated_by: userId,
      });
    }

    await insertRows(report, inserts, client);
    if (updates.length) await applyImportUpdates(report, updates, userId, client);

    await query(
      `update finance_stock_working_imports
          set status = 'committed', committed_at = now(), import_mode = $2, column_mapping = $3,
              inserted_count = $4, updated_count = $5, duplicate_count = $6, invalid_count = $7, replaced_count = $8
        where id = $1`,
      [id, input.mode, JSON.stringify(input.sheets), inserts.length, updates.length, duplicates, invalid, replaced],
      client,
    );
    return { inserted: inserts.length, updated: updates.length, duplicates, invalid, replaced };
  });
  workbookCache.delete(id);
  return { ...stats, filename: row.original_filename, sheets: conversions.length };
}

async function applyImportUpdates(report: ReportDefinition, rows: Record<string, unknown>[], userId: string, client: Queryable) {
  const columns = [
    ...report.fields.map((field) => ({ name: field.key, type: SQL_TYPES[field.type] })),
    { name: 'extra', type: 'jsonb' }, { name: 'fingerprint', type: 'text' }, { name: 'import_id', type: 'uuid' },
    { name: 'source_filename', type: 'text' }, { name: 'source_sheet', type: 'text' }, { name: 'source_row', type: 'int' },
  ];
  const definitions = ['id uuid', ...columns.map((column) => `${column.name} ${column.type}`)].join(', ');
  const assignments = columns.map((column) => `${column.name} = x.${column.name}`).join(', ');
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    await query(
      `update ${report.table} t set ${assignments}, source = 'upload', updated_by = $2
         from jsonb_to_recordset($1::jsonb) as x(${definitions})
        where t.id = x.id and t.deleted_at is null`,
      [JSON.stringify(rows.slice(i, i + INSERT_CHUNK)), userId],
      client,
    );
  }
}

/** Soft-deletes every live record that came from a committed Excel upload. */
export async function deleteImportData(report: ReportDefinition, importId: string, userId: string) {
  const imp = await queryOne<{ id: string; original_filename: string }>(
    `select id, original_filename from finance_stock_working_imports where id = $1 and report_key = $2 and status = 'committed'`,
    [importId, report.key],
  );
  if (!imp) throw notFound('Import not found or already removed');
  const removed = await query<{ id: string }>(
    `update ${report.table} set deleted_at = now(), deleted_by = $2 where import_id = $1 and deleted_at is null returning id`,
    [importId, userId],
  );
  return { deleted: removed.length, filename: imp.original_filename };
}

export async function cancelImport(report: ReportDefinition, id: string) {
  const row = await queryOne<{ file_object_path: string | null }>(
    `update finance_stock_working_imports set status = 'cancelled' where id = $1 and report_key = $2 and status = 'preview' returning file_object_path`,
    [id, report.key],
  );
  workbookCache.delete(id);
  if (row?.file_object_path) await removeObject(row.file_object_path).catch(() => undefined);
  return { cancelled: !!row };
}

export async function listImports(report: ReportDefinition, page: number, pageSize: number) {
  return pagedQuery({
    select: `i.id, i.original_filename, i.file_size_bytes, i.import_mode, i.inserted_count, i.updated_count, i.duplicate_count,
             i.invalid_count, i.replaced_count, i.uploaded_at, i.committed_at, u.full_name as uploaded_by_name,
             (i.file_object_path is not null) as has_file`,
    from: `from finance_stock_working_imports i left join users u on u.id = i.uploaded_by where i.report_key = $1 and i.status = 'committed'`,
    orderBy: 'i.committed_at desc',
    params: [report.key],
    page,
    pageSize,
  });
}

export async function importFile(report: ReportDefinition, id: string) {
  const row = await queryOne<{ original_filename: string; file_object_path: string | null }>(
    `select original_filename, file_object_path from finance_stock_working_imports where id = $1 and report_key = $2 and status = 'committed'`,
    [id, report.key],
  );
  if (!row?.file_object_path) throw notFound('Original file not found');
  const file = await readDocument(row.file_object_path);
  return { filename: row.original_filename, buffer: file.buffer, mimeType: file.mimeType };
}

// ---------------------------------------------------------------------------
// Excel export
// ---------------------------------------------------------------------------

const NUMBER_FORMATS: Record<string, string> = { 2: '#,##0.00', 3: '#,##0.000', 4: '#,##0.00##' };
const THIN = { style: 'thin' as const, color: { argb: 'FF000000' } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };

function describeFilters(report: ReportDefinition, filters: ListFilters) {
  const parts: string[] = [];
  if (filters.search) parts.push(`Search "${filters.search}"`);
  if (filters.from || filters.to) parts.push(`Date ${filters.from ?? '…'} to ${filters.to ?? '…'}`);
  if (filters.party) parts.push(`Party: ${filters.party}`);
  if (filters.brand) parts.push(`Brand: ${filters.brand}`);
  if (filters.sheet) parts.push(`Statement: ${filters.sheet}`);
  return parts.length ? parts.join(' · ') : `All saved records of ${report.title}`;
}

const dateCell = (value: unknown) => {
  if (typeof value !== 'string') return null;
  const [y, m, d] = value.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
};

export async function buildExport(report: ReportDefinition, filters: ListFilters) {
  const { where, params } = buildWhere(report, filters);
  const rows = await query<Record<string, unknown>>(
    `select ${recordSelect(report)} ${recordFrom(report, where)} order by ${buildOrder(report, filters)} limit ${EXPORT_LIMIT}`,
    params,
  );

  const extraKeys: string[] = [];
  const seenExtra = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys((row.extra as Record<string, unknown>) ?? {})) {
      if (!seenExtra.has(key) && extraKeys.length < MAX_EXTRA_EXPORT_COLUMNS) {
        seenExtra.add(key);
        extraKeys.push(key);
      }
    }
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Amber Spirits ERP';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet(report.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31), {
    views: [{ state: 'frozen', ySplit: 4 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  const columnCount = report.fields.length + extraKeys.length;

  sheet.mergeCells(1, 1, 1, columnCount);
  sheet.getCell(1, 1).value = report.title;
  sheet.getCell(1, 1).font = { bold: true, size: 14 };
  sheet.mergeCells(2, 1, 2, columnCount);
  sheet.getCell(2, 1).value = `${describeFilters(report, filters)} · ${rows.length.toLocaleString('en-IN')} records · exported ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`;
  sheet.getCell(2, 1).font = { italic: true, size: 10, color: { argb: 'FF555555' } };

  const header = sheet.getRow(4);
  [...report.fields.map((field) => field.label), ...extraKeys].forEach((label, i) => {
    const cell = header.getCell(i + 1);
    cell.value = label;
    cell.font = { bold: true };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = BORDER;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
  });
  header.height = 22;

  rows.forEach((row, r) => {
    const line = sheet.getRow(5 + r);
    report.fields.forEach((field, c) => {
      const cell = line.getCell(c + 1);
      const value = row[field.key];
      if (field.type === 'date') {
        cell.value = dateCell(value);
        cell.numFmt = 'dd-mm-yyyy';
      } else if (field.type === 'number') {
        cell.value = value === null || value === undefined ? null : Number(value);
        cell.numFmt = NUMBER_FORMATS[field.scale ?? 2] ?? '#,##0.00';
      } else if (field.type === 'integer') {
        cell.value = value === null || value === undefined ? null : Number(value);
      } else {
        cell.value = (value as string | null) ?? null;
      }
      cell.border = BORDER;
    });
    const extra = (row.extra as Record<string, string | number>) ?? {};
    extraKeys.forEach((key, i) => {
      const cell = line.getCell(report.fields.length + i + 1);
      cell.value = extra[key] ?? null;
      cell.border = BORDER;
    });
  });

  const totalRow = sheet.getRow(5 + rows.length);
  const valueIndex = report.fields.findIndex((field) => field.key === report.valueField);
  totalRow.getCell(1).value = 'Total';
  totalRow.getCell(valueIndex + 1).value = rows.reduce((sum, row) => sum + Number(row[report.valueField] ?? 0), 0);
  totalRow.getCell(valueIndex + 1).numFmt = '#,##0.00';
  for (let c = 1; c <= columnCount; c += 1) {
    const cell = totalRow.getCell(c);
    cell.font = { bold: true };
    cell.border = BORDER;
  }

  report.fields.forEach((field, i) => {
    const longest = rows.slice(0, 500).reduce((max, row) => Math.max(max, String(row[field.key] ?? '').length), field.label.length);
    sheet.getColumn(i + 1).width = Math.min(48, Math.max(field.type === 'date' ? 12 : 8, longest + 3));
  });
  extraKeys.forEach((key, i) => {
    sheet.getColumn(report.fields.length + i + 1).width = Math.min(40, Math.max(10, key.length + 3));
  });
  sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: columnCount } };

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return { buffer, count: rows.length };
}
