import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { conflict, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';

const router = Router();

const customerSchema = z.object({
  branch_id: z.guid('Select a branch'),
  full_name: z.string().trim().min(2, 'Name is required').max(150),
  phone: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^[0-9+\-\s()]{6,20}$/, 'Enter a valid phone number').nullable().optional()),
  email: z.preprocess((v) => (v === '' ? null : v), z.email('Enter a valid email').nullable().optional()),
  address: nullableText(400),
  date_of_birth: z.preprocess((v) => (v === '' ? null : v), z.iso.date().nullable().optional()),
  credit_limit: z.coerce.number().min(0).max(99_999_999).default(0),
  notes: nullableText(1000),
  status: z.enum(['active', 'inactive', 'blocked']).default('active'),
});

const CUSTOMER_SELECT = `
  c.*, b.name as branch_name,
  coalesce(stats.sales_count, 0)::int as sales_count, coalesce(stats.total_spent, 0) as total_spent,
  coalesce(stats.outstanding, 0) as outstanding, stats.last_purchase_at`;
const CUSTOMER_FROM = `
  from customers c
  join branches b on b.id = c.branch_id
  left join lateral (
    select count(*) as sales_count, sum(s.total_amount - s.refunded_amount) as total_spent,
           sum(greatest(s.total_amount - s.refunded_amount - s.paid_amount, 0)) as outstanding, max(s.sale_date) as last_purchase_at
      from sales s where s.customer_id = c.id and s.status <> 'void'
  ) stats on true`;

router.get('/', requireAnyPermission('customers.view', 'sales.create'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
    status: z.enum(['active', 'inactive', 'blocked']).optional(),
    with_balance: z.enum(['true', 'false']).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const result = await pagedQuery({
    select: CUSTOMER_SELECT,
    from: `${CUSTOMER_FROM}
      where ($1::uuid[] is null or c.branch_id = any($1))
        and ($2::text is null or c.full_name ilike '%' || $2 || '%' or c.phone ilike '%' || $2 || '%' or c.email ilike '%' || $2 || '%')
        and ($3::text is null or c.status = $3)
        and (not $4::boolean or coalesce(stats.outstanding, 0) > 0)`,
    orderBy: 'c.full_name',
    params: [branchIds, filters.search || null, filters.status ?? null, filters.with_balance === 'true'],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

router.get('/:id', requireAnyPermission('customers.view', 'sales.create'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const customer = await queryOne<{ branch_id: string }>(`select ${CUSTOMER_SELECT} ${CUSTOMER_FROM} where c.id = $1`, [id]);
  if (!customer) throw notFound('Customer not found');
  assertBranchAccess(auth, customer.branch_id);
  const sales = await query(
    `select id, invoice_number, sale_date, total_amount, refunded_amount, paid_amount, payment_status, status
       from sales where customer_id = $1 order by sale_date desc limit 50`,
    [id],
  );
  res.json({ data: { ...customer, sales } });
});

router.post('/', requirePermission('customers.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(customerSchema, req.body);
  assertBranchAccess(auth, body.branch_id);
  const row = await queryOne<{ id: string }>(
    `insert into customers (branch_id, full_name, phone, email, address, date_of_birth, credit_limit, notes, status)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *`,
    [body.branch_id, body.full_name, body.phone ?? null, body.email ?? null, body.address ?? null, body.date_of_birth ?? null,
      body.credit_limit, body.notes ?? null, body.status],
  );
  await logActivity(req, { userId: auth.user.id, action: 'customer.created', entityType: 'customer', entityId: row?.id, branchId: body.branch_id, details: { name: body.full_name } });
  res.status(201).json({ data: row });
});

router.put('/:id', requirePermission('customers.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(customerSchema, req.body);
  const existing = await queryOne<{ branch_id: string; credit_limit: number }>(`select branch_id, credit_limit from customers where id = $1`, [id]);
  if (!existing) throw notFound('Customer not found');
  assertBranchAccess(auth, existing.branch_id);
  assertBranchAccess(auth, body.branch_id);
  const row = await queryOne(
    `update customers set branch_id=$2, full_name=$3, phone=$4, email=$5, address=$6, date_of_birth=$7, credit_limit=$8, notes=$9, status=$10
      where id = $1 returning *`,
    [id, body.branch_id, body.full_name, body.phone ?? null, body.email ?? null, body.address ?? null, body.date_of_birth ?? null,
      body.credit_limit, body.notes ?? null, body.status],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'customer.updated', entityType: 'customer', entityId: id, branchId: body.branch_id,
    details: { name: body.full_name, credit_limit: existing.credit_limit !== body.credit_limit ? { from: existing.credit_limit, to: body.credit_limit } : undefined },
  });
  res.json({ data: row });
});

router.delete('/:id', requirePermission('customers.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const existing = await queryOne<{ branch_id: string; full_name: string }>(`select branch_id, full_name from customers where id = $1`, [id]);
  if (!existing) throw notFound('Customer not found');
  assertBranchAccess(auth, existing.branch_id);
  const linked = await queryOne<{ count: number }>(
    `select (select count(*) from sales where customer_id = $1) + (select count(*) from payments where customer_id = $1)
          + (select count(*) from cheques where customer_id = $1) as count`, [id],
  );
  if (linked && linked.count > 0) throw conflict('This customer has sales or payments on record. Mark them inactive instead.');
  await query(`delete from customers where id = $1`, [id]);
  await logActivity(req, { userId: auth.user.id, action: 'customer.deleted', entityType: 'customer', entityId: id, branchId: existing.branch_id, details: { name: existing.full_name } });
  res.json({ data: { id } });
});

export default router;
