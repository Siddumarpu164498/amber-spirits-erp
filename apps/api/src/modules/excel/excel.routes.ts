import { createHash } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth } from '../../middleware/auth.js';
import { hasPermission } from '../../services/access.service.js';
import { spreadsheetUpload } from '../../middleware/upload.js';
import { logActivity } from '../../services/activity.service.js';
import { notifyAdminsAndBranch } from '../../services/notification.service.js';
import { uploadSpreadsheet } from '../../services/storage.service.js';
import {
  IMPORT_PERMISSIONS, IMPORT_TYPES, IMPORTERS, propagateGroups, type ImportContext, type ImportOptions, type ImportType, type WorkRow,
} from './excel.importers.js';
import { buildWorkbook, mapRow, readWorkbook, suggestMapping, toStorable } from './excel.parse.js';

const router = Router();
type Auth = ReturnType<typeof getAuth>;

/** A user may import a data type when they may create that data (e.g. customers.create). */
const typeAllowed = (auth: Auth, type: ImportType) => IMPORT_PERMISSIONS[type].every((permission) => hasPermission(auth, permission));

function assertTypeAllowed(auth: Auth, type: ImportType) {
  const missing = IMPORT_PERMISSIONS[type].filter((permission) => !hasPermission(auth, permission));
  if (missing.length) throw forbidden(`Importing ${IMPORTERS[type].label.toLowerCase()} requires the ${missing.join(', ')} permission`);
}

/**
 * Import screens are available from each module's page (Import button next to Export), so access
 * follows the data permission: Excel-module users, or anyone allowed to import at least one type.
 * Each route then checks the specific type with assertTypeAllowed / loadImport.
 */
function requireImportAccess(req: Request, _res: Response, next: NextFunction) {
  const auth = getAuth(req);
  if (hasPermission(auth, 'excel.view') || hasPermission(auth, 'excel.create') || IMPORT_TYPES.some((type) => typeAllowed(auth, type))) {
    next();
    return;
  }
  throw forbidden();
}

/** Field definitions for the column-mapping screen. */
router.get('/types', requireImportAccess, (req, res) => {
  const auth = getAuth(req);
  res.json({
    data: IMPORT_TYPES.map((type) => {
      const importer = IMPORTERS[type];
      return {
        type, label: importer.label, description: importer.description, branch_required: importer.branchRequired,
        supports_update: importer.supportsUpdate, fields: importer.fields,
        allowed: typeAllowed(auth, type),
      };
    }),
  });
});

/** Blank template: header row plus an instructions sheet. No sample business data is included. */
router.get('/templates/:type', requireImportAccess, (req, res) => {
  const type = parse(z.enum(IMPORT_TYPES), req.params.type);
  if (!hasPermission(getAuth(req), 'excel.view')) assertTypeAllowed(getAuth(req), type);
  const importer = IMPORTERS[type];
  const buffer = buildWorkbook([
    { name: importer.label, rows: [importer.fields.map((field) => field.label)] },
    {
      name: 'Instructions',
      rows: [
        ['Column', 'Required', 'Format', 'Notes'],
        ...importer.fields.map((field) => [
          field.label, field.required ? 'Yes' : 'No',
          field.type === 'enum' ? [...new Set(Object.values(field.options ?? {}))].join(' / ') : field.type === 'date' ? 'YYYY-MM-DD or DD/MM/YYYY' : field.type === 'time' ? 'HH:MM' : field.type === 'boolean' ? 'Yes / No' : field.type,
          field.help ?? '',
        ]),
        [],
        [importer.description],
      ],
    },
  ]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${type}-import-template.xlsx"`);
  res.send(buffer);
});

const IMPORT_SELECT = `
  i.id, i.branch_id, i.import_type, i.file_name, i.sheet_name, i.total_rows, i.valid_rows, i.duplicate_rows, i.success_rows,
  i.failed_rows, i.skipped_rows, i.status, i.column_mapping, i.options, i.created_at, i.updated_at, i.completed_at,
  b.name as branch_name, u.full_name as imported_by_name, (i.file_url is not null) as has_file`;
const IMPORT_FROM = `from excel_imports i left join branches b on b.id = i.branch_id left join users u on u.id = i.imported_by`;

router.get('/', requireImportAccess, async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    import_type: z.enum(IMPORT_TYPES).optional(),
    status: z.enum(['previewed', 'validated', 'completed', 'partially_completed', 'failed', 'cancelled']).optional(),
    search: z.string().trim().max(100).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const visibleTypes = hasPermission(auth, 'excel.view') ? null : IMPORT_TYPES.filter((type) => typeAllowed(auth, type));
  const result = await pagedQuery({
    select: IMPORT_SELECT,
    from: `${IMPORT_FROM}
      where ($1::uuid[] is null or i.branch_id = any($1) or (i.branch_id is null and $5::boolean))
        and ($2::text is null or i.import_type = $2) and ($3::text is null or i.status = $3)
        and ($4::text is null or i.file_name ilike '%' || $4 || '%')
        and ($6::text[] is null or i.import_type = any($6))`,
    orderBy: 'i.created_at desc',
    params: [branchIds, filters.import_type ?? null, filters.status ?? null, filters.search || null, auth.isCompanyWide, visibleTypes],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

async function loadImport(auth: Auth, id: string) {
  const row = await queryOne<{
    id: string; branch_id: string | null; import_type: ImportType; status: string; column_mapping: Record<string, string | null>;
    options: ImportOptions & { duplicate_strategy?: 'skip' | 'update' }; file_name: string; imported_by: string | null; total_rows: number;
  }>(`select ${IMPORT_SELECT}, i.imported_by ${IMPORT_FROM} where i.id = $1`, [id]);
  if (!row) throw notFound('Import not found');
  if (row.branch_id) assertBranchAccess(auth, row.branch_id);
  else if (!auth.isCompanyWide) throw forbidden();
  if (!hasPermission(auth, 'excel.view') && !typeAllowed(auth, row.import_type)) throw forbidden();
  return row;
}

const previewSchema = z.object({
  import_type: z.enum(IMPORT_TYPES, 'Choose what the file contains'),
  branch_id: z.preprocess((v) => (v === '' || v === 'all' ? null : v), z.guid().nullable().optional()),
  sheet_name: z.string().trim().max(100).optional(),
});

/** Step 1: upload, parse and store the rows; returns headers, a sample and suggested column mapping. */
router.post('/preview', requireImportAccess, spreadsheetUpload.single('file'), async (req, res) => {
  const auth = getAuth(req);
  if (!req.file) throw badRequest('Choose an Excel file to upload', { file: 'Required' });
  const body = parse(previewSchema, req.body);
  const importer = IMPORTERS[body.import_type];
  assertTypeAllowed(auth, body.import_type);
  if (body.branch_id) assertBranchAccess(auth, body.branch_id);
  else if (importer.branchRequired) throw badRequest(`Choose the branch these ${importer.label.toLowerCase()} belong to`, { branch_id: 'Required' });
  else if (!auth.isCompanyWide) throw forbidden('Only head-office users can import company-wide records');

  const sheet = readWorkbook(req.file.buffer, body.sheet_name);
  const fileHash = createHash('sha256').update(req.file.buffer).digest('hex');
  const previous = await queryOne<{ id: string; created_at: string; status: string; file_name: string }>(
    `select id, created_at, status, file_name from excel_imports
      where file_hash = $1 and import_type = $2 and coalesce(branch_id::text, '') = coalesce($3::text, '') and status in ('completed', 'partially_completed')
      order by created_at desc limit 1`,
    [fileHash, body.import_type, body.branch_id ?? null],
  );

  let filePath: string | null = null;
  try {
    filePath = (await uploadSpreadsheet(`imports/${body.branch_id ?? 'company'}`, req.file)).path;
  } catch (error) {
    // The parsed rows are stored in the database; keeping the original file is best effort.
    console.warn('Could not store the original import file', error instanceof Error ? error.message : error);
  }

  const mapping = suggestMapping(importer.fields, sheet.headers);
  const id = await withTransaction(async (client) => {
    const created = await queryOne<{ id: string }>(
      `insert into excel_imports (branch_id, import_type, file_name, file_url, sheet_name, file_hash, total_rows, column_mapping, status, imported_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'previewed',$9) returning id`,
      [body.branch_id ?? null, body.import_type, req.file!.originalname.slice(0, 200), filePath, sheet.sheetName, fileHash, sheet.rows.length, JSON.stringify(mapping), auth.user.id],
      client,
    );
    const importId = created!.id;
    const chunk = 500;
    for (let start = 0; start < sheet.rows.length; start += chunk) {
      const slice = sheet.rows.slice(start, start + chunk);
      await client.query(
        `insert into excel_import_rows (import_id, row_number, data)
         select $1, n, d from unnest($2::int[], $3::jsonb[]) as t(n, d)`,
        [importId, slice.map((_, index) => start + index + 1), slice.map((row) => JSON.stringify(toStorable(row)))],
      );
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'excel.uploaded', entityType: 'excel_import', entityId: importId, branchId: body.branch_id ?? null,
      details: { type: body.import_type, file: req.file!.originalname, rows: sheet.rows.length },
    }, client);
    return importId;
  });

  res.status(201).json({
    data: {
      id, import_type: body.import_type, sheet_names: sheet.sheetNames, sheet_name: sheet.sheetName, headers: sheet.headers,
      total_rows: sheet.rows.length, sample: sheet.rows.slice(0, 10).map(toStorable), suggested_mapping: mapping,
      fields: importer.fields, supports_update: importer.supportsUpdate,
      previous_import: previous,
    },
  });
});

const validateSchema = z.object({
  column_mapping: z.record(z.string(), z.string().nullable()),
  options: z.object({
    update_stock: z.boolean().optional(),
    receive_and_verify: z.boolean().optional(),
    expense_status: z.enum(['pending', 'approved']).optional(),
  }).default({}),
});

async function buildContext(auth: Auth, imp: Awaited<ReturnType<typeof loadImport>>, options: ImportOptions): Promise<ImportContext> {
  if (options.receive_and_verify && !(auth.permissions.has('purchases.update') && auth.permissions.has('inventory.update'))) {
    throw forbidden('Verifying goods receipts requires purchases.update and inventory.update');
  }
  if (options.expense_status === 'approved' && !auth.permissions.has('expenses.update')) {
    throw forbidden('Importing approved expenses requires the expenses.update permission');
  }
  return { branchId: imp.branch_id, userId: auth.user.id, importId: imp.id, options, auth };
}

/** Maps and checks every stored row. Returns the work rows (with statuses) ready to persist. */
async function evaluate(imp: Awaited<ReturnType<typeof loadImport>>, ctx: ImportContext, mapping: Record<string, string | null>) {
  const importer = IMPORTERS[imp.import_type];
  const stored = await query<{ row_number: number; data: Record<string, unknown> }>(
    `select row_number, data from excel_import_rows where import_id = $1 order by row_number`, [imp.id],
  );
  const rows: WorkRow[] = stored.map((row) => {
    const { values, errors } = mapRow(importer.fields, mapping, row.data);
    return { rowNumber: row.row_number, values, errors, status: errors.length ? 'invalid' : 'valid', meta: {} };
  });
  await importer.check(ctx, rows);
  for (const row of rows) if (row.errors.length && row.status !== 'invalid') row.status = 'invalid';
  propagateGroups(importer, rows);
  return rows;
}

async function persistRowStatuses(client: Parameters<Parameters<typeof withTransaction>[0]>[0], importId: string, rows: { rowNumber: number; status: string; errors: string[]; note?: string | null; entityId?: string | null }[]) {
  const chunk = 1000;
  for (let start = 0; start < rows.length; start += chunk) {
    const slice = rows.slice(start, start + chunk);
    await client.query(
      `update excel_import_rows r set status = t.status, errors = t.errors, entity_id = coalesce(t.entity_id, r.entity_id)
         from unnest($2::int[], $3::text[], $4::jsonb[], $5::text[]) as t(row_number, status, errors, entity_id)
        where r.import_id = $1 and r.row_number = t.row_number`,
      [importId, slice.map((r) => r.rowNumber), slice.map((r) => r.status),
        slice.map((r) => JSON.stringify(r.note ? [...r.errors, r.note] : r.errors)), slice.map((r) => r.entityId ?? null)],
    );
  }
}

/** Step 2: apply the column mapping and validate every row against the database. */
router.post('/:id/validate', requireImportAccess, async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(validateSchema, req.body);
  const imp = await loadImport(auth, id);
  if (!['previewed', 'validated'].includes(imp.status)) throw conflict(`This import is already ${imp.status.replace('_', ' ')}`);
  assertTypeAllowed(auth, imp.import_type);
  const importer = IMPORTERS[imp.import_type];
  const headers = Object.values(body.column_mapping).filter(Boolean);
  if (new Set(headers).size !== headers.length) throw badRequest('Each spreadsheet column can only be mapped to one field');
  const missing = importer.fields.filter((field) => field.required && !body.column_mapping[field.key]);
  if (missing.length) throw badRequest(`Map a column for: ${missing.map((field) => field.label).join(', ')}`);
  if (imp.import_type === 'sales' || imp.import_type === 'stock' || imp.import_type === 'purchases') {
    if (!body.column_mapping.sku && !body.column_mapping.barcode) throw badRequest('Map the SKU or the Barcode column');
  }
  const mapping = Object.fromEntries(importer.fields.map((field) => [field.key, body.column_mapping[field.key] ?? null]));
  const ctx = await buildContext(auth, imp, body.options);
  const rows = await evaluate(imp, ctx, mapping);

  const counts = { valid: 0, invalid: 0, duplicate: 0 };
  for (const row of rows) counts[row.status] += 1;
  await withTransaction(async (client) => {
    await persistRowStatuses(client, id, rows);
    await client.query(
      `update excel_imports set status = 'validated', column_mapping = $2, options = $3, valid_rows = $4, failed_rows = $5, duplicate_rows = $6,
              errors = $7 where id = $1`,
      [id, JSON.stringify(mapping), JSON.stringify(body.options), counts.valid, counts.invalid, counts.duplicate,
        JSON.stringify(rows.filter((r) => r.status === 'invalid').slice(0, 50).map((r) => ({ row: r.rowNumber, errors: r.errors })))],
    );
  });
  res.json({ data: { id, total_rows: rows.length, ...counts, supports_update: importer.supportsUpdate } });
});

router.get('/:id', requireImportAccess, async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const imp = await loadImport(auth, id);
  const counts = await query(`select status, count(*)::int as count from excel_import_rows where import_id = $1 group by 1`, [id]);
  const headers = await queryOne<{ keys: string[] }>(
    `select array(select jsonb_object_keys(data)) as keys from excel_import_rows where import_id = $1 order by row_number limit 1`, [id],
  );
  res.json({ data: { ...imp, row_counts: counts, headers: headers?.keys ?? [], fields: IMPORTERS[imp.import_type].fields, supports_update: IMPORTERS[imp.import_type].supportsUpdate } });
});

router.get('/:id/rows', requireImportAccess, async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  await loadImport(auth, id);
  const filters = parse(paginationSchema.extend({
    status: z.enum(['pending', 'valid', 'invalid', 'duplicate', 'imported', 'updated', 'failed', 'skipped']).optional(),
  }), req.query);
  const result = await pagedQuery({
    select: 'row_number, data, status, errors, entity_id',
    from: `from excel_import_rows where import_id = $1 and ($2::text is null or status = $2)`,
    orderBy: 'row_number',
    params: [id, filters.status ?? null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

const importSchema = z.object({
  duplicate_strategy: z.enum(['skip', 'update']).default('skip'),
  confirm_overwrite: z.boolean().default(false),
});

/**
 * Step 3: import. Valid rows are written inside one transaction with a savepoint per record/group,
 * so a failing record is reported without losing the rest. Existing records are only overwritten
 * when the user chose "update" and explicitly confirmed it.
 */
router.post('/:id/import', requireImportAccess, async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(importSchema, req.body);
  const imp = await loadImport(auth, id);
  if (imp.status !== 'validated') {
    throw conflict(imp.status === 'previewed' ? 'Validate the file before importing' : `This import is already ${imp.status.replace('_', ' ')}`);
  }
  assertTypeAllowed(auth, imp.import_type);
  const importer = IMPORTERS[imp.import_type];
  if (body.duplicate_strategy === 'update' && !importer.supportsUpdate) throw badRequest(`${importer.label} cannot overwrite existing records; duplicates are skipped`);
  const options = imp.options ?? {};
  const ctx = await buildContext(auth, imp, options);

  // Re-check against the current database state; another user may have changed data since validation.
  const rows = await evaluate(imp, ctx, imp.column_mapping);
  const duplicates = rows.filter((r) => r.status === 'duplicate');
  if (body.duplicate_strategy === 'update' && duplicates.length && !body.confirm_overwrite) {
    throw new AppError(409, `${duplicates.length} row(s) would overwrite existing records. Confirm to continue.`, 'CONFIRM_OVERWRITE', { duplicates: duplicates.length });
  }

  const toImport = rows.filter((r) => r.status === 'valid' || (r.status === 'duplicate' && body.duplicate_strategy === 'update'));
  const groups = new Map<string, WorkRow[]>();
  for (const row of toImport) {
    const key = importer.groupKey ? importer.groupKey(row) : `row-${row.rowNumber}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  const outcome = new Map<number, { status: string; errors: string[]; note?: string | null; entityId?: string | null }>();
  for (const row of rows) {
    if (row.status === 'invalid') outcome.set(row.rowNumber, { status: 'invalid', errors: row.errors });
    else if (row.status === 'duplicate' && body.duplicate_strategy === 'skip') outcome.set(row.rowNumber, { status: 'skipped', errors: [], note: row.note });
  }

  await withTransaction(async (client) => {
    // Lock the import so a double-submitted request cannot write the same rows twice.
    const locked = await queryOne<{ status: string }>(`select status from excel_imports where id = $1 for update`, [id], client);
    if (locked?.status !== 'validated') throw conflict(`This import is already ${locked?.status.replace('_', ' ') ?? 'gone'}`);
    let index = 0;
    for (const group of groups.values()) {
      const savepoint = `g${index++}`;
      const mode = group[0]!.status === 'duplicate' ? 'update' : 'insert';
      await client.query(`savepoint ${savepoint}`);
      try {
        const result = await importer.run(client, ctx, group, mode);
        await client.query(`release savepoint ${savepoint}`);
        for (const row of group) outcome.set(row.rowNumber, { status: result.status, errors: [], note: mode === 'update' ? row.note : null, entityId: result.entityId });
      } catch (error) {
        await client.query(`rollback to savepoint ${savepoint}`);
        const message = error instanceof AppError ? error.message : 'Database rejected this record';
        if (!(error instanceof AppError)) console.error('Excel import row failed', error);
        for (const row of group) outcome.set(row.rowNumber, { status: 'failed', errors: [message] });
      }
    }

    const final = rows.map((row) => ({ rowNumber: row.rowNumber, ...(outcome.get(row.rowNumber) ?? { status: 'skipped', errors: [] }) }));
    await persistRowStatuses(client, id, final);
    const tally = (...statuses: string[]) => final.filter((r) => statuses.includes(r.status)).length;
    const success = tally('imported', 'updated');
    const failed = tally('failed', 'invalid');
    const status = success === 0 ? 'failed' : failed > 0 || tally('skipped') > 0 ? 'partially_completed' : 'completed';
    await client.query(
      `update excel_imports set status = $2, success_rows = $3, failed_rows = $4, skipped_rows = $5, duplicate_rows = $6,
              options = options || $7::jsonb, completed_at = now() where id = $1`,
      [id, status, success, failed, tally('skipped'), duplicates.length, JSON.stringify({ duplicate_strategy: body.duplicate_strategy })],
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'excel.imported', entityType: 'excel_import', entityId: id, branchId: imp.branch_id,
      details: { type: imp.import_type, file: imp.file_name, imported: tally('imported'), updated: tally('updated'), failed, skipped: tally('skipped'), overwrite: body.duplicate_strategy === 'update' },
    }, client);
    if (failed > 0) {
      await notifyAdminsAndBranch({
        type: success === 0 ? 'error' : 'warning', title: 'Excel import had failures',
        message: `${imp.file_name}: ${success} imported, ${failed} failed. Download the error report for details.`,
        link: `/excel?import=${id}`, branchId: imp.branch_id,
      }, {}, client);
    }
  });

  const summary = await queryOne(`select ${IMPORT_SELECT} ${IMPORT_FROM} where i.id = $1`, [id]);
  res.json({ data: summary });
});

/** Downloadable report of rows that were invalid, failed, skipped or flagged as duplicates. */
router.get('/:id/error-report', requireImportAccess, async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const imp = await loadImport(auth, id);
  const rows = await query<{ row_number: number; data: Record<string, unknown>; status: string; errors: string[] }>(
    `select row_number, data, status, errors from excel_import_rows
      where import_id = $1 and status in ('invalid', 'failed', 'duplicate', 'skipped') order by row_number`,
    [id],
  );
  const headers = rows[0] ? Object.keys(rows[0].data) : [];
  const clean = (value: unknown) => (typeof value === 'string' && value.startsWith('__date:') ? value.slice(7) : (value as string | number | boolean | null) ?? null);
  const buffer = buildWorkbook([{
    name: 'Errors',
    rows: [
      ['Row', 'Status', 'Problems', ...headers],
      ...rows.map((row) => [row.row_number + 1, row.status, row.errors.join('; '), ...headers.map((header) => clean(row.data[header]))]),
    ],
  }]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="import-errors-${imp.file_name.replace(/[^A-Za-z0-9._-]/g, '_').replace(/\.xlsx?$/i, '')}.xlsx"`);
  res.send(buffer);
});

router.post('/:id/cancel', requireImportAccess, async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const imp = await loadImport(auth, id);
  if (!['previewed', 'validated'].includes(imp.status)) throw conflict('Only imports that have not run can be cancelled');
  await query(`update excel_imports set status = 'cancelled' where id = $1`, [id]);
  await query(`delete from excel_import_rows where import_id = $1`, [id]);
  await logActivity(req, { userId: auth.user.id, action: 'excel.cancelled', entityType: 'excel_import', entityId: id, branchId: imp.branch_id, details: { file: imp.file_name } });
  res.json({ data: { id } });
});

export default router;
