import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { businessToday, resolveDateRange } from '../../lib/dates.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';

const router = Router();

const optionalUuid = z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional());
const optionalDate = z.preprocess((v) => (v === '' ? null : v), z.iso.date('Use YYYY-MM-DD').nullable().optional());

const employeeSchema = z.object({
  branch_id: z.guid('Select a branch'),
  employee_code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,20}$/, 'Use 2-20 letters, numbers or hyphens'),
  full_name: z.string().trim().min(2, 'Name is required').max(150),
  phone: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^[0-9+\-\s]{7,20}$/, 'Enter a valid phone number').nullable().optional()),
  email: z.preprocess((v) => (v === '' ? null : v), z.email('Enter a valid email').nullable().optional()),
  designation: nullableText(80),
  department: nullableText(80),
  date_of_joining: optionalDate,
  monthly_salary: z.coerce.number().min(0, 'Salary cannot be negative').max(99_999_999),
  address: nullableText(500),
  emergency_contact: nullableText(150),
  shift_id: optionalUuid,
  user_id: optionalUuid,
});

const EMPLOYEE_SELECT = `
  e.*, b.name as branch_name, b.code as branch_code, sh.name as shift_name, sh.start_time as shift_start, sh.end_time as shift_end,
  u.username, u.is_active as user_active, r.name as role_name,
  ta.status as today_status, ta.check_in as today_check_in, ta.check_out as today_check_out`;
const EMPLOYEE_FROM = `
  from employees e
  join branches b on b.id = e.branch_id
  left join shifts sh on sh.id = e.shift_id
  left join users u on u.id = e.user_id
  left join roles r on r.id = u.role_id
  left join attendance ta on ta.employee_id = e.id and ta.attendance_date = $1::date`;

router.get('/', requirePermission('employees.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
    status: z.enum(['active', 'on_leave', 'resigned', 'terminated']).optional(),
    designation: z.string().trim().max(80).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const where = `
    where ($2::uuid[] is null or e.branch_id = any($2))
      and ($3::text is null or e.full_name ilike '%' || $3 || '%' or e.employee_code ilike '%' || $3 || '%' or e.phone ilike '%' || $3 || '%')
      and ($4::text is null or e.status = $4)
      and ($5::text is null or e.designation ilike $5)`;
  const params = [businessToday(), branchIds, filters.search || null, filters.status ?? null, filters.designation || null];
  const [result, summary, designations] = await Promise.all([
    pagedQuery({ select: EMPLOYEE_SELECT, from: `${EMPLOYEE_FROM} ${where}`, orderBy: 'e.full_name', params, page: filters.page, pageSize: filters.pageSize }),
    queryOne(
      `select count(*) filter (where e.status = 'active')::int as active, count(*) filter (where e.status = 'on_leave')::int as on_leave,
              count(*) filter (where e.status in ('resigned', 'terminated'))::int as inactive,
              count(*) filter (where ta.check_in is not null)::int as checked_in_today,
              coalesce(sum(e.monthly_salary) filter (where e.status in ('active', 'on_leave')), 0) as monthly_payroll
       ${EMPLOYEE_FROM} where ($2::uuid[] is null or e.branch_id = any($2))`,
      [businessToday(), branchIds],
    ),
    query(`select distinct designation from employees where designation is not null and ($1::uuid[] is null or branch_id = any($1)) order by 1`, [branchIds]),
  ]);
  res.json({ ...result, summary, designations: designations.map((row) => (row as { designation: string }).designation) });
});

// Attendance users (e.g. Sales) need this list to find their own employee record for check-in/out;
// it exposes nothing beyond the names already shown on the attendance sheet they can view.
router.get('/options', requireAnyPermission('employees.view', 'attendance.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const rows = await query(
    `select e.id, e.employee_code, e.full_name, e.branch_id, e.designation, e.user_id, b.name as branch_name
       from employees e join branches b on b.id = e.branch_id
      where e.status in ('active', 'on_leave') and ($1::uuid[] is null or e.branch_id = any($1))
      order by e.full_name`,
    [branchIds],
  );
  res.json({ data: rows });
});

/** Login accounts in a branch that are not yet linked to an employee record. */
router.get('/linkable-users', requirePermission('employees.create'), async (req, res) => {
  const auth = getAuth(req);
  const branchId = parse(uuidParam, req.query.branch_id);
  assertBranchAccess(auth, branchId);
  const rows = await query(
    `select u.id, u.full_name, u.username, r.name as role_name from users u
       join roles r on r.id = u.role_id
       join user_branches ub on ub.user_id = u.id and ub.branch_id = $1
      where not exists (select 1 from employees e where e.user_id = u.id)
      order by u.full_name`,
    [branchId],
  );
  res.json({ data: rows });
});

async function loadEmployee(id: string) {
  return queryOne<{ id: string; branch_id: string; user_id: string | null; status: string; full_name: string }>(
    `select ${EMPLOYEE_SELECT} ${EMPLOYEE_FROM} where e.id = $2`, [businessToday(), id],
  );
}

router.get('/:id', requirePermission('employees.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const employee = await loadEmployee(id);
  if (!employee) throw notFound('Employee not found');
  assertBranchAccess(auth, employee.branch_id);
  res.json({ data: employee });
});

/** Sales handled, money collected, attendance, logins and audited actions for one employee. */
router.get('/:id/activity', requirePermission('employees.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const employee = await loadEmployee(id);
  if (!employee) throw notFound('Employee not found');
  assertBranchAccess(auth, employee.branch_id);
  const range = resolveDateRange(req.query, 'this_month');
  const userId = employee.user_id;

  const [sales, payments, attendance, leaves, logins, actions, dailySales] = await Promise.all([
    queryOne(
      `select count(*) filter (where status <> 'void')::int as bills,
              coalesce(sum(total_amount - refunded_amount) filter (where status <> 'void'), 0) as net_sales,
              coalesce(sum(total_amount - refunded_amount - (tax_amount - refunded_tax) - cost_amount) filter (where status <> 'void'), 0) as gross_profit,
              count(*) filter (where status = 'void')::int as voided
         from sales where cashier_user_id = $1 and sale_date >= $2::date and sale_date < $3::date + 1`,
      [userId, range.from, range.to],
    ),
    queryOne(
      `select count(*)::int as count, coalesce(sum(amount) filter (where direction = 'in'), 0) as collected,
              coalesce(sum(amount) filter (where direction = 'out'), 0) as paid_out
         from payments where created_by = $1 and status = 'completed' and payment_date >= $2::date and payment_date < $3::date + 1`,
      [userId, range.from, range.to],
    ),
    query(
      `select a.attendance_date, a.status, a.check_in, a.check_out, a.notes, sh.name as shift_name,
              round(extract(epoch from (a.check_out - a.check_in)) / 3600.0, 2) as hours
         from attendance a left join shifts sh on sh.id = a.shift_id
        where a.employee_id = $1 and a.attendance_date between $2 and $3 order by a.attendance_date desc`,
      [id, range.from, range.to],
    ),
    query(`select * from employee_leaves where employee_id = $1 order by start_date desc limit 20`, [id]),
    userId
      ? query(`select success, failure_reason, ip_address, user_agent, portal, created_at from login_history where user_id = $1 order by created_at desc limit 25`, [userId])
      : Promise.resolve([]),
    userId
      ? query(
        `select a.action, a.entity_type, a.entity_id, a.details, a.created_at, b.name as branch_name
           from activity_logs a left join branches b on b.id = a.branch_id
          where a.user_id = $1 and a.created_at >= $2::date and a.created_at < $3::date + 1
          order by a.created_at desc limit 50`,
        [userId, range.from, range.to],
      )
      : Promise.resolve([]),
    query(
      `select to_char(date_trunc('day', sale_date), 'YYYY-MM-DD') as day, count(*)::int as bills,
              coalesce(sum(total_amount - refunded_amount), 0) as net_sales
         from sales where cashier_user_id = $1 and status <> 'void' and sale_date >= $2::date and sale_date < $3::date + 1
        group by 1 order by 1`,
      [userId, range.from, range.to],
    ),
  ]);

  const attendanceSummary = (attendance as Array<{ status: string; hours: number | null }>).reduce<Record<string, number>>((acc, row) => {
    acc[row.status] = (acc[row.status] ?? 0) + 1;
    acc.hours = Math.round(((acc.hours ?? 0) + (row.hours ?? 0)) * 100) / 100;
    return acc;
  }, {});

  res.json({
    data: {
      range, linked_user: Boolean(userId), sales, payments, daily_sales: dailySales,
      attendance, attendance_summary: attendanceSummary, leaves, logins, actions,
    },
  });
});

async function validateLinks(body: z.infer<typeof employeeSchema>, employeeId: string | null) {
  if (body.shift_id) {
    const shift = await queryOne<{ branch_id: string | null; is_active: boolean }>(`select branch_id, is_active from shifts where id = $1`, [body.shift_id]);
    if (!shift || !shift.is_active || (shift.branch_id && shift.branch_id !== body.branch_id)) {
      throw badRequest('Select an active shift for this branch', { shift_id: 'Invalid shift' });
    }
  }
  if (body.user_id) {
    const user = await queryOne<{ ok: boolean; taken: boolean }>(
      `select exists (select 1 from user_branches where user_id = $1 and branch_id = $2) as ok,
              exists (select 1 from employees where user_id = $1 and ($3::uuid is null or id <> $3)) as taken`,
      [body.user_id, body.branch_id, employeeId],
    );
    if (!user?.ok) throw badRequest('That login account does not belong to this branch', { user_id: 'Invalid account' });
    if (user.taken) throw conflict('That login account is already linked to another employee');
  }
}

router.post('/', requirePermission('employees.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(employeeSchema, req.body);
  assertBranchAccess(auth, body.branch_id);
  await validateLinks(body, null);
  const row = await queryOne<{ id: string }>(
    `insert into employees (branch_id, employee_code, full_name, phone, email, designation, department, date_of_joining,
                            monthly_salary, address, emergency_contact, shift_id, user_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
    [body.branch_id, body.employee_code, body.full_name, body.phone ?? null, body.email ?? null, body.designation ?? null,
      body.department ?? null, body.date_of_joining ?? null, body.monthly_salary, body.address ?? null, body.emergency_contact ?? null,
      body.shift_id ?? null, body.user_id ?? null],
  );
  if (!row) throw new Error('Employee insert failed');
  await logActivity(req, {
    userId: auth.user.id, action: 'employee.created', entityType: 'employee', entityId: row.id, branchId: body.branch_id,
    details: { code: body.employee_code, name: body.full_name },
  });
  res.status(201).json({ data: await loadEmployee(row.id) });
});

router.put('/:id', requirePermission('employees.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(employeeSchema, req.body);
  const existing = await queryOne<{ branch_id: string; monthly_salary: number }>(`select branch_id, monthly_salary from employees where id = $1`, [id]);
  if (!existing) throw notFound('Employee not found');
  assertBranchAccess(auth, existing.branch_id);
  assertBranchAccess(auth, body.branch_id);
  await validateLinks(body, id);
  await query(
    `update employees set branch_id=$2, employee_code=$3, full_name=$4, phone=$5, email=$6, designation=$7, department=$8,
            date_of_joining=$9, monthly_salary=$10, address=$11, emergency_contact=$12, shift_id=$13, user_id=$14 where id = $1`,
    [id, body.branch_id, body.employee_code, body.full_name, body.phone ?? null, body.email ?? null, body.designation ?? null,
      body.department ?? null, body.date_of_joining ?? null, body.monthly_salary, body.address ?? null, body.emergency_contact ?? null,
      body.shift_id ?? null, body.user_id ?? null],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'employee.updated', entityType: 'employee', entityId: id, branchId: body.branch_id,
    details: {
      name: body.full_name,
      ...(existing.monthly_salary !== body.monthly_salary ? { salary: { from: existing.monthly_salary, to: body.monthly_salary } } : {}),
      ...(existing.branch_id !== body.branch_id ? { branch_changed: true } : {}),
    },
  });
  res.json({ data: await loadEmployee(id) });
});

router.patch('/:id/status', requirePermission('employees.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({
    status: z.enum(['active', 'on_leave', 'resigned', 'terminated']),
    date_of_leaving: optionalDate,
    reason: nullableText(500),
  }), req.body);
  const existing = await queryOne<{ branch_id: string; status: string; date_of_joining: string | null }>(
    `select branch_id, status, date_of_joining from employees where id = $1`, [id],
  );
  if (!existing) throw notFound('Employee not found');
  assertBranchAccess(auth, existing.branch_id);
  const leaving = body.status === 'resigned' || body.status === 'terminated';
  const leavingDate = leaving ? body.date_of_leaving ?? businessToday() : null;
  if (leavingDate && existing.date_of_joining && leavingDate < existing.date_of_joining) {
    throw badRequest('Leaving date cannot be before the joining date', { date_of_leaving: 'Invalid date' });
  }
  await query(`update employees set status = $2, date_of_leaving = $3 where id = $1`, [id, body.status, leavingDate]);
  await logActivity(req, {
    userId: auth.user.id, action: 'employee.status_changed', entityType: 'employee', entityId: id, branchId: existing.branch_id,
    details: { from: existing.status, to: body.status, reason: body.reason, date_of_leaving: leavingDate },
  });
  res.json({ data: await loadEmployee(id) });
});

router.delete('/:id', requirePermission('employees.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const existing = await queryOne<{ branch_id: string; full_name: string; has_history: boolean }>(
    `select branch_id, full_name,
            exists (select 1 from attendance where employee_id = e.id) or exists (select 1 from employee_leaves where employee_id = e.id)
            or exists (select 1 from commission_records where employee_id = e.id) or exists (select 1 from payments where employee_id = e.id) as has_history
       from employees e where id = $1`,
    [id],
  );
  if (!existing) throw notFound('Employee not found');
  assertBranchAccess(auth, existing.branch_id);
  if (existing.has_history) throw conflict('This employee has attendance, leave, commission or payment history. Mark them as resigned or terminated instead.');
  await query(`delete from employees where id = $1`, [id]);
  await logActivity(req, { userId: auth.user.id, action: 'employee.deleted', entityType: 'employee', entityId: id, branchId: existing.branch_id, details: { name: existing.full_name } });
  res.json({ data: { id } });
});

export default router;
