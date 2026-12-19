import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { addDays, businessToday, resolveDateRange } from '../../lib/dates.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { hasPermission } from '../../services/access.service.js';
import { logActivity } from '../../services/activity.service.js';
import { notifyAdminsAndBranch } from '../../services/notification.service.js';

const router = Router();

const ATTENDANCE_STATUSES = ['present', 'absent', 'half_day', 'leave', 'holiday'] as const;

async function loadEmployee(employeeId: string) {
  const employee = await queryOne<{ id: string; branch_id: string; full_name: string; status: string; shift_id: string | null; user_id: string | null }>(
    `select id, branch_id, full_name, status, shift_id, user_id from employees where id = $1`, [employeeId],
  );
  if (!employee) throw notFound('Employee not found');
  return employee;
}

// ---------------------------------------------------------------------
// Daily register and check-in / check-out
// ---------------------------------------------------------------------

/**
 * The branch register (everyone's check-in times) is for managers: attendance.update or employees.view.
 * Other attendance.view holders (e.g. Sales, Drivers) see only the employee record linked to their login.
 * Returns the user id to restrict to, or null for the full register.
 */
function ownRecordsOnly(auth: ReturnType<typeof getAuth>) {
  return hasPermission(auth, 'attendance.update') || hasPermission(auth, 'employees.view') ? null : auth.user.id;
}

router.get('/daily', requirePermission('attendance.view'), async (req, res) => {
  const auth = getAuth(req);
  const { date, branch_id } = parse(z.object({ date: z.iso.date().optional(), branch_id: z.string().optional() }), req.query);
  const day = date ?? businessToday();
  const branchIds = resolveBranchFilter(auth, branch_id);
  const rows = await query(
    `select e.id as employee_id, e.employee_code, e.full_name, e.designation, e.branch_id, b.name as branch_name,
            coalesce(a.shift_id, e.shift_id) as shift_id, sh.name as shift_name, sh.start_time as shift_start, sh.end_time as shift_end,
            a.id as attendance_id, a.status, a.check_in, a.check_out, a.notes,
            round(extract(epoch from (a.check_out - a.check_in)) / 3600.0, 2) as hours,
            lv.leave_type as on_leave_type
       from employees e
       join branches b on b.id = e.branch_id
       left join attendance a on a.employee_id = e.id and a.attendance_date = $2
       left join shifts sh on sh.id = coalesce(a.shift_id, e.shift_id)
       left join lateral (select leave_type from employee_leaves l where l.employee_id = e.id and l.status = 'approved'
                           and $2 between l.start_date and l.end_date limit 1) lv on true
      where ($1::uuid[] is null or e.branch_id = any($1))
        and (e.status in ('active', 'on_leave') or a.id is not null)
        and (e.date_of_joining is null or e.date_of_joining <= $2)
        and ($3::uuid is null or e.user_id = $3)
      order by b.name, e.full_name`,
    [branchIds, day, ownRecordsOnly(auth)],
  );
  const summary = (rows as Array<{ status: string | null }>).reduce<Record<string, number>>((acc, row) => {
    const key = row.status ?? 'unmarked';
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, { total: rows.length });
  res.json({ data: { date: day, rows, summary, scope: ownRecordsOnly(auth) ? 'self' : 'branch' } });
});

const punchSchema = z.object({
  employee_id: z.guid('Select an employee'),
  time: z.preprocess((v) => (v === '' ? undefined : v), z.iso.datetime({ offset: true }).optional()),
  notes: nullableText(300),
});

/** Employees can punch themselves in; recording for others needs attendance.create. */
function assertCanPunch(auth: ReturnType<typeof getAuth>, employee: { user_id: string | null; branch_id: string }) {
  assertBranchAccess(auth, employee.branch_id);
  if (employee.user_id === auth.user.id) return;
  if (!auth.permissions.has('attendance.create')) throw forbidden('You can only record your own attendance');
}

router.post('/check-in', requireAnyPermission('attendance.create', 'attendance.view'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(punchSchema, req.body);
  const employee = await loadEmployee(body.employee_id);
  assertCanPunch(auth, employee);
  if (!['active', 'on_leave'].includes(employee.status)) throw conflict(`${employee.full_name} is not an active employee`);
  const at = body.time ? new Date(body.time) : new Date();
  if (at.getTime() > Date.now() + 5 * 60_000) throw badRequest('Check-in time cannot be in the future');
  const day = businessToday();
  const existing = await queryOne<{ id: string; check_in: string | null }>(
    `select id, check_in from attendance where employee_id = $1 and attendance_date = $2`, [employee.id, day],
  );
  if (existing?.check_in) throw conflict(`${employee.full_name} has already checked in today`);
  const row = await queryOne<{ id: string }>(
    `insert into attendance (branch_id, employee_id, attendance_date, check_in, status, shift_id, notes, recorded_by)
     values ($1,$2,$3,$4,'present',$5,$6,$7)
     on conflict (employee_id, attendance_date) do update set check_in = excluded.check_in, status = 'present',
        shift_id = coalesce(attendance.shift_id, excluded.shift_id), recorded_by = excluded.recorded_by
     returning id`,
    [employee.branch_id, employee.id, day, at.toISOString(), employee.shift_id, body.notes ?? null, auth.user.id],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'attendance.check_in', entityType: 'employee', entityId: employee.id, branchId: employee.branch_id,
    details: { at: at.toISOString() },
  });
  res.status(201).json({ data: { id: row?.id, check_in: at.toISOString() } });
});

router.post('/check-out', requireAnyPermission('attendance.create', 'attendance.view'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(punchSchema, req.body);
  const employee = await loadEmployee(body.employee_id);
  assertCanPunch(auth, employee);
  const at = body.time ? new Date(body.time) : new Date();
  if (at.getTime() > Date.now() + 5 * 60_000) throw badRequest('Check-out time cannot be in the future');
  const open = await queryOne<{ id: string; check_in: string }>(
    `select id, check_in from attendance where employee_id = $1 and check_in is not null and check_out is null
      and attendance_date >= $2 order by attendance_date desc limit 1`,
    [employee.id, addDays(businessToday(), -1)],
  );
  if (!open) throw conflict(`${employee.full_name} has not checked in`);
  if (at.getTime() < new Date(open.check_in).getTime()) throw badRequest('Check-out cannot be before check-in');
  await query(`update attendance set check_out = $2, notes = coalesce($3, notes) where id = $1`, [open.id, at.toISOString(), body.notes ?? null]);
  await logActivity(req, {
    userId: auth.user.id, action: 'attendance.check_out', entityType: 'employee', entityId: employee.id, branchId: employee.branch_id,
    details: { at: at.toISOString() },
  });
  res.json({ data: { id: open.id, check_out: at.toISOString() } });
});

const markSchema = z.object({
  date: z.iso.date('Choose a date'),
  entries: z.array(z.object({
    employee_id: z.guid(),
    status: z.enum(ATTENDANCE_STATUSES),
    check_in: z.preprocess((v) => (v === '' ? null : v), z.iso.datetime({ offset: true }).nullable().optional()),
    check_out: z.preprocess((v) => (v === '' ? null : v), z.iso.datetime({ offset: true }).nullable().optional()),
    notes: nullableText(300),
  })).min(1, 'Mark at least one employee').max(500),
});

/** Calendar date (YYYY-MM-DD) of an instant in the business timezone. */
const businessDateOf = (instant: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: env.BUSINESS_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);

/** Bulk mark / correct attendance for a day. Existing rows are updated and the change is audited. */
router.put('/mark', requirePermission('attendance.update'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(markSchema, req.body);
  if (body.date > businessToday()) throw badRequest('Attendance cannot be marked for a future date');
  const ids = body.entries.map((entry) => entry.employee_id);
  if (new Set(ids).size !== ids.length) throw badRequest('Each employee can only be marked once per day');
  const nextDay = addDays(body.date, 1);
  for (const entry of body.entries) {
    const checkIn = entry.check_in ? new Date(entry.check_in) : null;
    const checkOut = entry.check_out ? new Date(entry.check_out) : null;
    // Check-in falls on the attendance day; check-out may run into the next morning (night shifts).
    if (checkIn && businessDateOf(checkIn) !== body.date) throw badRequest(`Check-in must be on ${body.date}`, { check_in: 'Wrong day' });
    if (checkOut && ![body.date, nextDay].includes(businessDateOf(checkOut))) {
      throw badRequest(`Check-out must be on ${body.date} or the next morning`, { check_out: 'Wrong day' });
    }
    if ((checkIn && checkIn.getTime() > Date.now() + 5 * 60_000) || (checkOut && checkOut.getTime() > Date.now() + 5 * 60_000)) {
      throw badRequest('Check-in and check-out cannot be in the future');
    }
    if (checkIn && checkOut && checkOut < checkIn) throw badRequest('Check-out cannot be before check-in');
  }
  const result = await withTransaction(async (client) => {
    const employees = await query<{ id: string; branch_id: string; shift_id: string | null }>(
      `select id, branch_id, shift_id from employees where id = any($1)`, [body.entries.map((entry) => entry.employee_id)], client,
    );
    const byId = new Map(employees.map((row) => [row.id, row]));
    let saved = 0;
    for (const entry of body.entries) {
      const employee = byId.get(entry.employee_id);
      if (!employee) throw badRequest('One of the employees no longer exists');
      assertBranchAccess(auth, employee.branch_id);
      const working = entry.status === 'present' || entry.status === 'half_day';
      await client.query(
        `insert into attendance (branch_id, employee_id, attendance_date, status, check_in, check_out, shift_id, notes, recorded_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         on conflict (employee_id, attendance_date) do update set status = excluded.status,
           check_in = case when $10 then coalesce(excluded.check_in, attendance.check_in) else null end,
           check_out = case when $10 then coalesce(excluded.check_out, attendance.check_out) else null end,
           notes = coalesce(excluded.notes, attendance.notes), recorded_by = excluded.recorded_by`,
        [employee.branch_id, employee.id, body.date, entry.status, working ? entry.check_in ?? null : null,
          working ? entry.check_out ?? null : null, employee.shift_id, entry.notes ?? null, auth.user.id, working],
      );
      saved += 1;
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'attendance.marked', entityType: 'attendance', branchId: employees[0]?.branch_id ?? null,
      details: { date: body.date, entries: body.entries.length },
    }, client);
    return saved;
  });
  res.json({ data: { saved: result } });
});

router.get('/records', requirePermission('attendance.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    employee_id: z.guid().optional(),
    status: z.enum(ATTENDANCE_STATUSES).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const range = resolveDateRange(req.query, 'this_month');
  const result = await pagedQuery({
    select: `a.*, e.full_name, e.employee_code, b.name as branch_name, sh.name as shift_name, u.full_name as recorded_by_name,
             round(extract(epoch from (a.check_out - a.check_in)) / 3600.0, 2) as hours`,
    from: `from attendance a join employees e on e.id = a.employee_id join branches b on b.id = a.branch_id
           left join shifts sh on sh.id = a.shift_id left join users u on u.id = a.recorded_by
           where ($1::uuid[] is null or a.branch_id = any($1)) and a.attendance_date between $2 and $3
             and ($4::uuid is null or a.employee_id = $4) and ($5::text is null or a.status = $5)
             and ($6::uuid is null or e.user_id = $6)`,
    orderBy: 'a.attendance_date desc, e.full_name',
    params: [branchIds, range.from, range.to, filters.employee_id ?? null, filters.status ?? null, ownRecordsOnly(auth)],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json({ ...result, range });
});

router.get('/monthly', requirePermission('attendance.view'), async (req, res) => {
  const auth = getAuth(req);
  const { month, branch_id } = parse(z.object({
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM').optional(),
    branch_id: z.string().optional(),
  }), req.query);
  const start = `${month ?? businessToday().slice(0, 7)}-01`;
  const end = addDays(`${addDays(start, 32).slice(0, 7)}-01`, -1);
  const branchIds = resolveBranchFilter(auth, branch_id);
  const rows = await query(
    `select e.id as employee_id, e.employee_code, e.full_name, e.designation, b.name as branch_name,
            count(a.id) filter (where a.status = 'present')::int as present,
            count(a.id) filter (where a.status = 'half_day')::int as half_day,
            count(a.id) filter (where a.status = 'absent')::int as absent,
            count(a.id) filter (where a.status = 'leave')::int as leave,
            count(a.id) filter (where a.status = 'holiday')::int as holiday,
            coalesce(round(sum(extract(epoch from (a.check_out - a.check_in)) / 3600.0)::numeric, 2), 0) as hours,
            coalesce(jsonb_object_agg(to_char(a.attendance_date, 'DD'), a.status) filter (where a.id is not null), '{}'::jsonb) as days
       from employees e
       join branches b on b.id = e.branch_id
       left join attendance a on a.employee_id = e.id and a.attendance_date between $2 and $3
      where ($1::uuid[] is null or e.branch_id = any($1))
        and (e.status in ('active', 'on_leave') or a.id is not null)
        and ($4::uuid is null or e.user_id = $4)
      group by e.id, b.name
      order by b.name, e.full_name`,
    [branchIds, start, end, ownRecordsOnly(auth)],
  );
  res.json({ data: { month: start.slice(0, 7), from: start, to: end, days_in_month: Number(end.slice(8, 10)), rows } });
});

// ---------------------------------------------------------------------
// Leave requests
// ---------------------------------------------------------------------

router.get('/leaves', requirePermission('attendance.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    employee_id: z.guid().optional(),
    status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const self = ownRecordsOnly(auth);
  const params = [branchIds, filters.employee_id ?? null, filters.status ?? null, self];
  // Non-managers see their own leave requests (for themselves or filed by them) only.
  const where = `where ($1::uuid[] is null or l.branch_id = any($1)) and ($2::uuid is null or l.employee_id = $2) and ($3::text is null or l.status = $3)
                   and ($4::uuid is null or e.user_id = $4 or l.requested_by = $4)`;
  const [result, counts] = await Promise.all([
    pagedQuery({
      select: `l.*, e.full_name, e.employee_code, b.name as branch_name, au.full_name as decided_by_name, ru.full_name as requested_by_name,
               (l.end_date - l.start_date + 1) as days`,
      from: `from employee_leaves l join employees e on e.id = l.employee_id join branches b on b.id = l.branch_id
             left join users au on au.id = l.approved_by left join users ru on ru.id = l.requested_by ${where}`,
      orderBy: `case l.status when 'pending' then 0 else 1 end, l.start_date desc`,
      params,
      page: filters.page,
      pageSize: filters.pageSize,
    }),
    query(
      `select l.status, count(*)::int as count from employee_leaves l join employees e on e.id = l.employee_id
        where ($1::uuid[] is null or l.branch_id = any($1)) and ($2::uuid is null or e.user_id = $2 or l.requested_by = $2) group by 1`,
      [branchIds, self],
    ),
  ]);
  res.json({ ...result, counts });
});

const leaveSchema = z.object({
  employee_id: z.guid('Select an employee'),
  leave_type: z.enum(['casual', 'sick', 'earned', 'unpaid', 'other']),
  start_date: z.iso.date('Choose the first day'),
  end_date: z.iso.date('Choose the last day'),
  reason: z.string().trim().min(3, 'Give a reason').max(500),
});

router.post('/leaves', requireAnyPermission('attendance.create', 'attendance.view'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(leaveSchema, req.body);
  if (body.end_date < body.start_date) throw badRequest('The last day must be on or after the first day', { end_date: 'Invalid range' });
  const employee = await loadEmployee(body.employee_id);
  assertCanPunch(auth, employee);
  const overlap = await queryOne(
    `select 1 from employee_leaves where employee_id = $1 and status in ('pending', 'approved')
      and daterange(start_date, end_date, '[]') && daterange($2::date, $3::date, '[]')`,
    [employee.id, body.start_date, body.end_date],
  );
  if (overlap) throw conflict('These dates overlap an existing leave request');
  const row = await queryOne<{ id: string }>(
    `insert into employee_leaves (branch_id, employee_id, leave_type, start_date, end_date, reason, requested_by)
     values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [employee.branch_id, employee.id, body.leave_type, body.start_date, body.end_date, body.reason, auth.user.id],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'leave.requested', entityType: 'employee_leave', entityId: row?.id, branchId: employee.branch_id,
    details: { employee: employee.full_name, from: body.start_date, to: body.end_date, type: body.leave_type },
  });
  await notifyAdminsAndBranch({
    type: 'info', title: 'Leave request',
    message: `${employee.full_name} requested ${body.leave_type} leave from ${body.start_date} to ${body.end_date}`,
    link: '/attendance?tab=leaves', branchId: employee.branch_id,
  }, { excludeUserId: auth.user.id });
  res.status(201).json({ data: { id: row?.id } });
});

router.post('/leaves/:id/decision', requireAnyPermission('attendance.update', 'attendance.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({ decision: z.enum(['approve', 'reject', 'cancel']), note: nullableText(500) }), req.body);
  await withTransaction(async (client) => {
    const leave = await queryOne<{ branch_id: string; employee_id: string; status: string; start_date: string; end_date: string; requested_by: string | null; user_id: string | null; full_name: string }>(
      `select l.branch_id, l.employee_id, l.status, l.start_date, l.end_date, l.requested_by, e.user_id, e.full_name
         from employee_leaves l join employees e on e.id = l.employee_id where l.id = $1 for update of l`,
      [id], client,
    );
    if (!leave) throw notFound('Leave request not found');
    assertBranchAccess(auth, leave.branch_id);
    const own = leave.user_id === auth.user.id || leave.requested_by === auth.user.id;

    if (body.decision === 'cancel') {
      if (!own && !auth.permissions.has('attendance.update')) throw forbidden();
      if (!['pending', 'approved'].includes(leave.status)) throw conflict(`This request is already ${leave.status}`);
      if (leave.status === 'approved' && leave.start_date <= businessToday() && !auth.permissions.has('attendance.update')) {
        throw conflict('Leave that has started can only be cancelled by a manager');
      }
      await client.query(`update employee_leaves set status = 'cancelled', decision_note = $2, decided_at = now() where id = $1`, [id, body.note ?? null]);
      await client.query(
        `delete from attendance where employee_id = $1 and status = 'leave' and attendance_date between greatest($2::date, $4::date) and $3`,
        [leave.employee_id, leave.start_date, leave.end_date, businessToday()],
      );
    } else {
      if (!auth.permissions.has('attendance.update')) throw forbidden();
      if (leave.status !== 'pending') throw conflict(`This request is already ${leave.status}`);
      if (leave.user_id === auth.user.id && auth.user.role.code !== 'super_admin') throw forbidden('You cannot approve your own leave');
      if (body.decision === 'reject' && !body.note) throw badRequest('Give a reason', { note: 'Required' });
      const status = body.decision === 'approve' ? 'approved' : 'rejected';
      await client.query(
        `update employee_leaves set status = $2, approved_by = $3, decision_note = $4, decided_at = now() where id = $1`,
        [id, status, auth.user.id, body.note ?? null],
      );
      if (status === 'approved') {
        // Approved leave fills the register, but never overwrites a day the employee actually worked.
        await client.query(
          `insert into attendance (branch_id, employee_id, attendance_date, status, notes, recorded_by)
           select $1, $2, d::date, 'leave', 'Approved leave', $5 from generate_series($3::date, $4::date, '1 day') d
           on conflict (employee_id, attendance_date) do update set status = 'leave', notes = 'Approved leave'
             where attendance.check_in is null and attendance.status in ('absent', 'leave')`,
          [leave.branch_id, leave.employee_id, leave.start_date, leave.end_date, auth.user.id],
        );
      }
      if (leave.requested_by && leave.requested_by !== auth.user.id) {
        await client.query(
          `insert into notifications (user_id, branch_id, type, title, message, link)
           values ($1, $2, $3, $4, $5, '/attendance?tab=leaves')`,
          [leave.requested_by, leave.branch_id, status === 'approved' ? 'success' : 'warning', `Leave ${status}`,
            `Leave for ${leave.full_name} (${leave.start_date} to ${leave.end_date}) was ${status}${body.note ? `: ${body.note}` : ''}`],
        );
      }
    }
    await logActivity(req, {
      userId: auth.user.id, action: `leave.${body.decision === 'approve' ? 'approved' : body.decision === 'reject' ? 'rejected' : 'cancelled'}`,
      entityType: 'employee_leave', entityId: id, branchId: leave.branch_id, details: { employee: leave.full_name, note: body.note },
    }, client);
  });
  res.json({ data: { id } });
});

// ---------------------------------------------------------------------
// Shifts
// ---------------------------------------------------------------------

router.get('/shifts', requireAnyPermission('attendance.view', 'employees.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const rows = await query(
    `select s.*, b.name as branch_name, (select count(*)::int from employees e where e.shift_id = s.id and e.status in ('active', 'on_leave')) as employee_count
       from shifts s left join branches b on b.id = s.branch_id
      where s.branch_id is null or $1::uuid[] is null or s.branch_id = any($1)
      order by s.is_active desc, s.start_time, s.name`,
    [branchIds],
  );
  res.json({ data: rows });
});

const shiftSchema = z.object({
  branch_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  name: z.string().trim().min(2, 'Name is required').max(60),
  shift_type: z.enum(['morning', 'evening', 'night', 'custom']),
  start_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM'),
  end_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM'),
  is_active: z.boolean().default(true),
});

function assertShiftScope(auth: ReturnType<typeof getAuth>, branchId: string | null | undefined) {
  if (branchId) assertBranchAccess(auth, branchId);
  else if (!auth.isCompanyWide) throw forbidden('Only head-office users can manage company-wide shifts');
}

router.post('/shifts', requirePermission('employees.update'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(shiftSchema, req.body);
  if (body.start_time === body.end_time) throw badRequest('Start and end time must differ', { end_time: 'Invalid' });
  assertShiftScope(auth, body.branch_id);
  const row = await queryOne<{ id: string }>(
    `insert into shifts (branch_id, name, shift_type, start_time, end_time, is_active) values ($1,$2,$3,$4,$5,$6) returning id`,
    [body.branch_id ?? null, body.name, body.shift_type, body.start_time, body.end_time, body.is_active],
  );
  await logActivity(req, { userId: auth.user.id, action: 'shift.created', entityType: 'shift', entityId: row?.id, branchId: body.branch_id ?? null, details: { name: body.name } });
  res.status(201).json({ data: row });
});

router.put('/shifts/:id', requirePermission('employees.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(shiftSchema, req.body);
  if (body.start_time === body.end_time) throw badRequest('Start and end time must differ', { end_time: 'Invalid' });
  const existing = await queryOne<{ branch_id: string | null }>(`select branch_id from shifts where id = $1`, [id]);
  if (!existing) throw notFound('Shift not found');
  assertShiftScope(auth, existing.branch_id);
  assertShiftScope(auth, body.branch_id);
  await query(
    `update shifts set branch_id=$2, name=$3, shift_type=$4, start_time=$5, end_time=$6, is_active=$7 where id = $1`,
    [id, body.branch_id ?? null, body.name, body.shift_type, body.start_time, body.end_time, body.is_active],
  );
  await logActivity(req, { userId: auth.user.id, action: 'shift.updated', entityType: 'shift', entityId: id, branchId: body.branch_id ?? null, details: { name: body.name } });
  res.json({ data: { id } });
});

router.delete('/shifts/:id', requirePermission('employees.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const existing = await queryOne<{ branch_id: string | null; name: string; used: boolean }>(
    `select branch_id, name, exists (select 1 from employees where shift_id = s.id) or exists (select 1 from attendance where shift_id = s.id) as used
       from shifts s where id = $1`,
    [id],
  );
  if (!existing) throw notFound('Shift not found');
  assertShiftScope(auth, existing.branch_id);
  if (existing.used) throw conflict('This shift is assigned to employees or attendance records. Deactivate it instead.');
  await query(`delete from shifts where id = $1`, [id]);
  await logActivity(req, { userId: auth.user.id, action: 'shift.deleted', entityType: 'shift', entityId: id, branchId: existing.branch_id, details: { name: existing.name } });
  res.json({ data: { id } });
});

export default router;
