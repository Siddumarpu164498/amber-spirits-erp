import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { resolveDateRange } from '../../lib/dates.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { pagedQuery, round2 } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';

const router = Router();

type Auth = ReturnType<typeof getAuth>;

/** Commission and incentive rules are company policy: only head-office users may change them. */
function assertPolicyAdmin(auth: Auth) {
  if (!auth.isCompanyWide) throw forbidden('Only head-office administrators can configure commission rules');
}

/** Net sales per employee (through their linked login) and per branch in a window. */
const EMPLOYEE_SALES_SQL = `
  select e.id as employee_id, e.full_name, e.employee_code, e.branch_id, b.name as branch_name,
         coalesce(sum(s.total_amount - s.refunded_amount), 0) as net_sales, count(s.id)::int as bills
    from employees e
    join branches b on b.id = e.branch_id
    left join sales s on s.cashier_user_id = e.user_id and s.branch_id = e.branch_id and s.status <> 'void'
                     and s.sale_date >= $2::date and s.sale_date < $3::date + 1
   where e.user_id is not null and ($1::uuid[] is null or e.branch_id = any($1))
     and (e.status in ('active', 'on_leave') or s.id is not null)
   group by e.id, b.name`;
const BRANCH_SALES_SQL = `
  select b.id as branch_id, b.name as branch_name, b.code,
         coalesce(sum(s.total_amount - s.refunded_amount), 0) as net_sales, count(s.id)::int as bills
    from branches b
    left join sales s on s.branch_id = b.id and s.status <> 'void' and s.sale_date >= $2::date and s.sale_date < $3::date + 1
   where ($1::uuid[] is null or b.id = any($1)) and b.status <> 'closed'
   group by b.id`;

/** Sum of targets that fall inside the window, so monthly targets add up for longer ranges. */
const TARGETS_SQL = `
  select target_type, branch_id, employee_id, sum(target_amount) as target_amount
    from sales_targets
   where period_start >= $2 and period_end <= $3 and ($1::uuid[] is null or branch_id = any($1))
   group by 1, 2, 3`;
/**
 * Leaderboard variant: a target (or commission period) counts when it starts inside the window, so the
 * month in progress ("this month" = 1st to today) still shows its full-month target and commissions.
 */
const TARGETS_STARTING_SQL = `
  select target_type, branch_id, employee_id, sum(target_amount) as target_amount
    from sales_targets
   where period_start >= $2 and period_start <= $3 and ($1::uuid[] is null or branch_id = any($1))
   group by 1, 2, 3`;

interface TargetRow { target_type: string; branch_id: string; employee_id: string | null; target_amount: number }

router.get('/performance', requirePermission('commissions.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const range = resolveDateRange(req.query, 'this_month');
  const params = [branchIds, range.from, range.to];
  const [employees, branches, targets, commissions, monthly] = await Promise.all([
    query<{ employee_id: string; branch_id: string; net_sales: number; bills: number }>(`${EMPLOYEE_SALES_SQL} order by net_sales desc`, params),
    query<{ branch_id: string; net_sales: number }>(`${BRANCH_SALES_SQL} order by net_sales desc`, params),
    query<TargetRow>(TARGETS_STARTING_SQL, params),
    query<{ employee_id: string | null; branch_id: string; record_type: string; amount: number }>(
      `select employee_id, branch_id, record_type, sum(commission_amount) as amount from commission_records
        where status <> 'cancelled' and period_start >= $2 and period_start <= $3 and ($1::uuid[] is null or branch_id = any($1))
        group by 1, 2, 3`,
      params,
    ),
    query(
      `select to_char(date_trunc('month', s.sale_date), 'YYYY-MM') as month, b.name as branch_name,
              coalesce(sum(s.total_amount - s.refunded_amount), 0) as net_sales
         from sales s join branches b on b.id = s.branch_id
        where s.status <> 'void' and ($1::uuid[] is null or s.branch_id = any($1))
          and s.sale_date >= date_trunc('month', $2::date) - interval '5 months' and s.sale_date < $3::date + 1
        group by 1, 2 order by 1`,
      params,
    ),
  ]);
  const targetFor = (type: string, branchId: string, employeeId: string | null) =>
    targets.find((t) => t.target_type === type && t.branch_id === branchId && t.employee_id === employeeId)?.target_amount ?? null;
  const earnedFor = (type: string, branchId: string, employeeId: string | null) =>
    commissions.filter((c) => c.record_type === type && c.branch_id === branchId && c.employee_id === employeeId).reduce((sum, c) => sum + c.amount, 0);
  const withTarget = <T extends { net_sales: number }>(row: T, target: number | null, earned: number) => ({
    ...row, target_amount: target, commission_earned: round2(earned),
    achievement_percent: target ? round2((row.net_sales / target) * 100) : null,
  });

  res.json({
    data: {
      range,
      employees: employees.map((row, index) => ({ rank: index + 1, ...withTarget(row, targetFor('employee', row.branch_id, row.employee_id), earnedFor('employee', row.branch_id, row.employee_id)) })),
      branches: branches.map((row, index) => ({ rank: index + 1, ...withTarget(row, targetFor('branch', row.branch_id, null), earnedFor('branch', row.branch_id, null)) })),
      monthly,
    },
  });
});

// ---------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------

const ruleSchema = z.object({
  name: z.string().trim().min(2, 'Name is required').max(100),
  applies_to: z.enum(['employee', 'branch']),
  branch_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  rate_type: z.enum(['percentage', 'fixed']),
  rate: z.coerce.number().min(0, 'Rate cannot be negative').max(10_000_000),
  min_sales: z.coerce.number().min(0).max(999_999_999).default(0),
  requires_target: z.boolean().default(false),
  is_active: z.boolean().default(true),
}).refine((value) => value.rate_type !== 'percentage' || value.rate <= 100, { message: 'Percentages cannot exceed 100', path: ['rate'] });

router.get('/rules', requirePermission('commissions.view'), async (_req, res) => {
  const rows = await query(
    `select r.*, b.name as branch_name, u.full_name as created_by_name from commission_rules r
       left join branches b on b.id = r.branch_id left join users u on u.id = r.created_by
      order by r.is_active desc, r.name`,
  );
  res.json({ data: rows });
});

router.post('/rules', requirePermission('commissions.create'), async (req, res) => {
  const auth = getAuth(req);
  assertPolicyAdmin(auth);
  const body = parse(ruleSchema, req.body);
  const row = await queryOne<{ id: string }>(
    `insert into commission_rules (name, applies_to, branch_id, rate_type, rate, min_sales, requires_target, is_active, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [body.name, body.applies_to, body.branch_id ?? null, body.rate_type, body.rate, body.min_sales, body.requires_target, body.is_active, auth.user.id],
  );
  await logActivity(req, { userId: auth.user.id, action: 'commission_rule.created', entityType: 'commission_rule', entityId: row?.id, details: body });
  res.status(201).json({ data: row });
});

router.put('/rules/:id', requirePermission('commissions.update'), async (req, res) => {
  const auth = getAuth(req);
  assertPolicyAdmin(auth);
  const id = parse(uuidParam, req.params.id);
  const body = parse(ruleSchema, req.body);
  const existing = await queryOne(`select * from commission_rules where id = $1`, [id]);
  if (!existing) throw notFound('Rule not found');
  await query(
    `update commission_rules set name=$2, applies_to=$3, branch_id=$4, rate_type=$5, rate=$6, min_sales=$7, requires_target=$8, is_active=$9 where id = $1`,
    [id, body.name, body.applies_to, body.branch_id ?? null, body.rate_type, body.rate, body.min_sales, body.requires_target, body.is_active],
  );
  await logActivity(req, { userId: auth.user.id, action: 'commission_rule.updated', entityType: 'commission_rule', entityId: id, details: { before: existing, after: body } });
  res.json({ data: { id } });
});

router.delete('/rules/:id', requirePermission('commissions.delete'), async (req, res) => {
  const auth = getAuth(req);
  assertPolicyAdmin(auth);
  const id = parse(uuidParam, req.params.id);
  const used = await queryOne(`select 1 from commission_records where rule_id = $1 and status <> 'cancelled' limit 1`, [id]);
  if (used) throw conflict('Commissions were calculated with this rule. Deactivate it instead.');
  const row = await queryOne<{ name: string }>(`delete from commission_rules where id = $1 returning name`, [id]);
  if (!row) throw notFound('Rule not found');
  await logActivity(req, { userId: auth.user.id, action: 'commission_rule.deleted', entityType: 'commission_rule', entityId: id, details: { name: row.name } });
  res.json({ data: { id } });
});

// ---------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------

const targetSchema = z.object({
  target_type: z.enum(['employee', 'branch']),
  branch_id: z.guid('Select a branch'),
  employee_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  period_start: z.iso.date('Choose the start date'),
  period_end: z.iso.date('Choose the end date'),
  target_amount: z.coerce.number().positive('Target must be greater than zero').max(9_999_999_999),
}).refine((v) => v.period_end >= v.period_start, { message: 'End must be on or after start', path: ['period_end'] })
  .refine((v) => v.target_type === 'branch' || v.employee_id, { message: 'Select the employee', path: ['employee_id'] });

router.get('/targets', requirePermission('commissions.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const range = resolveDateRange(req.query, 'this_year');
  const rows = await query(
    `select t.*, b.name as branch_name, e.full_name as employee_name, e.employee_code,
            (select coalesce(sum(s.total_amount - s.refunded_amount), 0) from sales s
              where s.status <> 'void' and s.branch_id = t.branch_id and s.sale_date >= t.period_start and s.sale_date < t.period_end + 1
                and (t.employee_id is null or s.cashier_user_id = e.user_id)) as achieved
       from sales_targets t join branches b on b.id = t.branch_id left join employees e on e.id = t.employee_id
      where ($1::uuid[] is null or t.branch_id = any($1)) and t.period_end >= $2 and t.period_start <= $3
      order by t.period_start desc, b.name, e.full_name`,
    [branchIds, range.from, range.to],
  );
  res.json({ data: rows, range });
});

async function validateTarget(auth: Auth, body: z.infer<typeof targetSchema>) {
  assertBranchAccess(auth, body.branch_id);
  if (body.target_type === 'branch') {
    assertPolicyAdmin(auth);
    body.employee_id = null;
  } else {
    const employee = await queryOne<{ branch_id: string }>(`select branch_id from employees where id = $1`, [body.employee_id]);
    if (!employee || employee.branch_id !== body.branch_id) throw badRequest('That employee does not work in this branch', { employee_id: 'Invalid' });
  }
}

router.post('/targets', requirePermission('commissions.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(targetSchema, req.body);
  await validateTarget(auth, body);
  const row = await queryOne<{ id: string }>(
    `insert into sales_targets (target_type, branch_id, employee_id, period_start, period_end, target_amount, created_by)
     values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [body.target_type, body.branch_id, body.employee_id ?? null, body.period_start, body.period_end, body.target_amount, auth.user.id],
  );
  await logActivity(req, { userId: auth.user.id, action: 'sales_target.created', entityType: 'sales_target', entityId: row?.id, branchId: body.branch_id, details: body });
  res.status(201).json({ data: row });
});

router.put('/targets/:id', requirePermission('commissions.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(targetSchema, req.body);
  const existing = await queryOne<{ branch_id: string; target_type: string }>(`select branch_id, target_type from sales_targets where id = $1`, [id]);
  if (!existing) throw notFound('Target not found');
  assertBranchAccess(auth, existing.branch_id);
  if (existing.target_type === 'branch') assertPolicyAdmin(auth);
  await validateTarget(auth, body);
  await query(
    `update sales_targets set target_type=$2, branch_id=$3, employee_id=$4, period_start=$5, period_end=$6, target_amount=$7 where id = $1`,
    [id, body.target_type, body.branch_id, body.employee_id ?? null, body.period_start, body.period_end, body.target_amount],
  );
  await logActivity(req, { userId: auth.user.id, action: 'sales_target.updated', entityType: 'sales_target', entityId: id, branchId: body.branch_id, details: body });
  res.json({ data: { id } });
});

router.delete('/targets/:id', requirePermission('commissions.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const existing = await queryOne<{ branch_id: string; target_type: string }>(`select branch_id, target_type from sales_targets where id = $1`, [id]);
  if (!existing) throw notFound('Target not found');
  assertBranchAccess(auth, existing.branch_id);
  if (existing.target_type === 'branch') assertPolicyAdmin(auth);
  await query(`delete from sales_targets where id = $1`, [id]);
  await logActivity(req, { userId: auth.user.id, action: 'sales_target.deleted', entityType: 'sales_target', entityId: id, branchId: existing.branch_id });
  res.json({ data: { id } });
});

// ---------------------------------------------------------------------
// Calculation and payout records
// ---------------------------------------------------------------------

const calculateSchema = z.object({
  period_start: z.iso.date('Choose the start date'),
  period_end: z.iso.date('Choose the end date'),
  branch_id: z.preprocess((v) => (v === '' || v === 'all' ? null : v), z.guid().nullable().optional()),
}).refine((v) => v.period_end >= v.period_start, { message: 'End must be on or after start', path: ['period_end'] });

/**
 * Calculates commissions for a period from the active rules. Pending records for the same
 * rule/period are recalculated; approved or paid records are never changed.
 */
router.post('/calculate', requirePermission('commissions.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(calculateSchema, req.body);
  const branchIds = resolveBranchFilter(auth, body.branch_id ?? undefined);
  const result = await withTransaction(async (client) => {
    const rules = await query<{ id: string; name: string; applies_to: 'employee' | 'branch'; branch_id: string | null; rate_type: string; rate: number; min_sales: number; requires_target: boolean }>(
      `select * from commission_rules where is_active and ($1::uuid[] is null or branch_id is null or branch_id = any($1))`, [branchIds], client,
    );
    if (rules.length === 0) throw conflict('No active commission rules. Configure a rule first.');
    const params = [branchIds, body.period_start, body.period_end];
    const employees = await query<{ employee_id: string; full_name: string; branch_id: string; net_sales: number }>(EMPLOYEE_SALES_SQL, params, client);
    const branches = await query<{ branch_id: string; branch_name: string; net_sales: number }>(BRANCH_SALES_SQL, params, client);
    const targets = await query<TargetRow>(TARGETS_SQL, params, client);
    const locked = await query<{ rule_id: string; branch_id: string; employee_id: string | null }>(
      `select rule_id, branch_id, employee_id from commission_records
        where status in ('approved', 'paid') and period_start = $1 and period_end = $2`,
      [body.period_start, body.period_end], client,
    );
    await client.query(
      `delete from commission_records where status = 'pending' and period_start = $1 and period_end = $2
         and rule_id = any($3) and ($4::uuid[] is null or branch_id = any($4))`,
      [body.period_start, body.period_end, rules.map((r) => r.id), branchIds],
    );

    let created = 0;
    let total = 0;
    for (const rule of rules) {
      const subjects = rule.applies_to === 'employee'
        ? employees.map((e) => ({ branch_id: e.branch_id, employee_id: e.employee_id as string | null, net_sales: e.net_sales }))
        : branches.map((b) => ({ branch_id: b.branch_id, employee_id: null as string | null, net_sales: b.net_sales }));
      for (const subject of subjects) {
        if (rule.branch_id && subject.branch_id !== rule.branch_id) continue;
        if (locked.some((l) => l.rule_id === rule.id && l.branch_id === subject.branch_id && l.employee_id === subject.employee_id)) continue;
        if (subject.net_sales <= 0 || subject.net_sales < rule.min_sales) continue;
        const target = targets.find((t) => t.target_type === rule.applies_to && t.branch_id === subject.branch_id && t.employee_id === subject.employee_id)?.target_amount ?? null;
        if (rule.requires_target && (!target || subject.net_sales < target)) continue;
        const amount = rule.rate_type === 'percentage' ? round2((subject.net_sales * rule.rate) / 100) : round2(rule.rate);
        if (amount <= 0) continue;
        await client.query(
          `insert into commission_records (branch_id, employee_id, record_type, rule_id, competition_name, period_start, period_end,
                                           sales_amount, commission_rate, commission_amount, target_amount, achievement_percent, status)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'pending')`,
          [subject.branch_id, subject.employee_id, rule.applies_to, rule.id, rule.name, body.period_start, body.period_end,
            subject.net_sales, rule.rate_type === 'percentage' ? rule.rate : 0, amount, target,
            target ? round2((subject.net_sales / target) * 100) : null],
        );
        created += 1;
        total += amount;
      }
    }

    // Rank employees by sales within the period for the leaderboard.
    await client.query(
      `update commission_records c set rank_position = r.rank from (
         select id, dense_rank() over (partition by rule_id order by sales_amount desc) as rank
           from commission_records where period_start = $1 and period_end = $2 and status <> 'cancelled'
       ) r where r.id = c.id`,
      [body.period_start, body.period_end],
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'commission.calculated', entityType: 'commission', branchId: body.branch_id ?? null,
      details: { period_start: body.period_start, period_end: body.period_end, records: created, total: round2(total) },
    }, client);
    return { created, total: round2(total), skipped_locked: locked.length };
  });
  res.json({ data: result });
});

router.get('/records', requirePermission('commissions.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    status: z.enum(['pending', 'approved', 'paid', 'cancelled']).optional(),
    record_type: z.enum(['employee', 'branch']).optional(),
    employee_id: z.guid().optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const range = resolveDateRange(req.query, 'this_year');
  const where = `
    where ($1::uuid[] is null or c.branch_id = any($1)) and c.period_end >= $2 and c.period_start <= $3
      and ($4::text is null or c.status = $4) and ($5::text is null or c.record_type = $5) and ($6::uuid is null or c.employee_id = $6)`;
  const params = [branchIds, range.from, range.to, filters.status ?? null, filters.record_type ?? null, filters.employee_id ?? null];
  const [result, totals] = await Promise.all([
    pagedQuery({
      select: `c.*, b.name as branch_name, e.full_name as employee_name, e.employee_code, r.name as rule_name, r.rate_type, u.full_name as approved_by_name`,
      from: `from commission_records c join branches b on b.id = c.branch_id left join employees e on e.id = c.employee_id
             left join commission_rules r on r.id = c.rule_id left join users u on u.id = c.approved_by ${where}`,
      orderBy: 'c.period_start desc, c.commission_amount desc',
      params,
      page: filters.page,
      pageSize: filters.pageSize,
    }),
    query(`select c.status, count(*)::int as count, coalesce(sum(c.commission_amount), 0) as amount from commission_records c ${where} group by 1`, params),
  ]);
  res.json({ ...result, totals, range });
});

router.post('/records/:id/decision', requirePermission('commissions.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({ decision: z.enum(['approve', 'pay', 'cancel']), notes: nullableText(500) }), req.body);
  const record = await queryOne<{ branch_id: string; status: string; commission_amount: number; employee_id: string | null }>(
    `select branch_id, status, commission_amount, employee_id from commission_records where id = $1`, [id],
  );
  if (!record) throw notFound('Commission record not found');
  assertBranchAccess(auth, record.branch_id);
  assertPolicyAdmin(auth);
  const allowed: Record<string, string[]> = { approve: ['pending'], pay: ['approved'], cancel: ['pending', 'approved'] };
  if (!allowed[body.decision]!.includes(record.status)) throw conflict(`A ${record.status} commission cannot be ${body.decision === 'pay' ? 'paid' : `${body.decision}d`}`);
  if (body.decision === 'cancel' && !body.notes) throw badRequest('Give a reason', { notes: 'Required' });
  const status = body.decision === 'approve' ? 'approved' : body.decision === 'pay' ? 'paid' : 'cancelled';
  await query(
    `update commission_records set status = $2, approved_by = case when $2 = 'approved' then $3 else approved_by end,
            paid_at = case when $2 = 'paid' then now() else paid_at end, notes = coalesce($4, notes) where id = $1`,
    [id, status, auth.user.id, body.notes ?? null],
  );
  await logActivity(req, {
    userId: auth.user.id, action: `commission.${status}`, entityType: 'commission', entityId: id, branchId: record.branch_id,
    details: { amount: record.commission_amount, notes: body.notes },
  });
  res.json({ data: { id, status } });
});

export default router;
