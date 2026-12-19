import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { businessToday } from '../../lib/dates.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';

const router = Router();

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function daysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate();
}

function periodLabel(year: number, month: number, day: number) {
  const short = MONTH_NAMES[month - 1]?.slice(0, 3) ?? String(month);
  return `${day} ${short}'${String(year).slice(-2)}`;
}

function assertValidDay(year: number, month: number, day: number) {
  const max = daysInMonth(year, month);
  if (day < 1 || day > max) {
    throw badRequest(`Day must be between 1 and ${max} for ${MONTH_NAMES[month - 1]} ${year}`);
  }
}

const periodSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  day: z.coerce.number().int().min(1).max(31),
});

/** Seeded catalogue ids are char(36) but not always RFC-versioned UUIDs. */
const idSchema = z.string().trim().regex(/^[0-9a-fA-F-]{36}$/, 'Invalid id');

const entrySchema = z.object({
  depot_id: idSchema,
  brand_id: idSchema,
  quantity: z.coerce.number().min(0).max(99_999_999),
  market_share_pct: z.coerce.number().min(0).max(100),
});

const saveSchema = periodSchema.extend({
  notes: z.string().trim().max(2000).optional().nullable(),
  entries: z.array(entrySchema).max(5000),
});

/**
 * A sheet holds one figure per depot and brand, and every depot and brand must exist, so bad input gets
 * a clear message instead of a duplicate-key or foreign-key error.
 */
async function assertValidEntries(entries: z.infer<typeof entrySchema>[]) {
  if (entries.length === 0) return;
  const keys = entries.map((entry) => `${entry.depot_id.toLowerCase()}:${entry.brand_id.toLowerCase()}`);
  if (new Set(keys).size !== keys.length) throw badRequest('The same depot and brand appear more than once in this sheet. Keep one row for each.');
  const depotIds = [...new Set(entries.map((entry) => entry.depot_id))];
  const brandIds = [...new Set(entries.map((entry) => entry.brand_id))];
  const [depots, brands] = await Promise.all([
    query<{ id: string }>(`select id from government_depots where id::text = any($1::text[])`, [depotIds]),
    query<{ id: string }>(`select id from government_brands where id::text = any($1::text[])`, [brandIds]),
  ]);
  const knownDepots = new Set(depots.map((row) => String(row.id).toLowerCase()));
  const knownBrands = new Set(brands.map((row) => String(row.id).toLowerCase()));
  if (depotIds.some((id) => !knownDepots.has(id.toLowerCase()))) throw badRequest('The sheet contains a depot that no longer exists. Reload the page and try again.');
  if (brandIds.some((id) => !knownBrands.has(id.toLowerCase()))) throw badRequest('The sheet contains a brand that no longer exists. Reload the page and try again.');
}

router.get('/meta', requirePermission('government.view'), async (_req, res) => {
  const [regions, depots, brands] = await Promise.all([
    query<{ id: string; code: string; name: string; sort_order: number }>(
      `select id, code, name, sort_order from government_regions where is_active order by sort_order, name`,
    ),
    query<{
      id: string; region_id: string; region_code: string; region_name: string;
      name: string; code: string; sort_order: number; is_active: boolean;
    }>(
      `select d.id, d.region_id, r.code as region_code, r.name as region_name,
              d.name, d.code, d.sort_order, d.is_active
         from government_depots d
         join government_regions r on r.id = d.region_id
        where d.is_active
        order by r.sort_order, d.sort_order, d.name`,
    ),
    query<{ id: string; name: string; code: string; category: string; sort_order: number }>(
      `select id, name, code, category, sort_order from government_brands where is_active order by sort_order, name`,
    ),
  ]);
  res.json({
    data: {
      regions,
      depots,
      brands,
      categories: [
        { code: 'W', name: 'Whisky' },
        { code: 'Y', name: 'Brandy' },
        { code: 'G', name: 'Gin' },
        { code: 'E', name: 'Wine' },
        { code: 'V', name: 'Vodka' },
        { code: 'R', name: 'Rum' },
        { code: 'B', name: 'Beer' },
        { code: 'M', name: 'Breezer' },
        { code: 'L', name: 'Liqueur' },
        { code: 'T', name: 'Tequila' },
      ],
    },
  });
});

router.patch('/brands/:id', requirePermission('government.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(idSchema, req.params.id);
  const body = parse(
    z.object({
      category: z.enum(['W', 'Y', 'G', 'E', 'V', 'R', 'B', 'M', 'L', 'T']),
      name: z.string().trim().min(1).max(200).optional(),
      is_active: z.boolean().optional(),
    }),
    req.body,
  );

  const existing = await queryOne<{ id: string; name: string; category: string }>(
    `select id, name, category from government_brands where id = $1`,
    [id],
  );
  if (!existing) throw notFound('Brand not found');

  await query(
    `update government_brands
        set category = $2,
            name = coalesce($3, name),
            is_active = coalesce($4, is_active)
      where id = $1`,
    [id, body.category, body.name ?? null, body.is_active ?? null],
  );

  await logActivity(req, {
    userId: auth.user.id,
    action: 'government.brand_updated',
    entityType: 'government_brand',
    entityId: id,
    details: { category: body.category, name: body.name ?? existing.name },
  });

  const updated = await queryOne(
    `select id, name, code, category, sort_order, is_active from government_brands where id = $1`,
    [id],
  );
  res.json({ data: updated });
});

/** List saved sheets for filtering. Shared company catalogue — not per-salesperson. */
router.get('/periods', requirePermission('government.view'), async (_req, res) => {
  const periods = await query<{
    report_id: string; year: number; month: number; day: number; period_label: string;
    notes: string | null; entry_count: number; updated_at: string;
    created_by: string | null; updated_by: string | null;
  }>(
    `select gr.id as report_id, gr.period_year as year, gr.period_month as month, gr.period_day as day,
            gr.period_label, gr.notes, gr.updated_at, gr.created_by, gr.updated_by,
            (select count(*) from government_report_entries gre where gre.report_id = gr.id) as entry_count
       from government_reports gr
      order by gr.period_year desc, gr.period_month desc, gr.period_day desc`,
  );
  res.json({ data: periods });
});

router.get('/sheet', requirePermission('government.view'), async (req, res) => {
  const today = businessToday();
  const filters = parse(
    z.object({
      year: z.coerce.number().int().min(2000).max(2100).optional(),
      month: z.coerce.number().int().min(1).max(12).optional(),
      day: z.coerce.number().int().min(1).max(31).optional(),
      report_id: idSchema.optional(),
    }),
    req.query,
  );

  let report = null as null | {
    id: string; period_year: number; period_month: number; period_day: number; period_label: string;
    notes: string | null; updated_at: string; created_by: string | null; updated_by: string | null;
  };

  if (filters.report_id) {
    report = await queryOne(
      `select id, period_year, period_month, period_day, period_label, notes, updated_at, created_by, updated_by
         from government_reports where id = $1`,
      [filters.report_id],
    );
    if (!report) throw notFound('Government report not found');
  } else {
    const year = filters.year ?? Number(today.slice(0, 4));
    const month = filters.month ?? Number(today.slice(5, 7));
    const day = filters.day ?? 1;
    assertValidDay(year, month, day);
    report = await queryOne(
      `select id, period_year, period_month, period_day, period_label, notes, updated_at, created_by, updated_by
         from government_reports where period_year = $1 and period_month = $2 and period_day = $3`,
      [year, month, day],
    );
    if (!report) {
      res.json({
        data: {
          year,
          month,
          day,
          period_label: periodLabel(year, month, day),
          notes: null,
          report_id: null,
          created_by: null,
          updated_by: null,
          updated_at: null,
          entries: [],
        },
      });
      return;
    }
  }

  const entries = await query<{
    depot_id: string; brand_id: string; quantity: number; market_share_pct: number;
  }>(
    `select depot_id, brand_id, quantity + 0 as quantity, market_share_pct + 0 as market_share_pct
       from government_report_entries where report_id = $1`,
    [report.id],
  );

  res.json({
    data: {
      year: report.period_year,
      month: report.period_month,
      day: report.period_day,
      period_label: report.period_label || periodLabel(report.period_year, report.period_month, report.period_day),
      notes: report.notes,
      report_id: report.id,
      created_by: report.created_by,
      updated_by: report.updated_by,
      updated_at: report.updated_at,
      entries,
    },
  });
});

router.put('/sheet', requirePermission('government.update'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(saveSchema, req.body);
  assertValidDay(body.year, body.month, body.day);
  await assertValidEntries(body.entries);
  const label = periodLabel(body.year, body.month, body.day);

  const reportId = await withTransaction(async (client) => {
    const existing = await queryOne<{ id: string }>(
      `select id from government_reports
        where period_year = $1 and period_month = $2 and period_day = $3 for update`,
      [body.year, body.month, body.day],
      client,
    );

    let id = existing?.id;
    if (!id) {
      const created = await queryOne<{ id: string }>(
        `insert into government_reports (period_year, period_month, period_day, period_label, notes, created_by, updated_by)
         values ($1, $2, $3, $4, $5, $6, $6) returning id`,
        [body.year, body.month, body.day, label, body.notes ?? null, auth.user.id],
        client,
      );
      if (!created) throw new Error('Failed to create government report');
      id = created.id;
    } else {
      await client.query(
        `update government_reports
            set period_label = $2, notes = $3, updated_by = $4, updated_at = now()
          where id = $1`,
        [id, label, body.notes ?? null, auth.user.id],
      );
      await client.query(`delete from government_report_entries where report_id = $1`, [id]);
    }

    for (const entry of body.entries) {
      if (entry.quantity === 0 && entry.market_share_pct === 0) continue;
      await client.query(
        `insert into government_report_entries (report_id, depot_id, brand_id, quantity, market_share_pct)
         values ($1, $2, $3, $4, $5)`,
        [id, entry.depot_id, entry.brand_id, entry.quantity, entry.market_share_pct],
      );
    }

    await logActivity(req, {
      userId: auth.user.id,
      action: existing ? 'government.sheet_updated' : 'government.sheet_created',
      entityType: 'government_report',
      entityId: id,
      details: { year: body.year, month: body.month, day: body.day, entries: body.entries.length },
    }, client);

    return id;
  });

  const saved = await queryOne(
    `select id as report_id, period_year as year, period_month as month, period_day as day,
            period_label, notes, updated_at
       from government_reports where id = $1`,
    [reportId],
  );
  if (!saved) throw notFound('Government report not found after save');
  res.json({ data: saved });
});

router.post('/sheet/import', requirePermission('government.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(saveSchema, req.body);
  if (body.entries.length === 0) throw badRequest('No rows found to import');
  assertValidDay(body.year, body.month, body.day);
  await assertValidEntries(body.entries);

  const label = periodLabel(body.year, body.month, body.day);
  const reportId = await withTransaction(async (client) => {
    const upserted = await queryOne<{ id: string }>(
      `insert into government_reports (period_year, period_month, period_day, period_label, notes, created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, $6)
       on conflict (period_year, period_month, period_day) do update
         set period_label = excluded.period_label,
             notes = coalesce(excluded.notes, government_reports.notes),
             updated_by = excluded.updated_by,
             updated_at = now()
       returning id`,
      [body.year, body.month, body.day, label, body.notes ?? null, auth.user.id],
      client,
    );
    if (!upserted) throw new Error('Failed to upsert government report');

    await client.query(`delete from government_report_entries where report_id = $1`, [upserted.id]);

    for (const entry of body.entries) {
      if (entry.quantity === 0 && entry.market_share_pct === 0) continue;
      await client.query(
        `insert into government_report_entries (report_id, depot_id, brand_id, quantity, market_share_pct)
         values ($1, $2, $3, $4, $5)`,
        [upserted.id, entry.depot_id, entry.brand_id, entry.quantity, entry.market_share_pct],
      );
    }

    await logActivity(req, {
      userId: auth.user.id,
      action: 'government.sheet_imported',
      entityType: 'government_report',
      entityId: upserted.id,
      details: { year: body.year, month: body.month, day: body.day, entries: body.entries.length },
    }, client);

    return upserted.id;
  });

  res.json({
    data: {
      report_id: reportId,
      imported: body.entries.length,
      year: body.year,
      month: body.month,
      day: body.day,
    },
  });
});

router.delete('/sheet', requirePermission('government.delete'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(
    z.object({
      report_id: idSchema.optional(),
      year: z.coerce.number().int().min(2000).max(2100).optional(),
      month: z.coerce.number().int().min(1).max(12).optional(),
      day: z.coerce.number().int().min(1).max(31).optional(),
    }).refine((v) => v.report_id || (v.year != null && v.month != null && v.day != null), {
      message: 'Provide report_id or year+month+day',
    }),
    { ...req.query, ...req.body },
  );

  const report = filters.report_id
    ? await queryOne<{ id: string; period_year: number; period_month: number; period_day: number }>(
        `select id, period_year, period_month, period_day from government_reports where id = $1`,
        [filters.report_id],
      )
    : await queryOne<{ id: string; period_year: number; period_month: number; period_day: number }>(
        `select id, period_year, period_month, period_day from government_reports
          where period_year = $1 and period_month = $2 and period_day = $3`,
        [filters.year, filters.month, filters.day],
      );

  if (!report) throw notFound('Government report not found');

  await withTransaction(async (client) => {
    await client.query(`delete from government_report_entries where report_id = $1`, [report.id]);
    await client.query(`delete from government_reports where id = $1`, [report.id]);
    await logActivity(req, {
      userId: auth.user.id,
      action: 'government.sheet_deleted',
      entityType: 'government_report',
      entityId: report.id,
      details: { year: report.period_year, month: report.period_month, day: report.period_day },
    }, client);
  });

  res.json({
    data: {
      deleted: true,
      report_id: report.id,
      year: report.period_year,
      month: report.period_month,
      day: report.period_day,
    },
  });
});

export default router;
