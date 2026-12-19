import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction, type PoolClient } from '../../db/pool.js';
import { businessToday, resolveDateRange } from '../../lib/dates.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { pagedQuery, round2 } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';

/**
 * Bottling Batch Log — excise traceability of each bottling run (batch number + bottling date)
 * at the production units in `units_branches`. Brands/sizes come from the Units production
 * reference data (`units_brands`, `units_sizes`). Production units are not sales branches, so
 * (like the Units sheets) access is governed by the `batches.*` permissions alone.
 */
const router = Router();

export const SHIFTS = ['morning', 'afternoon', 'night'] as const;
export const QC_STATUSES = ['pending', 'passed', 'failed', 'on_hold'] as const;
export const BATCH_STATUSES = ['in_progress', 'completed', 'cancelled'] as const;
const QC_DECISIONS = ['passed', 'failed', 'on_hold'] as const;

/** Usual bottles per case by pack size (Q 750ml ×12, P 375ml ×24, N 180ml ×48, D 90ml ×96). */
const DEFAULT_BOTTLES_PER_CASE_SQL = `case s.code when 'Q' then 12 when 'P' then 24 when 'N' then 48 when 'D' then 96
  else greatest(1, round(9000.0 / nullif(s.volume_ml, 0)))::int end`;

const emptyToNull = (value: unknown) => (value === '' || value === undefined ? null : value);
const optionalInt = (label: string, max = 9_999_999) =>
  z.preprocess(emptyToNull, z.coerce.number().int(`${label} must be a whole number`).min(0, `${label} cannot be negative`).max(max).nullable().optional());
const count = (label: string, max = 9_999_999) =>
  z.preprocess((v) => (v === '' || v === null ? undefined : v),
    z.coerce.number().int(`${label} must be a whole number`).min(0, `${label} cannot be negative`).max(max));
const dateField = z.iso.date('Enter the bottling date').refine((value) => value <= businessToday(), 'Bottling date cannot be in the future');

const batchFields = {
  batch_number: z.preprocess(
    (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim().toUpperCase()) : v),
    z.string().min(3, 'Batch number must be at least 3 characters').max(40)
      .regex(/^[A-Z0-9][A-Z0-9/_.-]*$/, 'Use letters, digits, - / _ or . only').nullable().optional(),
  ),
  unit_id: z.guid('Select a production unit'),
  brand_id: z.guid('Select a brand'),
  size_code: z.string().trim().min(1, 'Select a pack size').max(10),
  bottling_date: dateField,
  line_name: nullableText(60),
  shift: z.preprocess(emptyToNull, z.enum(SHIFTS, 'Select a shift').nullable().optional()),
  blend_reference: nullableText(100),
  strength_percent: z.preprocess(emptyToNull, z.coerce.number().min(0, 'Strength must be 0–100%').max(100, 'Strength must be 0–100%').nullable().optional()),
  planned_cases: optionalInt('Planned cases'),
  bottles_per_case: z.coerce.number().int('Bottles per case must be a whole number').min(1, 'Enter bottles per case').max(1000),
  cases_produced: count('Cases produced'),
  loose_bottles: count('Loose bottles'),
  rejected_bottles: count('Rejected bottles'),
  notes: nullableText(2000),
};

const createSchema = z.object({
  ...batchFields,
  cases_produced: batchFields.cases_produced.default(0),
  loose_bottles: batchFields.loose_bottles.default(0),
  rejected_bottles: batchFields.rejected_bottles.default(0),
});
const qcFields = {
  qc_status: z.enum(QC_STATUSES, 'Select a QC status').optional(),
  qc_remarks: nullableText(1000),
};
const patchSchema = z.object({
  ...Object.fromEntries(Object.entries(batchFields).map(([key, schema]) => [key, schema.optional()])) as {
    [K in keyof typeof batchFields]: z.ZodOptional<(typeof batchFields)[K]>
  },
  ...qcFields,
});

/** Production columns that PATCH may change (QC fields are handled separately). */
const PRODUCTION_KEYS = [
  'batch_number', 'unit_id', 'brand_id', 'size_code', 'bottling_date', 'line_name', 'shift', 'blend_reference',
  'strength_percent', 'planned_cases', 'bottles_per_case', 'cases_produced', 'loose_bottles', 'rejected_bottles', 'notes',
] as const;
type ProductionKey = (typeof PRODUCTION_KEYS)[number];

/** rejected / (good bottles + loose + rejected) × 100, rounded to 2 dp; 0 when nothing was bottled. */
export function wastagePercent(casesProduced: number, bottlesPerCase: number, looseBottles: number, rejectedBottles: number) {
  const total = casesProduced * bottlesPerCase + looseBottles + rejectedBottles;
  if (total <= 0) return 0;
  return round2((rejectedBottles / total) * 100);
}

const BATCH_SELECT = `
  bb.*, ub.name as unit_name, ub.code as unit_code, br.name as brand_name, br.short_code as brand_code,
  s.name as size_name, s.volume_ml,
  (bb.cases_produced * bb.bottles_per_case + bb.loose_bottles) as good_bottles,
  cu.full_name as created_by_name, qu.full_name as qc_by_name,
  mu.full_name as completed_by_name, xu.full_name as cancelled_by_name`;
const BATCH_FROM = `
  from bottling_batches bb
  join units_branches ub on ub.id = bb.unit_id
  join units_brands br on br.id = bb.brand_id
  join units_sizes s on s.code = bb.size_code
  left join users cu on cu.id = bb.created_by
  left join users qu on qu.id = bb.qc_by
  left join users mu on mu.id = bb.completed_by
  left join users xu on xu.id = bb.cancelled_by`;

const load = (id: string, client?: PoolClient) =>
  queryOne(`select ${BATCH_SELECT} ${BATCH_FROM} where bb.id = $1`, [id], client);

interface BatchRow {
  id: string; batch_number: string; unit_id: string; brand_id: string; size_code: string; bottling_date: string;
  line_name: string | null; shift: string | null; blend_reference: string | null; strength_percent: number | null;
  planned_cases: number | null; bottles_per_case: number; cases_produced: number; loose_bottles: number;
  rejected_bottles: number; notes: string | null; qc_status: string; qc_remarks: string | null; status: string;
}

async function loadForChange(id: string, client?: PoolClient) {
  const row = await queryOne<BatchRow>(
    `select id, batch_number, unit_id, brand_id, size_code, bottling_date, line_name, shift, blend_reference, strength_percent,
            planned_cases, bottles_per_case, cases_produced, loose_bottles, rejected_bottles, notes, qc_status, qc_remarks, status
       from bottling_batches where id = $1 ${client ? 'for update' : ''}`,
    [id],
    client,
  );
  if (!row) throw notFound('Batch not found');
  return row;
}

/** Validates the unit / brand / size references and returns the unit code (for numbering). */
async function checkReferences(body: { unit_id: string; brand_id: string; size_code: string }, client?: PoolClient) {
  // Sequential: a transaction client runs one query at a time.
  const unit = await queryOne<{ code: string; name: string; is_active: boolean }>(
    `select code, name, is_active from units_branches where id = $1`, [body.unit_id], client);
  const brand = await queryOne<{ is_active: boolean }>(`select is_active from units_brands where id = $1`, [body.brand_id], client);
  const size = await queryOne<{ code: string }>(`select code from units_sizes where code = $1`, [body.size_code], client);
  const fields: Record<string, string> = {};
  if (!unit || !unit.is_active) fields.unit_id = 'Select an active production unit';
  if (!brand || !brand.is_active) fields.brand_id = 'Select an active brand';
  if (!size) fields.size_code = 'Select a valid pack size';
  if (Object.keys(fields).length) throw badRequest('Please correct the highlighted fields', fields);
  return unit!;
}

async function assertBatchNumberFree(batchNumber: string, exceptId: string | null, client?: PoolClient) {
  const taken = await queryOne(
    `select 1 from bottling_batches where upper(batch_number) = upper($1) and ($2::uuid is null or id <> $2)`,
    [batchNumber, exceptId],
    client,
  );
  if (taken) throw badRequest('This batch number is already used', { batch_number: 'Already used by another batch' });
}

/** Next number like `BT-ONG-2612-0007` (unit code + bottling month), skipping any manually used value. */
async function nextBatchNumber(client: PoolClient, unitCode: string, bottlingDate: string) {
  const code = unitCode.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'UNT';
  const prefix = `BT-${code}-${bottlingDate.slice(2, 4)}${bottlingDate.slice(5, 7)}`;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const row = await queryOne<{ last_value: number }>(
      `insert into bottling_batch_sequences (prefix, last_value) values ($1, 1)
       on conflict (prefix) do update set last_value = bottling_batch_sequences.last_value + 1
       returning last_value`,
      [prefix],
      client,
    );
    const candidate = `${prefix}-${String(row?.last_value ?? 1).padStart(4, '0')}`;
    const taken = await queryOne(`select 1 from bottling_batches where upper(batch_number) = $1`, [candidate], client);
    if (!taken) return candidate;
  }
  throw conflict('Could not allocate a batch number — enter one manually');
}

// ---------------------------------------------------------------------------
// Reference data
// ---------------------------------------------------------------------------
router.get('/meta', requirePermission('batches.view'), async (_req, res) => {
  const [units, brands, sizes] = await Promise.all([
    query(`select id, name, code, sort_order from units_branches where is_active order by sort_order, name`),
    query(`select id, name, short_code, sort_order from units_brands where is_active order by sort_order, name`),
    query(`select s.code, s.name, s.volume_ml, s.sort_order, ${DEFAULT_BOTTLES_PER_CASE_SQL} as default_bottles_per_case
             from units_sizes s order by s.sort_order, s.code`),
  ]);
  res.json({ data: { units, brands, sizes, today: businessToday() } });
});

// ---------------------------------------------------------------------------
// List + summary
// ---------------------------------------------------------------------------
router.get('/', requirePermission('batches.view'), async (req, res) => {
  const filters = parse(paginationSchema.extend({
    search: z.string().trim().max(100).optional(),
    unit_id: z.preprocess(emptyToNull, z.guid('Invalid unit').nullable().optional()),
    brand_id: z.preprocess(emptyToNull, z.guid('Invalid brand').nullable().optional()),
    qc_status: z.preprocess(emptyToNull, z.enum(QC_STATUSES).nullable().optional()),
    status: z.preprocess(emptyToNull, z.enum(BATCH_STATUSES).nullable().optional()),
  }), req.query);
  const range = resolveDateRange(req.query, 'this_month');
  const where = `
    where bb.bottling_date between $1 and $2
      and ($3::text is null or bb.batch_number ilike '%' || $3 || '%' or bb.blend_reference ilike '%' || $3 || '%')
      and ($4::uuid is null or bb.unit_id = $4)
      and ($5::uuid is null or bb.brand_id = $5)
      and ($6::text is null or bb.qc_status = $6)
      and ($7::text is null or bb.status = $7)`;
  const params = [range.from, range.to, filters.search || null, filters.unit_id ?? null, filters.brand_id ?? null,
    filters.qc_status ?? null, filters.status ?? null];
  const [result, totals] = await Promise.all([
    pagedQuery({
      select: BATCH_SELECT, from: `${BATCH_FROM} ${where}`,
      orderBy: 'bb.bottling_date desc, bb.created_at desc', params, page: filters.page, pageSize: filters.pageSize,
    }),
    queryOne(
      `select coalesce(sum(bb.cases_produced) filter (where bb.status <> 'cancelled'), 0)::int as cases_produced,
              coalesce(sum(bb.rejected_bottles) filter (where bb.status <> 'cancelled'), 0)::int as rejected_bottles,
              count(*)::int as batches
       ${BATCH_FROM} ${where}`,
      params,
    ),
  ]);
  res.json({ ...result, summary: totals, range });
});

router.get('/summary', requirePermission('batches.view'), async (req, res) => {
  const filters = parse(z.object({ unit_id: z.preprocess(emptyToNull, z.guid('Invalid unit').nullable().optional()) }), req.query);
  const today = businessToday();
  const from = `${today.slice(0, 7)}-01`;
  const params = [from, today, filters.unit_id ?? null];
  const monthWhere = `where bb.status <> 'cancelled' and bb.bottling_date between $1 and $2 and ($3::uuid is null or bb.unit_id = $3)`;
  const [totals, byUnit, byBrand, pendingQc] = await Promise.all([
    queryOne<{ cases_produced: number; good_bottles: number; rejected_bottles: number; batches: number; completed: number }>(
      `select coalesce(sum(bb.cases_produced), 0)::int as cases_produced,
              coalesce(sum(bb.cases_produced * bb.bottles_per_case + bb.loose_bottles), 0)::bigint as good_bottles,
              coalesce(sum(bb.rejected_bottles), 0)::bigint as rejected_bottles,
              count(*)::int as batches,
              count(*) filter (where bb.status = 'completed')::int as completed
         from bottling_batches bb ${monthWhere}`,
      params,
    ),
    query(
      `select ub.id as unit_id, ub.name as unit_name, coalesce(sum(bb.cases_produced), 0)::int as cases_produced, count(*)::int as batches
         from bottling_batches bb join units_branches ub on ub.id = bb.unit_id ${monthWhere}
        group by ub.id, ub.name, ub.sort_order order by ub.sort_order, ub.name`,
      params,
    ),
    query(
      `select br.id as brand_id, br.name as brand_name, coalesce(sum(bb.cases_produced), 0)::int as cases_produced, count(*)::int as batches
         from bottling_batches bb join units_brands br on br.id = bb.brand_id ${monthWhere}
        group by br.id, br.name order by cases_produced desc, br.name`,
      params,
    ),
    queryOne<{ count: number }>(
      `select count(*)::int as count from bottling_batches bb
        where bb.status = 'in_progress' and bb.qc_status = 'pending' and ($1::uuid is null or bb.unit_id = $1)`,
      [filters.unit_id ?? null],
    ),
  ]);
  const good = Number(totals?.good_bottles ?? 0);
  const rejected = Number(totals?.rejected_bottles ?? 0);
  res.json({
    data: {
      period: { from, to: today },
      cases_produced: totals?.cases_produced ?? 0,
      batches: totals?.batches ?? 0,
      completed: totals?.completed ?? 0,
      /** Bottle-weighted wastage across this month's (non-cancelled) batches. */
      avg_wastage_percent: good + rejected > 0 ? round2((rejected / (good + rejected)) * 100) : 0,
      pending_qc: pendingQc?.count ?? 0,
      by_unit: byUnit,
      by_brand: byBrand,
    },
  });
});

router.get('/:id', requirePermission('batches.view'), async (req, res) => {
  const id = parse(uuidParam, req.params.id);
  const row = await load(id);
  if (!row) throw notFound('Batch not found');
  res.json({ data: row });
});

// ---------------------------------------------------------------------------
// Create / edit
// ---------------------------------------------------------------------------
router.post('/', requirePermission('batches.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(createSchema, req.body);
  const wastage = wastagePercent(body.cases_produced, body.bottles_per_case, body.loose_bottles, body.rejected_bottles);

  const created = await withTransaction(async (client) => {
    const unit = await checkReferences(body, client);
    let batchNumber = body.batch_number ?? null;
    if (batchNumber) await assertBatchNumberFree(batchNumber, null, client);
    else batchNumber = await nextBatchNumber(client, unit.code, body.bottling_date);

    const row = await queryOne<{ id: string }>(
      `insert into bottling_batches (batch_number, unit_id, brand_id, size_code, bottling_date, line_name, shift, blend_reference,
              strength_percent, planned_cases, bottles_per_case, cases_produced, loose_bottles, rejected_bottles, wastage_percent,
              notes, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) returning id`,
      [batchNumber, body.unit_id, body.brand_id, body.size_code, body.bottling_date, body.line_name ?? null, body.shift ?? null,
        body.blend_reference ?? null, body.strength_percent ?? null, body.planned_cases ?? null, body.bottles_per_case,
        body.cases_produced, body.loose_bottles, body.rejected_bottles, wastage, body.notes ?? null, auth.user.id],
      client,
    );
    if (!row) throw new Error('Batch insert failed');
    await logActivity(req, {
      userId: auth.user.id, action: 'batch.created', entityType: 'bottling_batch', entityId: row.id,
      details: { batch_number: batchNumber, unit: unit.name, bottling_date: body.bottling_date, cases_produced: body.cases_produced },
    }, client);
    return row.id;
  });
  res.status(201).json({ data: await load(created) });
});

router.patch('/:id', requirePermission('batches.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(patchSchema, req.body);

  await withTransaction(async (client) => {
    const existing = await loadForChange(id, client);
    const changing = PRODUCTION_KEYS.filter((key) => body[key] !== undefined);
    if (changing.length && existing.status !== 'in_progress') {
      throw conflict(`This batch is ${existing.status.replace('_', ' ')} — only QC details can be changed`);
    }

    const next: Record<ProductionKey, unknown> = { ...existing };
    for (const key of changing) next[key] = body[key];
    // A blank batch number on edit means "keep the current one".
    if (!next.batch_number) next.batch_number = existing.batch_number;

    if (changing.some((key) => key === 'unit_id' || key === 'brand_id' || key === 'size_code')) {
      await checkReferences({ unit_id: String(next.unit_id), brand_id: String(next.brand_id), size_code: String(next.size_code) }, client);
    }
    if (String(next.batch_number).toUpperCase() !== existing.batch_number.toUpperCase()) {
      await assertBatchNumberFree(String(next.batch_number), id, client);
    }

    // QC fields via PATCH: a completed batch stays "passed"; failed / on hold always need remarks.
    // Changing what was bottled after a QC decision voids that decision: QC goes back to pending.
    const quantitiesChanged = (['size_code', 'bottles_per_case', 'cases_produced', 'loose_bottles', 'rejected_bottles', 'blend_reference', 'strength_percent'] as const)
      .some((key) => changing.includes(key) && String(next[key] ?? '') !== String(existing[key] ?? ''));
    const qcReset = quantitiesChanged && body.qc_status === undefined && existing.qc_status !== 'pending';
    const qcStatus = qcReset ? 'pending' : body.qc_status ?? existing.qc_status;
    const qcRemarks = qcReset ? null : body.qc_remarks !== undefined ? body.qc_remarks : existing.qc_remarks;
    const qcChanged = qcReset || (body.qc_status !== undefined && body.qc_status !== existing.qc_status);
    if (existing.status === 'completed' && qcStatus !== 'passed') throw conflict('A completed batch must keep its passed QC status');
    if ((qcStatus === 'failed' || qcStatus === 'on_hold') && !qcRemarks) {
      throw badRequest('Give QC remarks', { qc_remarks: 'Required when QC is failed or on hold' });
    }

    const casesProduced = Number(next.cases_produced);
    const bottlesPerCase = Number(next.bottles_per_case);
    const loose = Number(next.loose_bottles);
    const rejected = Number(next.rejected_bottles);
    const wastage = wastagePercent(casesProduced, bottlesPerCase, loose, rejected);

    await query(
      `update bottling_batches set batch_number=$2, unit_id=$3, brand_id=$4, size_code=$5, bottling_date=$6, line_name=$7, shift=$8,
              blend_reference=$9, strength_percent=$10, planned_cases=$11, bottles_per_case=$12, cases_produced=$13, loose_bottles=$14,
              rejected_bottles=$15, wastage_percent=$16, notes=$17, qc_status=$18, qc_remarks=$19,
              qc_by = case when $20::boolean then $21::uuid when $22::boolean then null else qc_by end,
              qc_at = case when $20::boolean then now() when $22::boolean then null else qc_at end
        where id = $1`,
      [id, next.batch_number, next.unit_id, next.brand_id, next.size_code, next.bottling_date, next.line_name ?? null, next.shift ?? null,
        next.blend_reference ?? null, next.strength_percent ?? null, next.planned_cases ?? null, bottlesPerCase, casesProduced, loose,
        rejected, wastage, next.notes ?? null, qcStatus, qcRemarks ?? null, qcChanged && qcStatus !== 'pending', auth.user.id, qcReset],
      client,
    );

    const details: Record<string, unknown> = { batch_number: next.batch_number };
    for (const key of changing) {
      if (existing[key] !== next[key]) details[key] = { from: existing[key], to: next[key] };
    }
    if (qcChanged) details.qc_status = { from: existing.qc_status, to: qcStatus, ...(qcReset ? { reason: 'production details changed' } : {}) };
    await logActivity(req, {
      userId: auth.user.id, action: 'batch.updated', entityType: 'bottling_batch', entityId: id, details,
    }, client);
  });
  res.json({ data: await load(id) });
});

// ---------------------------------------------------------------------------
// Workflow: QC → complete, or cancel
// ---------------------------------------------------------------------------
const qcSchema = z.object({
  qc_status: z.enum(QC_DECISIONS, 'Choose passed, failed or on hold'),
  qc_remarks: nullableText(1000),
});

router.post('/:id/qc', requirePermission('batches.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(qcSchema, req.body);
  if (body.qc_status !== 'passed' && !body.qc_remarks) {
    throw badRequest('Give QC remarks', { qc_remarks: 'Required when QC is failed or on hold' });
  }
  await withTransaction(async (client) => {
    const existing = await loadForChange(id, client);
    if (existing.status !== 'in_progress') throw conflict(`QC cannot be changed on a ${existing.status.replace('_', ' ')} batch`);
    await query(
      `update bottling_batches set qc_status = $2, qc_remarks = $3, qc_by = $4, qc_at = now() where id = $1`,
      [id, body.qc_status, body.qc_remarks ?? null, auth.user.id],
      client,
    );
    await logActivity(req, {
      userId: auth.user.id, action: `batch.qc_${body.qc_status}`, entityType: 'bottling_batch', entityId: id,
      details: { batch_number: existing.batch_number, from: existing.qc_status, to: body.qc_status, remarks: body.qc_remarks },
    }, client);
  });
  res.json({ data: await load(id) });
});

router.post('/:id/complete', requirePermission('batches.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  await withTransaction(async (client) => {
    const existing = await loadForChange(id, client);
    if (existing.status !== 'in_progress') throw conflict(`This batch is already ${existing.status.replace('_', ' ')}`);
    if (existing.qc_status !== 'passed') throw conflict('QC must pass before the batch can be completed');
    if (!(existing.cases_produced > 0)) throw conflict('Record the cases produced before completing the batch');
    await query(
      `update bottling_batches set status = 'completed', completed_by = $2, completed_at = now() where id = $1`,
      [id, auth.user.id],
      client,
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'batch.completed', entityType: 'bottling_batch', entityId: id,
      details: { batch_number: existing.batch_number, cases_produced: existing.cases_produced },
    }, client);
  });
  res.json({ data: await load(id) });
});

const cancelSchema = z.object({
  reason: z.string('Give a reason').trim().min(3, 'Give a reason (at least 3 characters)').max(500),
});

router.post('/:id/cancel', requirePermission('batches.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(cancelSchema, req.body);
  await withTransaction(async (client) => {
    const existing = await loadForChange(id, client);
    if (existing.status !== 'in_progress') throw conflict(`This batch is already ${existing.status.replace('_', ' ')}`);
    await query(
      `update bottling_batches set status = 'cancelled', cancelled_by = $2, cancelled_at = now(), cancel_reason = $3 where id = $1`,
      [id, auth.user.id, body.reason],
      client,
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'batch.cancelled', entityType: 'bottling_batch', entityId: id,
      details: { batch_number: existing.batch_number, reason: body.reason },
    }, client);
  });
  res.json({ data: await load(id) });
});

router.delete('/:id', requirePermission('batches.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  await withTransaction(async (client) => {
    const existing = await loadForChange(id, client);
    if (existing.status !== 'in_progress') throw conflict('Only in-progress batches can be deleted — cancel it instead');
    if (existing.cases_produced > 0) throw conflict('Batches with cases produced cannot be deleted — cancel it instead');
    await query(`delete from bottling_batches where id = $1`, [id], client);
    await logActivity(req, {
      userId: auth.user.id, action: 'batch.deleted', entityType: 'bottling_batch', entityId: id,
      details: { batch_number: existing.batch_number, bottling_date: existing.bottling_date },
    }, client);
  });
  res.json({ data: { id } });
});

export default router;
