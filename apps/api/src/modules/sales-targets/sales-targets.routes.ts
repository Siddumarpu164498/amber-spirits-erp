import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { addDays, businessToday } from '../../lib/dates.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { pagedQuery, round2 } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { hasPermission } from '../../services/access.service.js';
import { logActivity } from '../../services/activity.service.js';
import type { AuthContext } from '../../types/auth.js';

/**
 * Sales Targets & Beat Plan.
 *
 * Targets: monthly case targets per government depot, optionally per sales person (user_id) and/or
 * brand. Actual offtake comes from the government depot sheets (government_report_entries.quantity,
 * cases) for the same month. Government sheets carry no sales-person dimension, so a sales person's
 * actual is the offtake of the depot (and brand) their target covers.
 *
 * Permissions: view = see targets/achievement; create = plan/complete own visits;
 * update = manage targets and everyone's visits; delete = delete other people's planned visits.
 */
const router = Router();

const VISIT_STATUSES = ['planned', 'visited', 'missed', 'cancelled'] as const;
type VisitStatus = (typeof VISIT_STATUSES)[number];

const ACHIEVEMENT_BASIS = ['latest', 'sum'] as const;

const yearSchema = z.coerce.number().int().min(2000, 'Enter a valid year').max(2100, 'Enter a valid year');
const monthSchema = z.coerce.number().int().min(1, 'Select a month').max(12, 'Select a month');
/** Empty / "all" query values mean "no filter". */
const optionalId = z.preprocess((v) => (v === '' || v === 'all' ? undefined : v), z.guid('Invalid identifier').optional());
/** Body ids that may be cleared: '' / null → null. */
const nullableId = (message: string) =>
  z.preprocess((v) => (v === '' || v === undefined ? null : v), z.guid(message).nullable());

const isManager = (auth: AuthContext) => hasPermission(auth, 'sales_targets.update');
/**
 * Managers see every visit; read-only oversight roles (view without create, e.g. Finance) too.
 * Sales users (create without update) see only their own.
 */
const seesAllVisits = (auth: AuthContext) => isManager(auth) || !hasPermission(auth, 'sales_targets.create');

/**
 * Users the requester may pick or see: `null` = everyone (company-wide roles);
 * otherwise users sharing one of the requester's branches, plus the requester.
 */
async function visibleUserIds(auth: AuthContext): Promise<string[] | null> {
  if (auth.isCompanyWide) return null;
  const branchIds = auth.branches.map((branch) => branch.id);
  const rows = branchIds.length
    ? await query<{ user_id: string }>(`select distinct user_id from user_branches where branch_id = any($1::uuid[])`, [branchIds])
    : [];
  return [...new Set([auth.user.id, ...rows.map((row) => row.user_id)])];
}

/** Ensures `userId` is an active user the requester may assign work/targets to. */
async function assertAssignableUser(auth: AuthContext, userId: string, field = 'user_id') {
  if (!isManager(auth) && userId !== auth.user.id) {
    throw forbidden('You can only plan visits for yourself');
  }
  const visible = await visibleUserIds(auth);
  if (visible && !visible.includes(userId)) throw forbidden('You do not have access to this sales person');
  const user = await queryOne<{ id: string; is_active: boolean }>(`select id, is_active from users where id = $1`, [userId]);
  if (!user) throw badRequest('Sales person not found', { [field]: 'Not found' });
  if (!user.is_active) throw badRequest('This sales person is inactive', { [field]: 'Inactive user' });
}

async function assertDepot(depotId: string) {
  const depot = await queryOne<{ id: string; name: string }>(`select id, name from government_depots where id = $1`, [depotId]);
  if (!depot) throw badRequest('Depot not found', { depot_id: 'Select a depot' });
  return depot;
}

async function assertBrand(brandId: string) {
  const brand = await queryOne<{ id: string }>(`select id from government_brands where id = $1`, [brandId]);
  if (!brand) throw badRequest('Brand not found', { brand_id: 'Select a brand' });
}

// ---------------------------------------------------------------------------
// Meta
// ---------------------------------------------------------------------------

router.get('/meta', requirePermission('sales_targets.view'), async (req, res) => {
  const auth = getAuth(req);
  const visible = await visibleUserIds(auth);
  const manager = isManager(auth);
  const [regions, depots, brands, people] = await Promise.all([
    query<{ id: string; code: string; name: string }>(
      `select id, code, name from government_regions where is_active order by sort_order, name`,
    ),
    query<{ id: string; region_id: string; name: string; code: string }>(
      `select d.id, d.region_id, d.name, d.code
         from government_depots d join government_regions r on r.id = d.region_id
        where d.is_active
        order by r.sort_order, d.sort_order, d.name`,
    ),
    query<{ id: string; name: string; code: string; category: string }>(
      `select id, name, code, category from government_brands where is_active order by sort_order, name`,
    ),
    query<{ id: string; full_name: string; role_code: string; role_name: string }>(
      `select u.id, u.full_name, r.code as role_code, r.name as role_name
         from users u join roles r on r.id = u.role_id
        where u.is_active
          and ($1::boolean or u.id = $2)
          and ($3::uuid[] is null or u.id = any($3))
        order by (r.code = 'cashier') desc, u.full_name`,
      [manager, auth.user.id, visible],
    ),
  ]);
  res.json({
    data: {
      regions: regions.map((region) => ({ ...region, depots: depots.filter((depot) => depot.region_id === region.id) })),
      brands,
      people,
    },
  });
});

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------

const TARGET_SELECT = `
  t.id, t.period_year, t.period_month, t.user_id, t.depot_id, t.brand_id, t.target_cases, t.notes,
  t.created_by, t.created_at, t.updated_at,
  d.name as depot_name, d.code as depot_code, r.id as region_id, r.name as region_name,
  b.name as brand_name, u.full_name as user_name, cu.full_name as created_by_name`;
const TARGET_FROM = `
  from depot_sales_targets t
  join government_depots d on d.id = t.depot_id
  join government_regions r on r.id = d.region_id
  left join government_brands b on b.id = t.brand_id
  left join users u on u.id = t.user_id
  left join users cu on cu.id = t.created_by`;

/** `user_id=none` filters depot-level targets (no sales person). */
const userFilterSchema = z.preprocess(
  (v) => (v === '' || v === 'all' ? undefined : v),
  z.union([z.literal('none'), z.guid('Invalid identifier')]).optional(),
);

const targetFiltersSchema = paginationSchema.extend({
  year: yearSchema.optional(),
  month: monthSchema.optional(),
  depot_id: optionalId,
  brand_id: optionalId,
  user_id: userFilterSchema,
});

router.get('/targets', requirePermission('sales_targets.view'), async (req, res) => {
  const filters = parse(targetFiltersSchema, req.query);
  const where = `
    where ($1::int is null or t.period_year = $1)
      and ($2::int is null or t.period_month = $2)
      and ($3::uuid is null or t.depot_id = $3)
      and ($4::uuid is null or t.brand_id = $4)
      and ($5::text is null or ($5 = 'none' and t.user_id is null) or t.user_id::text = $5)`;
  const params = [filters.year ?? null, filters.month ?? null, filters.depot_id ?? null, filters.brand_id ?? null, filters.user_id ?? null];
  const [result, totals] = await Promise.all([
    pagedQuery({
      select: TARGET_SELECT,
      from: `${TARGET_FROM} ${where}`,
      orderBy: 't.period_year desc, t.period_month desc, r.sort_order, d.sort_order, d.name, u.full_name nulls first, b.sort_order nulls first',
      params,
      page: filters.page,
      pageSize: filters.pageSize,
    }),
    queryOne<{ count: number; target_cases: number }>(
      `select count(*)::int as count, coalesce(sum(t.target_cases), 0) as target_cases ${TARGET_FROM} ${where}`,
      params,
    ),
  ]);
  res.json({ ...result, summary: totals });
});

const loadTarget = (id: string) => queryOne(`select ${TARGET_SELECT} ${TARGET_FROM} where t.id = $1`, [id]);

const targetSchema = z.object({
  period_year: yearSchema,
  period_month: monthSchema,
  depot_id: z.guid('Select a depot'),
  user_id: nullableId('Select a sales person').optional(),
  brand_id: nullableId('Select a brand').optional(),
  target_cases: z.coerce.number().positive('Target must be greater than zero').max(9_999_999_999, 'Target is too large'),
  notes: nullableText(1000),
});

type TargetScope = { period_year: number; period_month: number; depot_id: string; user_id: string | null; brand_id: string | null };

async function assertTargetUnique(scope: TargetScope, excludeId: string | null) {
  const clash = await queryOne<{ id: string }>(
    `select id from depot_sales_targets
      where period_year = $1 and period_month = $2 and depot_id = $3
        and user_id is not distinct from $4::uuid and brand_id is not distinct from $5::uuid
        and ($6::uuid is null or id <> $6)`,
    [scope.period_year, scope.period_month, scope.depot_id, scope.user_id, scope.brand_id, excludeId],
  );
  if (clash) throw conflict('A target for this month, depot, sales person and brand already exists — edit it instead');
}

async function validateTargetRefs(auth: AuthContext, scope: TargetScope) {
  await assertDepot(scope.depot_id);
  if (scope.brand_id) await assertBrand(scope.brand_id);
  if (scope.user_id) await assertAssignableUser(auth, scope.user_id);
}

router.post('/targets', requirePermission('sales_targets.update'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(targetSchema, req.body);
  const scope: TargetScope = {
    period_year: body.period_year, period_month: body.period_month, depot_id: body.depot_id,
    user_id: body.user_id ?? null, brand_id: body.brand_id ?? null,
  };
  await validateTargetRefs(auth, scope);
  await assertTargetUnique(scope, null);
  const row = await queryOne<{ id: string }>(
    `insert into depot_sales_targets (period_year, period_month, user_id, depot_id, brand_id, target_cases, notes, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [scope.period_year, scope.period_month, scope.user_id, scope.depot_id, scope.brand_id, body.target_cases, body.notes ?? null, auth.user.id],
  );
  if (!row) throw new Error('Target insert failed');
  await logActivity(req, {
    userId: auth.user.id, action: 'sales_target.created', entityType: 'depot_sales_target', entityId: row.id,
    details: { ...scope, target_cases: body.target_cases },
  });
  res.status(201).json({ data: await loadTarget(row.id) });
});

router.patch('/targets/:id', requirePermission('sales_targets.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(targetSchema.partial(), req.body);
  const existing = await queryOne<TargetScope & { target_cases: number; notes: string | null }>(
    `select period_year, period_month, depot_id, user_id, brand_id, target_cases, notes from depot_sales_targets where id = $1`,
    [id],
  );
  if (!existing) throw notFound('Target not found');
  const next = {
    period_year: body.period_year ?? existing.period_year,
    period_month: body.period_month ?? existing.period_month,
    depot_id: body.depot_id ?? existing.depot_id,
    user_id: body.user_id !== undefined ? body.user_id : existing.user_id,
    brand_id: body.brand_id !== undefined ? body.brand_id : existing.brand_id,
    target_cases: body.target_cases ?? existing.target_cases,
    notes: body.notes !== undefined ? body.notes : existing.notes,
  };
  if (body.depot_id || body.brand_id) await validateTargetRefs(auth, { ...next, user_id: null });
  if (body.user_id && body.user_id !== existing.user_id) await assertAssignableUser(auth, body.user_id);
  await assertTargetUnique(next, id);
  await query(
    `update depot_sales_targets
        set period_year = $2, period_month = $3, depot_id = $4, user_id = $5, brand_id = $6, target_cases = $7, notes = $8
      where id = $1`,
    [id, next.period_year, next.period_month, next.depot_id, next.user_id, next.brand_id, next.target_cases, next.notes ?? null],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'sales_target.updated', entityType: 'depot_sales_target', entityId: id,
    details: { target_cases: { from: existing.target_cases, to: next.target_cases }, period: `${next.period_year}-${next.period_month}` },
  });
  res.json({ data: await loadTarget(id) });
});

router.delete('/targets/:id', requirePermission('sales_targets.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const existing = await queryOne<TargetScope & { target_cases: number }>(
    `select period_year, period_month, depot_id, user_id, brand_id, target_cases from depot_sales_targets where id = $1`,
    [id],
  );
  if (!existing) throw notFound('Target not found');
  await query(`delete from depot_sales_targets where id = $1`, [id]);
  await logActivity(req, {
    userId: auth.user.id, action: 'sales_target.deleted', entityType: 'depot_sales_target', entityId: id, details: existing,
  });
  res.json({ data: { id } });
});

const copySchema = z.object({
  from_year: yearSchema,
  from_month: monthSchema,
  to_year: yearSchema,
  to_month: monthSchema,
}).refine((v) => v.from_year !== v.to_year || v.from_month !== v.to_month, {
  message: 'Choose a different month to copy into', path: ['to_month'],
});

router.post('/targets/copy', requirePermission('sales_targets.update'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(copySchema, req.body);
  const source = await queryOne<{ count: number }>(
    `select count(*)::int as count from depot_sales_targets where period_year = $1 and period_month = $2`,
    [body.from_year, body.from_month],
  );
  const sourceCount = source?.count ?? 0;
  if (!sourceCount) throw badRequest('There are no targets in the month you are copying from');
  // Skips targets that already exist in the destination month (unique scope index) and
  // targets for depots / sales people that are no longer active.
  const inserted = await query<{ id: string }>(
    `insert into depot_sales_targets (period_year, period_month, user_id, depot_id, brand_id, target_cases, notes, created_by)
     select $3, $4, t.user_id, t.depot_id, t.brand_id, t.target_cases, t.notes, $5
       from depot_sales_targets t
       join government_depots d on d.id = t.depot_id and d.is_active
       left join users u on u.id = t.user_id
      where t.period_year = $1 and t.period_month = $2
        and (t.user_id is null or u.is_active)
     on conflict do nothing
     returning id`,
    [body.from_year, body.from_month, body.to_year, body.to_month, auth.user.id],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'sales_target.copied', entityType: 'depot_sales_target',
    details: { ...body, copied: inserted.length, skipped: sourceCount - inserted.length },
  });
  res.status(201).json({ data: { copied: inserted.length, skipped: sourceCount - inserted.length, source: sourceCount } });
});

// ---------------------------------------------------------------------------
// Achievement: targets vs actual government depot offtake
// ---------------------------------------------------------------------------

interface AchievementRow {
  id: string; period_year: number; period_month: number; user_id: string | null; user_name: string | null;
  depot_id: string; depot_name: string; region_id: string; region_name: string;
  brand_id: string | null; brand_name: string | null; target_cases: number; actual_cases: number; notes: string | null;
}

const pct = (actual: number, target: number) => (target > 0 ? Math.round((actual / target) * 1000) / 10 : 0);

router.get('/achievement', requirePermission('sales_targets.view'), async (req, res) => {
  const today = businessToday();
  const filters = parse(z.object({
    year: yearSchema.default(Number(today.slice(0, 4))),
    month: monthSchema.default(Number(today.slice(5, 7))),
    basis: z.enum(ACHIEVEMENT_BASIS).default('latest'),
    depot_id: optionalId,
    user_id: userFilterSchema,
  }), req.query);

  // Government depot sheets are dated within the month ("as on" day). Basis `latest` uses the most
  // recent sheet of the month (month-to-date snapshot); `sum` adds every sheet of the month (daily sheets).
  const reports = await query<{ id: string; period_day: number; period_label: string }>(
    `select id, period_day, period_label from government_reports
      where period_year = $1 and period_month = $2 order by period_day`,
    [filters.year, filters.month],
  );
  const used = filters.basis === 'sum' ? reports : reports.slice(-1);
  const reportIds = used.map((report) => report.id);

  const [rows, actuals] = await Promise.all([
    query<Omit<AchievementRow, 'actual_cases'>>(
      `select t.id, t.period_year, t.period_month, t.user_id, u.full_name as user_name, t.depot_id, d.name as depot_name,
              r.id as region_id, r.name as region_name, t.brand_id, b.name as brand_name, t.target_cases, t.notes
         from depot_sales_targets t
         join government_depots d on d.id = t.depot_id
         join government_regions r on r.id = d.region_id
         left join government_brands b on b.id = t.brand_id
         left join users u on u.id = t.user_id
        where t.period_year = $1 and t.period_month = $2
          and ($3::uuid is null or t.depot_id = $3)
          and ($4::text is null or ($4 = 'none' and t.user_id is null) or t.user_id::text = $4)
        order by r.sort_order, d.sort_order, d.name, u.full_name nulls first, b.sort_order nulls first`,
      [filters.year, filters.month, filters.depot_id ?? null, filters.user_id ?? null],
    ),
    reportIds.length
      ? query<{ depot_id: string; brand_id: string; quantity: number }>(
          `select depot_id, brand_id, sum(quantity) as quantity
             from government_report_entries where report_id = any($1::uuid[]) group by depot_id, brand_id`,
          [reportIds],
        )
      : Promise.resolve([] as { depot_id: string; brand_id: string; quantity: number }[]),
  ]);

  const actualMap = new Map<string, number>();
  const depotTotal = new Map<string, number>();
  for (const entry of actuals) {
    const quantity = Number(entry.quantity) || 0;
    actualMap.set(`${entry.depot_id}:${entry.brand_id}`, quantity);
    depotTotal.set(entry.depot_id, (depotTotal.get(entry.depot_id) ?? 0) + quantity);
  }
  const actualFor = (depotId: string, brandId: string | null) =>
    brandId ? (actualMap.get(`${depotId}:${brandId}`) ?? 0) : (depotTotal.get(depotId) ?? 0);

  const targets = rows.map((row) => {
    const actual = round2(actualFor(row.depot_id, row.brand_id));
    return { ...row, actual_cases: actual, achievement_pct: pct(actual, row.target_cases), gap_cases: round2(row.target_cases - actual) };
  });

  // Per-depot roll-up without double counting: depot-level targets win over per-person targets, and an
  // all-brands target wins over brand targets; actual offtake is counted once per depot / brand.
  const byDepot = new Map<string, typeof targets>();
  for (const row of targets) byDepot.set(row.depot_id, [...(byDepot.get(row.depot_id) ?? []), row]);
  const depots = [...byDepot.values()].map((list) => {
    const first = list[0]!;
    const depotLevel = list.filter((row) => !row.user_id);
    const level = depotLevel.length ? depotLevel : list;
    const allBrands = level.filter((row) => !row.brand_id);
    const chosen = allBrands.length ? allBrands : level;
    // Several people can share an all-brands (or brand) target at one depot; their targets add up
    // (split territory), while the depot's offtake is counted once.
    const target = round2(chosen.reduce((sum, row) => sum + row.target_cases, 0));
    const actual = round2(
      allBrands.length
        ? actualFor(first.depot_id, null)
        : [...new Set(chosen.map((row) => row.brand_id))].reduce((sum, brandId) => sum + actualFor(first.depot_id, brandId), 0),
    );
    return {
      depot_id: first.depot_id, depot_name: first.depot_name, region_name: first.region_name,
      target_cases: target, actual_cases: actual, achievement_pct: pct(actual, target), targets: list.length,
    };
  });

  const totalTarget = round2(depots.reduce((sum, depot) => sum + depot.target_cases, 0));
  const totalActual = round2(depots.reduce((sum, depot) => sum + depot.actual_cases, 0));
  res.json({
    data: {
      year: filters.year,
      month: filters.month,
      basis: filters.basis,
      reports: used.map(({ period_day, period_label }) => ({ period_day, period_label })),
      as_of: used.length ? used[used.length - 1]!.period_label : null,
      summary: {
        target_cases: totalTarget,
        actual_cases: totalActual,
        achievement_pct: pct(totalActual, totalTarget),
        depots: depots.length,
        depots_below_80: depots.filter((depot) => depot.achievement_pct < 80).length,
      },
      depots,
      targets,
    },
  });
});

// ---------------------------------------------------------------------------
// Beat plan visits
// ---------------------------------------------------------------------------

const VISIT_SELECT = `
  v.id, v.user_id, v.depot_id, v.outlet_name, v.planned_date, v.status, v.visited_at, v.outcome, v.follow_up_date,
  v.created_by, v.created_at, v.updated_at,
  u.full_name as user_name, d.name as depot_name, r.name as region_name, cu.full_name as created_by_name`;
const VISIT_FROM = `
  from beat_plan_visits v
  join users u on u.id = v.user_id
  join government_depots d on d.id = v.depot_id
  join government_regions r on r.id = d.region_id
  left join users cu on cu.id = v.created_by`;

const loadVisit = (id: string) => queryOne(`select ${VISIT_SELECT} ${VISIT_FROM} where v.id = $1`, [id]);

router.get('/visits', requirePermission('sales_targets.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    user_id: optionalId,
    depot_id: optionalId,
    status: z.preprocess((v) => (v === '' || v === 'all' ? undefined : v), z.enum(VISIT_STATUSES).optional()),
    from: z.preprocess((v) => (v === '' ? undefined : v), z.iso.date('Use YYYY-MM-DD').optional()),
    to: z.preprocess((v) => (v === '' ? undefined : v), z.iso.date('Use YYYY-MM-DD').optional()),
    search: z.string().trim().max(100).optional(),
  }), req.query);
  if (filters.from && filters.to && filters.from > filters.to) throw badRequest('The start date must be on or before the end date');

  const all = seesAllVisits(auth);
  const userFilter = all ? (filters.user_id ?? null) : auth.user.id;
  const visible = all ? await visibleUserIds(auth) : null;
  const where = `
    where ($1::uuid is null or v.user_id = $1)
      and ($2::uuid[] is null or v.user_id = any($2))
      and ($3::uuid is null or v.depot_id = $3)
      and ($4::text is null or v.status = $4)
      and ($5::date is null or v.planned_date >= $5)
      and ($6::date is null or v.planned_date <= $6)
      and ($7::text is null or v.outlet_name ilike '%' || $7 || '%' or d.name ilike '%' || $7 || '%' or v.outcome ilike '%' || $7 || '%')`;
  const params = [userFilter, visible, filters.depot_id ?? null, filters.status ?? null, filters.from ?? null, filters.to ?? null, filters.search || null];
  const [result, counts] = await Promise.all([
    pagedQuery({
      select: VISIT_SELECT,
      from: `${VISIT_FROM} ${where}`,
      orderBy: 'v.planned_date asc, u.full_name, d.name, v.created_at',
      params,
      page: filters.page,
      pageSize: filters.pageSize,
    }),
    query<{ status: VisitStatus; count: number }>(`select v.status, count(*)::int as count ${VISIT_FROM} ${where} group by v.status`, params),
  ]);
  const summary = Object.fromEntries(VISIT_STATUSES.map((status) => [status, counts.find((row) => row.status === status)?.count ?? 0]));
  res.json({ ...result, summary, scope: all ? 'all' : 'own' });
});

/** Visit planning window: a month back (late entries) to a year ahead. */
function assertPlanDate(date: string) {
  const today = businessToday();
  if (date < addDays(today, -31) || date > addDays(today, 366)) {
    throw badRequest('Plan visits within the last month or the next year', { planned_date: 'Date out of range' });
  }
}

const visitSchema = z.object({
  user_id: nullableId('Select a sales person').optional(),
  depot_id: z.guid('Select a depot'),
  outlet_name: nullableText(200),
  planned_date: z.iso.date('Enter the visit date'),
  follow_up_date: z.preprocess((v) => (v === '' ? null : v), z.iso.date('Use YYYY-MM-DD').nullable().optional()),
});

router.post('/visits', requirePermission('sales_targets.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(visitSchema, req.body);
  const userId = body.user_id ?? auth.user.id;
  await assertAssignableUser(auth, userId);
  await assertDepot(body.depot_id);
  assertPlanDate(body.planned_date);
  const row = await queryOne<{ id: string }>(
    `insert into beat_plan_visits (user_id, depot_id, outlet_name, planned_date, follow_up_date, status, created_by)
     values ($1,$2,$3,$4,$5,'planned',$6) returning id`,
    [userId, body.depot_id, body.outlet_name ?? null, body.planned_date, body.follow_up_date ?? null, auth.user.id],
  );
  if (!row) throw new Error('Visit insert failed');
  await logActivity(req, {
    userId: auth.user.id, action: 'beat_visit.planned', entityType: 'beat_plan_visit', entityId: row.id,
    details: { user_id: userId, depot_id: body.depot_id, planned_date: body.planned_date, outlet: body.outlet_name ?? null },
  });
  res.status(201).json({ data: await loadVisit(row.id) });
});

async function loadVisitForChange(auth: AuthContext, id: string) {
  const visit = await queryOne<{ id: string; user_id: string; status: VisitStatus; planned_date: string; depot_id: string }>(
    `select id, user_id, status, planned_date, depot_id from beat_plan_visits where id = $1`,
    [id],
  );
  if (!visit) throw notFound('Visit not found');
  if (visit.user_id !== auth.user.id) {
    if (!isManager(auth)) throw forbidden('You can only change your own visits');
    const visible = await visibleUserIds(auth);
    if (visible && !visible.includes(visit.user_id)) throw forbidden('You do not have access to this visit');
  }
  return visit;
}

const visitPatchSchema = visitSchema.partial().extend({
  status: z.enum(['planned', 'missed', 'cancelled'] as const).optional(),
  outcome: nullableText(2000),
});

router.patch('/visits/:id', requirePermission('sales_targets.create'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(visitPatchSchema, req.body);
  const existing = await loadVisitForChange(auth, id);

  if (body.user_id && body.user_id !== existing.user_id) await assertAssignableUser(auth, body.user_id);
  if (body.depot_id && body.depot_id !== existing.depot_id) await assertDepot(body.depot_id);
  if (body.planned_date && body.planned_date !== existing.planned_date) assertPlanDate(body.planned_date);
  if (body.status === 'missed' && (body.planned_date ?? existing.planned_date) > businessToday()) {
    throw badRequest('A visit can only be marked missed on or after its planned date');
  }

  await query(
    `update beat_plan_visits
        set user_id = coalesce($2, user_id),
            depot_id = coalesce($3, depot_id),
            outlet_name = case when $4::boolean then $5 else outlet_name end,
            planned_date = coalesce($6::date, planned_date),
            follow_up_date = case when $7::boolean then $8::date else follow_up_date end,
            outcome = case when $9::boolean then $10 else outcome end,
            status = coalesce($11, status),
            visited_at = case when $11::text is not null then null else visited_at end
      where id = $1`,
    [
      id,
      body.user_id ?? null,
      body.depot_id ?? null,
      body.outlet_name !== undefined, body.outlet_name ?? null,
      body.planned_date ?? null,
      body.follow_up_date !== undefined, body.follow_up_date ?? null,
      body.outcome !== undefined, body.outcome ?? null,
      body.status ?? null,
    ],
  );
  await logActivity(req, {
    userId: auth.user.id,
    action: body.status && body.status !== existing.status ? `beat_visit.${body.status}` : 'beat_visit.updated',
    entityType: 'beat_plan_visit', entityId: id,
    details: { status: { from: existing.status, to: body.status ?? existing.status }, planned_date: body.planned_date ?? existing.planned_date },
  });
  res.json({ data: await loadVisit(id) });
});

const completeSchema = z.object({
  outcome: z.string().trim().min(2, 'Describe the outcome of the visit').max(2000),
  outlet_name: nullableText(200),
  follow_up_date: z.preprocess((v) => (v === '' ? null : v), z.iso.date('Use YYYY-MM-DD').nullable().optional()),
});

router.post('/visits/:id/complete', requirePermission('sales_targets.create'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(completeSchema, req.body);
  const existing = await loadVisitForChange(auth, id);
  if (existing.status === 'cancelled') throw conflict('This visit was cancelled — plan it again first');
  if (existing.planned_date > businessToday()) throw badRequest('A future visit cannot be marked visited yet');
  if (body.follow_up_date && body.follow_up_date < existing.planned_date) {
    throw badRequest('The follow-up date must be after the visit', { follow_up_date: 'Must be after the visit date' });
  }
  await query(
    `update beat_plan_visits
        set status = 'visited', visited_at = coalesce(visited_at, now()), outcome = $2,
            outlet_name = coalesce($3, outlet_name), follow_up_date = $4
      where id = $1`,
    [id, body.outcome, body.outlet_name ?? null, body.follow_up_date ?? null],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'beat_visit.visited', entityType: 'beat_plan_visit', entityId: id,
    details: { follow_up_date: body.follow_up_date ?? null },
  });
  res.json({ data: await loadVisit(id) });
});

router.delete('/visits/:id', requirePermission('sales_targets.create'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const visit = await queryOne<{ user_id: string; status: VisitStatus; planned_date: string; depot_id: string }>(
    `select user_id, status, planned_date, depot_id from beat_plan_visits where id = $1`,
    [id],
  );
  if (!visit) throw notFound('Visit not found');
  if (visit.user_id !== auth.user.id) {
    if (!hasPermission(auth, 'sales_targets.update') && !hasPermission(auth, 'sales_targets.delete')) {
      throw forbidden('You can only delete your own visits');
    }
    const visible = await visibleUserIds(auth);
    if (visible && !visible.includes(visit.user_id)) throw forbidden('You do not have access to this visit');
  }
  if (visit.status !== 'planned') throw conflict('Only planned visits can be deleted — cancel or keep completed visits for the record');
  await query(`delete from beat_plan_visits where id = $1`, [id]);
  await logActivity(req, {
    userId: auth.user.id, action: 'beat_visit.deleted', entityType: 'beat_plan_visit', entityId: id, details: visit,
  });
  res.json({ data: { id } });
});

export default router;
