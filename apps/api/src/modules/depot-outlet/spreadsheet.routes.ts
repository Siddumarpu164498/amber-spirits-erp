import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/validation.js';
import { getAuth, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import {
  batchSave,
  clearAllSheetRows,
  colLetter,
  COMPETITORS_SHEET_ID,
  createSheet,
  getSheet,
  isCompetitorsHiddenColumn,
  listColumns,
  listRows,
  listSheets,
} from './spreadsheet.service.js';

const router = Router();

function idParam(raw: string | string[]): string {
  return Array.isArray(raw) ? raw[0]! : raw;
}

router.get('/sheets', requirePermission('depot_outlet.view'), async (_req, res) => {
  const data = await listSheets();
  res.json({ data });
});

router.delete(
  '/sheets/:id',
  requireAnyPermission('depot_outlet.create', 'depot_outlet.delete'),
  async (req, res) => {
    const auth = getAuth(req);
    const sheetId = idParam(req.params.id);
    const sheet = await getSheet(sheetId);
    if (!sheet) throw notFound('Spreadsheet not found');
    if (sheetId === COMPETITORS_SHEET_ID || sheet.kind === 'competitors') {
      throw badRequest('This sheet cannot be deleted.');
    }
    await query(`delete from spreadsheets where id = $1`, [sheetId]);
    await logActivity(req, {
      userId: auth.user.id,
      action: 'spreadsheet.delete',
      entityType: 'spreadsheet',
      entityId: sheetId,
      details: { name: sheet.name },
    });
    res.json({ data: { deleted: true } });
  },
);

router.post('/sheets', requirePermission('depot_outlet.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(z.object({ name: z.string().trim().min(1).max(160) }), req.body);
  const sheet = await createSheet(body.name, auth.user.id);
  await logActivity(req, {
    userId: auth.user.id,
    action: 'spreadsheet.create',
    entityType: 'spreadsheet',
    entityId: sheet!.id,
    details: { name: body.name },
  });
  res.status(201).json({ data: sheet });
});

router.get('/sheets/:id/columns', requirePermission('depot_outlet.view'), async (req, res) => {
  const sheet = await getSheet(idParam(req.params.id));
  if (!sheet) throw notFound('Spreadsheet not found');
  const data = await listColumns(sheet.id);
  res.json({ data });
});

router.post('/sheets/:id/columns', requirePermission('depot_outlet.create'), async (req, res) => {
  const auth = getAuth(req);
  const sheet = await getSheet(idParam(req.params.id));
  if (!sheet) throw notFound('Spreadsheet not found');
  const body = parse(
    z.object({
      label: z.string().trim().min(1).max(160),
      data_type: z.enum(['text', 'number', 'date']).default('text'),
      indexed: z.boolean().default(false),
      width_px: z.coerce.number().int().min(60).max(600).default(140),
    }),
    req.body,
  );
  if (sheet.id === COMPETITORS_SHEET_ID && isCompetitorsHiddenColumn(sheet.id, { col_key: '', label: body.label })) {
    throw badRequest('Brand Name and Category are not used on this sheet.');
  }
  const maxPos = await queryOne<{ n: number }>(
    `select cast(coalesce(max(position), -1) as bigint) as n from spreadsheet_columns where spreadsheet_id = $1`,
    [sheet.id],
  );
  const position = Number(maxPos?.n ?? -1) + 1;
  const colKey = `col_${Date.now().toString(36)}_${position}`;
  const id = randomUUID();
  await query(
    `insert into spreadsheet_columns (id, spreadsheet_id, col_key, label, data_type, position, width_px, indexed)
     values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, sheet.id, colKey, body.label, body.data_type, position, body.width_px, Boolean(body.indexed)],
  );
  await logActivity(req, {
    userId: auth.user.id,
    action: 'spreadsheet.column_add',
    entityType: 'spreadsheet',
    entityId: sheet.id,
    details: { column_id: id, label: body.label },
  });
  res.status(201).json({
    data: {
      id,
      spreadsheet_id: sheet.id,
      col_key: colKey,
      label: body.label,
      data_type: body.data_type,
      position,
      width_px: body.width_px,
      indexed: body.indexed,
      letter: colLetter(position),
      native_field: null,
      role: null,
      required: false,
    },
  });
});

router.patch('/sheets/:id/columns/:columnId', requirePermission('depot_outlet.update'), async (req, res) => {
  const sheet = await getSheet(idParam(req.params.id));
  if (!sheet) throw notFound('Spreadsheet not found');
  const body = parse(
    z.object({
      label: z.string().trim().min(1).max(160).optional(),
      data_type: z.enum(['text', 'number', 'date']).optional(),
      width_px: z.coerce.number().int().min(60).max(600).optional(),
      position: z.coerce.number().int().min(0).optional(),
      indexed: z.boolean().optional(),
    }),
    req.body,
  );
  const col = await queryOne(
    `select id from spreadsheet_columns where id = $1 and spreadsheet_id = $2`,
    [idParam(req.params.columnId), sheet.id],
  );
  if (!col) throw notFound('Column not found');

  const sets: string[] = [];
  const vals: unknown[] = [];
  let p = 1;
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined) continue;
    const colName = key === 'indexed' ? 'indexed' : key;
    sets.push(`${colName} = $${p++}`);
    vals.push(key === 'indexed' ? (value ? 1 : 0) : value);
  }
  if (!sets.length) throw badRequest('No changes');
  vals.push(idParam(req.params.columnId));
  await query(`update spreadsheet_columns set ${sets.join(', ')} where id = $${p}`, vals);
  const columns = await listColumns(sheet.id);
  res.json({ data: columns.find((c) => c.id === idParam(req.params.columnId)) ?? null });
});

router.delete('/sheets/:id/columns/:columnId', requirePermission('depot_outlet.delete'), async (req, res) => {
  const auth = getAuth(req);
  const sheet = await getSheet(idParam(req.params.id));
  if (!sheet) throw notFound('Spreadsheet not found');
  const col = await queryOne<{ id: string; col_key: string; native_field: string | null }>(
    `select id, col_key, native_field from spreadsheet_columns where id = $1 and spreadsheet_id = $2`,
    [idParam(req.params.columnId), sheet.id],
  );
  if (!col) throw notFound('Column not found');

  // Remove key from cells JSON for remaining rows (best-effort batch).
  await query(`delete from spreadsheet_columns where id = $1`, [col.id]);
  await query(
    `update spreadsheet_rows
        set cells = json_remove(cells, concat('$.', $1))
      where spreadsheet_id = $2 and json_contains_path(cells, 'one', concat('$.', $1))`,
    [col.col_key, sheet.id],
  );

  await logActivity(req, {
    userId: auth.user.id,
    action: 'spreadsheet.column_delete',
    entityType: 'spreadsheet',
    entityId: sheet.id,
    details: { column_id: col.id, col_key: col.col_key },
  });
  res.json({ data: { deleted: true } });
});

router.get('/sheets/:id/rows', requirePermission('depot_outlet.view'), async (req, res) => {
  const sheet = await getSheet(idParam(req.params.id));
  if (!sheet) throw notFound('Spreadsheet not found');
  const q = parse(
    z.object({
      after_ord: z.coerce.number().int().min(0).default(0),
      limit: z.coerce.number().int().min(1).max(1000).default(200),
      search: z.string().trim().max(120).optional(),
      sort_col: z.string().trim().max(80).optional(),
      sort_dir: z.enum(['asc', 'desc']).default('asc'),
      mrp_near: z.coerce.number().positive().max(99_999_999).optional(),
      mrp_near_pct: z.coerce.number().min(1).max(100).default(50),
    }),
    req.query,
  );

  const filters: Record<string, string> = {};
  for (const [key, value] of Object.entries(req.query)) {
    if (key.startsWith('f_') && typeof value === 'string' && value.trim()) {
      filters[key.slice(2)] = value.trim();
    }
  }

  const result = await listRows({
    spreadsheetId: sheet.id,
    afterOrd: q.after_ord,
    limit: q.limit,
    search: q.search,
    sortCol: q.sort_col,
    sortDir: q.sort_dir,
    mrpNear: q.mrp_near,
    mrpNearPct: q.mrp_near_pct,
    filters,
  });
  res.json(result);
});

router.delete('/sheets/:id/rows', requireAnyPermission('depot_outlet.delete', 'depot_outlet.create'), async (req, res) => {
  const auth = getAuth(req);
  const sheet = await getSheet(idParam(req.params.id));
  if (!sheet) throw notFound('Spreadsheet not found');
  const result = await clearAllSheetRows(sheet.id);
  await logActivity(req, {
    userId: auth.user.id,
    action: 'spreadsheet.rows_clear',
    entityType: 'spreadsheet',
    entityId: sheet.id,
    details: { deleted: result.deleted, name: sheet.name },
  });
  res.json({ data: result });
});

router.post('/sheets/:id/rows/batch', requirePermission('depot_outlet.update'), async (req, res) => {
  const auth = getAuth(req);
  const sheet = await getSheet(idParam(req.params.id));
  if (!sheet) throw notFound('Spreadsheet not found');
  const body = parse(
    z.object({
      upserts: z
        .array(
          z.object({
            id: z.string().uuid().optional(),
            row_ord: z.number().int().positive().optional(),
            cells: z.record(z.string(), z.unknown()),
          }),
        )
        .max(5000)
        .default([]),
      deletes: z.array(z.string().uuid()).max(5000).default([]),
    }),
    req.body,
  );
  if (!body.upserts.length && !body.deletes.length) throw badRequest('Nothing to save');
  const result = await batchSave(sheet.id, body, auth.user.id);
  res.json({ data: result });
});

router.get('/sheets/:id/export.csv', requirePermission('depot_outlet.view'), async (req, res) => {
  const sheet = await getSheet(idParam(req.params.id));
  if (!sheet) throw notFound('Spreadsheet not found');
  const columns = await listColumns(sheet.id);
  const q = parse(
    z.object({
      search: z.string().trim().max(120).optional(),
      mrp_near: z.coerce.number().positive().optional(),
      mrp_near_pct: z.coerce.number().min(1).max(100).default(50),
      limit: z.coerce.number().int().min(1).max(100_000).default(50_000),
    }),
    req.query,
  );
  const filters: Record<string, string> = {};
  for (const [key, value] of Object.entries(req.query)) {
    if (key.startsWith('f_') && typeof value === 'string' && value.trim()) {
      filters[key.slice(2)] = value.trim();
    }
  }

  const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const header = ['S.N.', ...columns.map((c) => c.label)].map((h) => escape(h)).join(',');
  const lines = [header];
  let after = 0;
  let remaining = q.limit;
  while (remaining > 0) {
    const chunk = Math.min(1000, remaining);
    const page = await listRows({
      spreadsheetId: sheet.id,
      afterOrd: after,
      limit: chunk,
      search: q.search,
      mrpNear: q.mrp_near,
      mrpNearPct: q.mrp_near_pct,
      filters,
    });
    if (!page.data.length) break;
    for (const row of page.data) {
      const vals = [String(row.row_ord), ...columns.map((c) => row.cells[c.col_key])].map((raw) =>
        escape(raw == null ? '' : String(raw)),
      );
      lines.push(vals.join(','));
    }
    after = page.data[page.data.length - 1]!.row_ord;
    remaining -= page.data.length;
    if (!page.pagination.next_ord) break;
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${sheet.name.replace(/[^\w.-]+/g, '_')}.csv"`,
  );
  res.send(lines.join('\n'));
});

export default router;
