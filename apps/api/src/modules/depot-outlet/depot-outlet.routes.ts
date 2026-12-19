import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { COMPETITORS_SHEET_ID, clearAllSheetRows } from './spreadsheet.service.js';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { badRequest } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { paginationSchema, parse } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import bulkRoutes from './depot-outlet-bulk.routes.js';
import spreadsheetRoutes from './spreadsheet.routes.js';

const router = Router();
router.use('/bulk', bulkRoutes);
router.use(spreadsheetRoutes);

const rowSchema = z.object({
  depot_code: z.string().trim().min(1).max(40),
  retailer_type: z.string().trim().max(80).optional().nullable(),
  outlet_code: z.string().trim().min(1).max(80),
  icdc_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  product_code: z.string().trim().max(80).optional().nullable(),
  product_name: z.string().trim().max(255).optional().nullable(),
  brand_name: z.string().trim().max(120).optional().nullable(),
  category: z.string().trim().max(40).optional().nullable(),
  unit_per_case: z.coerce.number().min(0).max(99_999_999).optional().nullable(),
  size: z.string().trim().max(40).optional().nullable(),
  cases: z.coerce.number().min(0).max(99_999_999).default(0),
  bottles: z.coerce.number().min(0).max(99_999_999).default(0),
  mrp: z.coerce.number().min(0).max(99_999_999).optional().nullable(),
  value: z.coerce.number().min(0).max(999_999_999).optional().nullable(),
});

const importSchema = z.object({
  replace: z.boolean().optional().default(false),
  rows: z.array(rowSchema).min(1).max(50_000),
});

const createSchema = rowSchema.extend({
  product_name: z.string().trim().min(1).max(255),
  mrp: z.coerce.number().min(0.01).max(99_999_999),
});

const SELECT = `
  id, depot_code, retailer_type, outlet_code, icdc_date, product_code, product_name,
  brand_name, category, unit_per_case, size, cases, bottles, mrp, value, imported_at, imported_by`;

/** Nearby band for target T using pct (default 50 → [0.5T, 1.5T]). */
function mrpNearBand(target: number, pct = 50) {
  const fraction = Math.max(0.01, Math.min(1, pct / 100));
  const min = Math.round(target * (1 - fraction) * 100) / 100;
  const max = Math.round(target * (1 + fraction) * 100) / 100;
  return { min, max, pct };
}

router.get('/', requirePermission('depot_outlet.view'), async (req, res) => {
  const filters = parse(
    paginationSchema.extend({
      search: z.string().trim().max(120).optional(),
      depot_code: z.string().trim().max(40).optional(),
      retailer_type: z.string().trim().max(80).optional(),
      outlet_code: z.string().trim().max(80).optional(),
      product_code: z.string().trim().max(80).optional(),
      product_name: z.string().trim().max(255).optional(),
      brand_name: z.string().trim().max(120).optional(),
      category: z.string().trim().max(40).optional(),
      size: z.string().trim().max(40).optional(),
      unit_per_case: z.string().trim().max(40).optional(),
      cases: z.string().trim().max(40).optional(),
      bottles: z.string().trim().max(40).optional(),
      mrp: z.string().trim().max(40).optional(),
      /** Smart nearby MRP search target (e.g. 200 → range 100–300). */
      mrp_near: z.coerce.number().positive().max(99_999_999).optional(),
      /** Percent below/above target for nearby band (default 50 → ±50%..+50%). */
      mrp_near_pct: z.coerce.number().min(1).max(100).default(50),
      value: z.string().trim().max(40).optional(),
      icdc_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      icdc_from: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      icdc_to: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      pageSize: z.coerce.number().int().min(1).max(200).default(50),
    }),
    req.query,
  );

  const near = filters.mrp_near != null ? mrpNearBand(filters.mrp_near, filters.mrp_near_pct) : null;
  // Exact-text MRP filter is ignored while smart nearby search is active.
  const mrpText = near ? null : filters.mrp || null;

  const where = `
    from depot_outlet_rows
    where ($1::text is null or depot_code ilike concat('%', $1, '%')
           or outlet_code ilike concat('%', $1, '%')
           or product_code ilike concat('%', $1, '%')
           or product_name ilike concat('%', $1, '%')
           or brand_name ilike concat('%', $1, '%')
           or retailer_type ilike concat('%', $1, '%')
           or category ilike concat('%', $1, '%'))
      and ($2::text is null or depot_code ilike concat('%', $2, '%'))
      and ($3::text is null or retailer_type ilike concat('%', $3, '%'))
      and ($4::text is null or outlet_code ilike concat('%', $4, '%'))
      and ($5::text is null or product_code ilike concat('%', $5, '%'))
      and ($6::text is null or product_name ilike concat('%', $6, '%'))
      and ($7::text is null or size ilike concat('%', $7, '%'))
      and ($8::date is null or icdc_date = $8)
      and ($9::date is null or icdc_date >= $9)
      and ($10::date is null or icdc_date <= $10)
      and ($11::text is null or cast(unit_per_case as text) ilike concat('%', $11, '%'))
      and ($12::text is null or cast(cases as text) ilike concat('%', $12, '%'))
      and ($13::text is null or cast(bottles as text) ilike concat('%', $13, '%'))
      and ($14::text is null or cast(mrp as text) ilike concat('%', $14, '%'))
      and ($15::text is null or cast(value as text) ilike concat('%', $15, '%'))
      and ($16::decimal is null or (mrp is not null and mrp >= $16 and mrp <= $17))
      and ($18::text is null or brand_name ilike concat('%', $18, '%'))
      and ($19::text is null or category ilike concat('%', $19, '%'))`;

  const params = [
    filters.search || null,
    filters.depot_code || null,
    filters.retailer_type || null,
    filters.outlet_code || null,
    filters.product_code || null,
    filters.product_name || null,
    filters.size || null,
    filters.icdc_date || null,
    filters.icdc_from || null,
    filters.icdc_to || null,
    filters.unit_per_case || null,
    filters.cases || null,
    filters.bottles || null,
    mrpText,
    filters.value || null,
    near?.min ?? null,
    near?.max ?? null,
    filters.brand_name || null,
    filters.category || null,
  ];

  const orderBy =
    filters.mrp_near != null
      ? `abs(coalesce(mrp, 0) - ${Number(filters.mrp_near)}) asc, mrp asc, product_name, id`
      : 'icdc_date desc, depot_code, outlet_code, product_name, id';

  const result = await pagedQuery({
    select: SELECT,
    from: where,
    orderBy,
    params,
    page: filters.page,
    pageSize: filters.pageSize,
  });

  res.json({
    ...result,
    mrp_near: filters.mrp_near
      ? { target: filters.mrp_near, min: near!.min, max: near!.max, pct: near!.pct }
      : null,
  });
});

router.post('/', requirePermission('depot_outlet.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(createSchema, req.body);
  const id = randomUUID();

  await query(
    `insert into depot_outlet_rows
      (id, depot_code, retailer_type, outlet_code, icdc_date, product_code, product_name,
       brand_name, category, unit_per_case, size, cases, bottles, mrp, value, imported_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      id,
      body.depot_code,
      body.retailer_type ?? null,
      body.outlet_code,
      body.icdc_date ?? null,
      body.product_code ?? null,
      body.product_name,
      body.brand_name ?? null,
      body.category ?? null,
      body.unit_per_case ?? null,
      body.size ?? null,
      body.cases ?? 0,
      body.bottles ?? 0,
      body.mrp,
      body.value ?? null,
      auth.user.id,
    ],
  );

  await logActivity(req, {
    userId: auth.user.id,
    action: 'depot_outlet.create',
    entityType: 'depot_outlet',
    entityId: id,
    details: { product_name: body.product_name, mrp: body.mrp },
  });

  const row = await queryOne(`select ${SELECT} from depot_outlet_rows where id = $1`, [id]);
  res.status(201).json({ data: row });
});

router.post('/import', requirePermission('depot_outlet.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(importSchema, req.body);
  if (!body.rows.length) throw badRequest('No rows to import');

  const imported = await withTransaction(async (client) => {
    if (body.replace) {
      await query(`delete from depot_outlet_rows`, [], client);
    }

    const chunkSize = 150;
    let count = 0;
    for (let i = 0; i < body.rows.length; i += chunkSize) {
      const chunk = body.rows.slice(i, i + chunkSize);
      const placeholders: string[] = [];
      const values: unknown[] = [];
      let p = 1;
      for (const row of chunk) {
        placeholders.push(
          `($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++})`,
        );
        values.push(
          randomUUID(),
          row.depot_code,
          row.retailer_type ?? null,
          row.outlet_code,
          row.icdc_date ?? null,
          row.product_code ?? null,
          row.product_name ?? null,
          row.brand_name ?? null,
          row.category ?? null,
          row.unit_per_case ?? null,
          row.size ?? null,
          row.cases ?? 0,
          row.bottles ?? 0,
          row.mrp ?? null,
          row.value ?? null,
          auth.user.id,
        );
      }
      await query(
        `insert into depot_outlet_rows
          (id, depot_code, retailer_type, outlet_code, icdc_date, product_code, product_name,
           brand_name, category, unit_per_case, size, cases, bottles, mrp, value, imported_by)
         values ${placeholders.join(',')}`,
        values,
        client,
      );
      count += chunk.length;
    }
    return count;
  });

  await logActivity(req, {
    userId: auth.user.id,
    action: 'depot_outlet.import',
    entityType: 'depot_outlet',
    details: { imported, replace: body.replace },
  });

  res.json({ data: { imported, replace: body.replace } });
});

router.delete('/', requirePermission('depot_outlet.delete'), async (req, res) => {
  const auth = getAuth(req);
  const legacy = await queryOne<{ n: number }>(`select cast(count(*) as bigint) as n from depot_outlet_rows`);
  await query(`delete from depot_outlet_rows`);
  const sheet = await clearAllSheetRows(COMPETITORS_SHEET_ID);
  await logActivity(req, {
    userId: auth.user.id,
    action: 'depot_outlet.clear',
    entityType: 'depot_outlet',
    details: { deleted_depot: Number(legacy?.n ?? 0), deleted_sheet: sheet.deleted },
  });
  res.json({ data: { deleted: Number(legacy?.n ?? 0), sheet_rows_deleted: sheet.deleted } });
});

export default router;
