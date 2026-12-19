import { businessToday } from '../../lib/dates.js';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';

const router = Router();

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

const entrySchema = z.object({
  brand_id: z.guid(),
  size_code: z.enum(['Q', 'P', 'N', 'D']),
  ob_cases: z.coerce.number().min(0).max(99_999_999),
  day_production: z.coerce.number().min(0).max(99_999_999),
  day_dispatches: z.coerce.number().min(0).max(99_999_999),
});

const saveSchema = z.object({
  branch_id: z.guid(),
  report_date: dateSchema.refine((value) => value <= businessToday(), 'Report date cannot be in the future'),
  notes: z.string().trim().max(2000).optional().nullable(),
  entries: z.array(entrySchema).max(2000),
});

router.get('/meta', requirePermission('units.view'), async (_req, res) => {
  const [branches, brands, sizes] = await Promise.all([
    query(`select id, name, code, sort_order from units_branches where is_active order by sort_order, name`),
    query(`select id, name, short_code, sort_order from units_brands where is_active order by sort_order, name`),
    query(`select code, name, volume_ml, sort_order from units_sizes order by sort_order, code`),
  ]);
  res.json({ data: { branches, brands, sizes } });
});

router.get('/sheet', requirePermission('units.view'), async (req, res) => {
  const filters = parse(
    z.object({
      branch_id: z.guid().optional(),
      report_date: dateSchema.optional(),
    }),
    req.query,
  );

  const branches = await query<{ id: string; name: string; code: string }>(
    `select id, name, code from units_branches where is_active order by sort_order`,
  );
  const branchId = filters.branch_id ?? branches[0]?.id;
  if (!branchId) throw badRequest('No units branches configured');

  const reportDate = filters.report_date ?? businessToday();
  const branch = branches.find((b) => b.id === branchId) ?? await queryOne(
    `select id, name, code from units_branches where id = $1`,
    [branchId],
  );
  if (!branch) throw notFound('Units branch not found');

  const report = await queryOne<{
    id: string; branch_id: string; report_date: string; notes: string | null; updated_at: string;
  }>(
    `select id, branch_id, report_date::text, notes, updated_at
       from units_reports where branch_id = $1 and report_date = $2::date`,
    [branchId, reportDate],
  );

  const entries = report
    ? await query<{
        brand_id: string; size_code: string;
        ob_cases: number; day_production: number; day_dispatches: number;
      }>(
        `select brand_id, size_code,
                ob_cases::float8 as ob_cases,
                day_production::float8 as day_production,
                day_dispatches::float8 as day_dispatches
           from units_report_entries where report_id = $1`,
        [report.id],
      )
    : [];

  res.json({
    data: {
      branch,
      report_date: reportDate,
      report_id: report?.id ?? null,
      notes: report?.notes ?? null,
      updated_at: report?.updated_at ?? null,
      entries,
    },
  });
});

router.put('/sheet', requirePermission('units.update'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(saveSchema, req.body);

  const branch = await queryOne<{ id: string; name: string }>(
    `select id, name from units_branches where id = $1 and is_active`,
    [body.branch_id],
  );
  if (!branch) throw notFound('Units branch not found');

  // Dispatches can never exceed the cases available (OB + production). The sheet's Excel upload caps
  // them client-side and reports it; here they are rejected rather than silently changed.
  const seen = new Set<string>();
  const problems: Record<string, string> = {};
  body.entries.forEach((entry, index) => {
    const key = `${entry.brand_id}|${entry.size_code}`;
    if (seen.has(key)) problems[`entries.${index}`] = 'The same brand and size appears twice';
    seen.add(key);
    if (entry.day_dispatches > entry.ob_cases + entry.day_production) {
      problems[`entries.${index}.day_dispatches`] = `Dispatches (${entry.day_dispatches}) exceed the ${entry.ob_cases + entry.day_production} cases available`;
    }
  });
  if (Object.keys(problems).length) {
    throw badRequest(Object.values(problems)[0]!, problems);
  }

  const reportId = await withTransaction(async (client) => {
    const existing = await queryOne<{ id: string }>(
      `select id from units_reports where branch_id = $1 and report_date = $2::date for update`,
      [body.branch_id, body.report_date],
      client,
    );

    let id = existing?.id;
    if (!id) {
      const created = await queryOne<{ id: string }>(
        `insert into units_reports (branch_id, report_date, notes, created_by, updated_by)
         values ($1, $2::date, $3, $4, $4) returning id`,
        [body.branch_id, body.report_date, body.notes ?? null, auth.user.id],
        client,
      );
      if (!created) throw new Error('Failed to create units report');
      id = created.id;
    } else {
      await client.query(
        `update units_reports set notes = $2, updated_by = $3, updated_at = now() where id = $1`,
        [id, body.notes ?? null, auth.user.id],
      );
      await client.query(`delete from units_report_entries where report_id = $1`, [id]);
    }

    for (const entry of body.entries) {
      if (entry.ob_cases === 0 && entry.day_production === 0 && entry.day_dispatches === 0) continue;
      await client.query(
        `insert into units_report_entries (report_id, brand_id, size_code, ob_cases, day_production, day_dispatches)
         values ($1, $2, $3, $4, $5, $6)`,
        [id, entry.brand_id, entry.size_code, entry.ob_cases, entry.day_production, entry.day_dispatches],
      );
    }

    await logActivity(req, {
      userId: auth.user.id,
      action: existing ? 'units.sheet_updated' : 'units.sheet_created',
      entityType: 'units_report',
      entityId: id,
      details: { branch: branch.name, report_date: body.report_date, entries: body.entries.length },
    }, client);

    return id;
  });

  res.json({
    data: {
      report_id: reportId,
      branch_id: body.branch_id,
      report_date: body.report_date,
    },
  });
});

router.get('/branches/:id', requirePermission('units.view'), async (req, res) => {
  const id = parse(uuidParam, req.params.id);
  const branch = await queryOne(`select id, name, code from units_branches where id = $1`, [id]);
  if (!branch) throw notFound('Units branch not found');
  res.json({ data: branch });
});

export default router;
