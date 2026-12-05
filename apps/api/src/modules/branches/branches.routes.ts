import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { nullableText, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import { notifyAdminsAndBranch } from '../../services/notification.service.js';
import { syncBranchHours } from '../../services/website.service.js';
import type { PoolClient } from '../../db/pool.js'

const router = Router();

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour) format');
const dayHours = z.object({ closed: z.boolean(), open: time, close: time });
const operatingHoursSchema = z.object(
  Object.fromEntries(DAYS.map((day) => [day, dayHours])) as Record<(typeof DAYS)[number], typeof dayHours>,
);

const branchSchema = z.object({
  name: z.string().trim().min(2, 'Branch name is required').max(120),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{2,20}$/, 'Use 2-20 letters, digits or hyphens'),
  address_line: z.string().trim().min(3, 'Address is required').max(300),
  city: nullableText(100),
  state: nullableText(100),
  postal_code: nullableText(20),
  phone: z.string().trim().regex(/^[0-9+\-\s()]{6,20}$/, 'Enter a valid contact number'),
  email: z.preprocess((v) => (v === '' ? null : v), z.email('Enter a valid email').max(254).nullable().optional()),
  license_number: nullableText(100),
  manager_user_id: z.preprocess((v) => (v === '' ? null : v), z.uuid().nullable().optional()),
  opening_date: z.preprocess(
    (v) => (v === '' ? null : v),
    z.iso.date('Enter a valid date').nullable().optional(),
  ),
  operating_hours: operatingHoursSchema,
  status: z.enum(['active', 'inactive', 'closed']).default('active'),
});

const listSchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'inactive', 'closed']).optional(),
});

const BRANCH_SELECT = `
  select b.*, m.full_name as manager_name, m.email as manager_email,
    (select count(*)::int from employees e where e.branch_id = b.id and e.status = 'active') as employee_count,
    (select count(*)::int from user_branches ub where ub.branch_id = b.id) as user_count,
    coalesce((select sum(s.total_amount - s.refunded_amount) from sales s
               where s.branch_id = b.id and s.status <> 'void' and s.sale_date >= date_trunc('day', now())), 0) as today_sales,
    coalesce((select sum(s.total_amount - s.refunded_amount) from sales s
               where s.branch_id = b.id and s.status <> 'void' and s.sale_date >= date_trunc('month', now())), 0) as month_sales
  from branches b
  left join users m on m.id = b.manager_user_id`;

async function assertValidManager(client: PoolClient, managerId: string) {
  const manager = await queryOne<{ role_code: string; is_active: boolean }>(
    `select r.code as role_code, u.is_active from users u join roles r on r.id = u.role_id where u.id = $1`,
    [managerId],
    client,
  );
  if (!manager) throw badRequest('Selected manager does not exist');
  if (!manager.is_active) throw badRequest('Selected manager account is inactive');
  if (manager.role_code !== 'branch_manager') throw badRequest('Selected user does not have the Branch Manager role');
}

router.get('/accessible', (req, res) => {
  res.json({ data: getAuth(req).branches });
});

router.get(
  '/manager-options',
  requireAnyPermission('branches.create', 'branches.update'),
  async (_req, res) => {
    const rows = await query(
      `select u.id, u.full_name, u.email from users u join roles r on r.id = u.role_id
        where r.code = 'branch_manager' and u.is_active order by u.full_name`,
    );
    res.json({ data: rows });
  },
);

router.get('/', requirePermission('branches.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(listSchema, req.query);
  const scope = resolveBranchFilter(auth, undefined);
  const rows = await query(
    `${BRANCH_SELECT}
      where ($1::uuid[] is null or b.id = any($1))
        and ($2::text is null or b.status = $2)
        and ($3::text is null or b.name ilike '%' || $3 || '%' or b.code ilike '%' || $3 || '%' or b.city ilike '%' || $3 || '%')
      order by b.name`,
    [scope, filters.status ?? null, filters.search || null],
  );
  res.json({ data: rows });
});

router.get('/:id', requirePermission('branches.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  assertBranchAccess(auth, id);
  const branch = await queryOne(`${BRANCH_SELECT} where b.id = $1`, [id]);
  if (!branch) throw notFound('Branch not found');
  res.json({ data: branch });
});

router.post('/', requirePermission('branches.create'), async (req, res) => {
  const auth = getAuth(req);
  if (!auth.isCompanyWide) throw forbidden('Only company administrators can create branches');
  const body = parse(branchSchema, req.body);

  const branch = await withTransaction(async (client) => {
    if (body.manager_user_id) await assertValidManager(client, body.manager_user_id);
    const created = await queryOne<{ id: string; name: string }>(
      `insert into branches (name, code, address_line, city, state, postal_code, phone, email, license_number,
                             manager_user_id, opening_date, operating_hours, status, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       returning id, name`,
      [
        body.name, body.code, body.address_line, body.city ?? null, body.state ?? null, body.postal_code ?? null,
        body.phone, body.email ?? null, body.license_number ?? null, body.manager_user_id ?? null,
        body.opening_date ?? null, JSON.stringify(body.operating_hours), body.status, auth.user.id,
      ],
      client,
    );
    if (!created) throw new Error('Branch insert returned no row');
    await syncBranchHours(client, { branchId: created.id, branchName: created.name, hours: body.operating_hours, userId: auth.user.id, companyWide: true });
    if (body.manager_user_id) {
      await client.query(
        `insert into user_branches (user_id, branch_id) values ($1, $2) on conflict do nothing`,
        [body.manager_user_id, created.id],
      );
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'branch.created', entityType: 'branch', entityId: created.id, branchId: created.id,
      details: { name: body.name, code: body.code },
    }, client);
    await notifyAdminsAndBranch({
      type: 'success', title: 'New branch created', message: `${body.name} (${body.code}) was added.`,
      link: '/branches', branchId: created.id,
    }, { excludeUserId: auth.user.id }, client);
    return created;
  });

  const full = await queryOne(`${BRANCH_SELECT} where b.id = $1`, [branch.id]);
  res.status(201).json({ data: full });
});

router.put('/:id', requirePermission('branches.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  assertBranchAccess(auth, id);
  const body = parse(branchSchema, req.body);

  await withTransaction(async (client) => {
    const existing = await queryOne<{ manager_user_id: string | null; status: string; code: string }>(
      `select manager_user_id, status, code from branches where id = $1 for update`,
      [id],
      client,
    );
    if (!existing) throw notFound('Branch not found');

    const managerChanged = (body.manager_user_id ?? null) !== existing.manager_user_id;
    if (!auth.isCompanyWide && (managerChanged || body.status !== existing.status || body.code !== existing.code)) {
      throw forbidden('Only company administrators can change the branch code, manager or status');
    }
    if (body.manager_user_id && managerChanged) await assertValidManager(client, body.manager_user_id);

    await client.query(
      `update branches set name = $2, code = $3, address_line = $4, city = $5, state = $6, postal_code = $7,
              phone = $8, email = $9, license_number = $10, manager_user_id = $11, opening_date = $12,
              operating_hours = $13, status = $14
        where id = $1`,
      [
        id, body.name, body.code, body.address_line, body.city ?? null, body.state ?? null, body.postal_code ?? null,
        body.phone, body.email ?? null, body.license_number ?? null, body.manager_user_id ?? null,
        body.opening_date ?? null, JSON.stringify(body.operating_hours), body.status,
      ],
    );
    if (body.manager_user_id && managerChanged) {
      await client.query(
        `insert into user_branches (user_id, branch_id) values ($1, $2) on conflict do nothing`,
        [body.manager_user_id, id],
      );
    }
    const hours = await syncBranchHours(client, {
      branchId: id, branchName: body.name, hours: body.operating_hours, userId: auth.user.id, companyWide: auth.isCompanyWide,
    });
    if (hours === 'pending') {
      await notifyAdminsAndBranch({
        type: 'info', title: 'Website timing change awaiting approval',
        message: `${body.name}: new store timings must be approved before they appear on the website.`, link: '/website?tab=branches',
      }, { excludeUserId: auth.user.id }, client);
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'branch.updated', entityType: 'branch', entityId: id, branchId: id,
      details: { name: body.name, managerChanged, status: body.status, website_hours: hours },
    }, client);
  });

  const full = await queryOne(`${BRANCH_SELECT} where b.id = $1`, [id]);
  res.json({ data: full });
});

const statusSchema = z.object({ status: z.enum(['active', 'inactive', 'closed']) });

router.patch('/:id/status', requirePermission('branches.update'), async (req, res) => {
  const auth = getAuth(req);
  if (!auth.isCompanyWide) throw forbidden('Only company administrators can change branch status');
  const id = parse(uuidParam, req.params.id);
  const { status } = parse(statusSchema, req.body);

  const branch = await withTransaction(async (client) => {
    const updated = await queryOne<{ id: string; name: string }>(
      `update branches set status = $2 where id = $1 returning id, name`,
      [id, status],
      client,
    );
    if (!updated) throw notFound('Branch not found');
    await logActivity(req, {
      userId: auth.user.id, action: 'branch.status_changed', entityType: 'branch', entityId: id, branchId: id, details: { status },
    }, client);
    await notifyAdminsAndBranch({
      type: status === 'active' ? 'success' : 'warning',
      title: 'Branch status changed',
      message: `${updated.name} is now ${status}.`,
      link: '/branches',
      branchId: id,
    }, { excludeUserId: auth.user.id }, client);
    return updated;
  });

  res.json({ data: { id: branch.id, status } });
});

router.delete('/:id', requirePermission('branches.delete'), async (req, res) => {
  const auth = getAuth(req);
  if (!auth.isCompanyWide) throw forbidden('Only company administrators can delete branches');
  const id = parse(uuidParam, req.params.id);

  try {
    await withTransaction(async (client) => {
      const deleted = await queryOne<{ name: string; code: string }>(
        `delete from branches where id = $1 returning name, code`,
        [id],
        client,
      );
      if (!deleted) throw notFound('Branch not found');
      await logActivity(req, {
        userId: auth.user.id, action: 'branch.deleted', entityType: 'branch', entityId: id, details: deleted,
      }, client);
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23503') {
      throw conflict('This branch has sales, stock, staff or other records. Deactivate it instead of deleting.');
    }
    throw error;
  }

  res.json({ data: { message: 'Branch deleted' } });
});

export default router;
