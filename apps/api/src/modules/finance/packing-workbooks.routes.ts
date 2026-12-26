import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { getAuth, requireAnyPermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';

const router = Router();

const KEY_RE = /^[a-zA-Z0-9_-]+$/;

const saveSchema = z.object({
  sheets: z.array(z.unknown()).min(1, 'Workbook sheets are required'),
  savedAt: z.string().optional(),
  title: z.string().max(200).optional(),
  sourceFilename: z.string().max(120).optional(),
});

function parseKey(raw: string | string[]): string {
  const key = decodeURIComponent(Array.isArray(raw) ? raw[0] ?? '' : raw);
  if (!KEY_RE.test(key)) throw badRequest('Invalid workbook key');
  return key;
}

router.get(
  '/:key',
  requireAnyPermission('materials.view', 'finance.view'),
  async (req, res) => {
    const key = parseKey(req.params.key);
    const row = await queryOne<{
      sheets: unknown;
      saved_at: string | null;
      updated_at: string;
      title: string | null;
      source_filename: string | null;
    }>(
      `select sheets, saved_at, updated_at, title, source_filename from finance_packing_workbooks where workbook_key = $1`,
      [key],
    );
    if (!row) {
      res.json({ sheets: null, savedAt: null, updatedAt: null, title: null, sourceFilename: null });
      return;
    }
    res.json({
      sheets: typeof row.sheets === 'string' ? JSON.parse(row.sheets) : row.sheets,
      savedAt: row.saved_at,
      updatedAt: row.updated_at,
      title: row.title,
      sourceFilename: row.source_filename,
    });
  },
);

router.put(
  '/:key',
  requireAnyPermission('materials.view', 'finance.view'),
  async (req, res) => {
    const key = parseKey(req.params.key);
    const body = saveSchema.parse(req.body);
    const savedAt = body.savedAt ?? new Date().toISOString();
    const sheetsJson = JSON.stringify(body.sheets);
    const existing = await queryOne<{ workbook_key: string }>(
      `select workbook_key from finance_packing_workbooks where workbook_key = $1`,
      [key],
    );
    if (existing) {
      await query(
        `update finance_packing_workbooks
         set sheets = $2, saved_at = $3, title = coalesce($4, title), source_filename = coalesce($5, source_filename), updated_at = current_timestamp(3)
         where workbook_key = $1`,
        [key, sheetsJson, savedAt, body.title ?? null, body.sourceFilename ?? null],
      );
    } else {
      await query(
        `insert into finance_packing_workbooks (workbook_key, title, source_filename, sheets, saved_at)
         values ($1, $2, $3, $4, $5)`,
        [key, body.title ?? null, body.sourceFilename ?? null, sheetsJson, savedAt],
      );
    }
    const row = await queryOne<{ saved_at: string; updated_at: string }>(
      `select saved_at, updated_at from finance_packing_workbooks where workbook_key = $1`,
      [key],
    );
    const auth = getAuth(req);
    await logActivity(req, {
      userId: auth.user.id,
      action: 'finance.packing_workbook.saved',
      entityType: 'finance_packing_workbook',
      entityId: key,
      details: { workbook_key: key, sheet_count: body.sheets.length },
    });
    res.json({ ok: true, savedAt: row?.saved_at ?? savedAt, updatedAt: row?.updated_at });
  },
);

router.delete(
  '/:key',
  requireAnyPermission('materials.view', 'finance.view'),
  async (req, res) => {
    const key = parseKey(req.params.key);
    const existing = await queryOne<{ workbook_key: string }>(
      `select workbook_key from finance_packing_workbooks where workbook_key = $1`,
      [key],
    );
    if (!existing) throw notFound('Saved workbook not found');
    await query(`delete from finance_packing_workbooks where workbook_key = $1`, [key]);
    res.json({ ok: true });
  },
);

export default router;