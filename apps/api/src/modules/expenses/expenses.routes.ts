import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { businessToday, resolveDateRange } from '../../lib/dates.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import { hasAtMostTwoDecimals } from '../finance/finance.calc.js';
import { notifyAdminsAndBranch } from '../../services/notification.service.js';
import { removeObject } from '../../services/storage.service.js';

const router = Router();

export const EXPENSE_CATEGORIES = ['rent', 'electricity', 'salaries', 'transportation', 'maintenance', 'other'] as const;
const METHODS = ['cash', 'card', 'upi', 'bank_transfer', 'cheque', 'other'] as const;

const expenseSchema = z.object({
  branch_id: z.guid('Select a branch'),
  category: z.enum(EXPENSE_CATEGORIES, 'Select a category'),
  description: z.string().trim().min(3, 'Describe the expense').max(500),
  amount: z.coerce.number().positive('Amount must be greater than zero').max(99_999_999)
    .refine(hasAtMostTwoDecimals, 'Use at most 2 decimal places'),
  expense_date: z.iso.date('Enter the expense date').refine((date) => date <= businessToday(), 'Expense date cannot be in the future'),
  payment_method: z.preprocess((v) => (v === '' ? null : v), z.enum(METHODS).nullable().optional()),
  vendor: nullableText(150),
  reference: nullableText(100),
});

const EXPENSE_SELECT = `
  e.*, b.name as branch_name, cu.full_name as created_by_name, au.full_name as approved_by_name,
  (select count(*)::int from documents d where d.entity_type = 'expense' and d.entity_id = e.id) as document_count`;
const EXPENSE_FROM = `
  from expenses e
  join branches b on b.id = e.branch_id
  left join users cu on cu.id = e.created_by
  left join users au on au.id = e.approved_by`;

router.get('/', requirePermission('expenses.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
    category: z.enum(EXPENSE_CATEGORIES).optional(),
    status: z.enum(['pending', 'approved', 'rejected', 'paid']).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const range = resolveDateRange(req.query, 'this_month');
  const where = `
    where ($1::uuid[] is null or e.branch_id = any($1))
      and e.expense_date between $2 and $3
      and ($4::text is null or e.description ilike '%' || $4 || '%' or e.vendor ilike '%' || $4 || '%' or e.reference ilike '%' || $4 || '%')
      and ($5::text is null or e.category = $5)
      and ($6::text is null or e.status = $6)`;
  const params = [branchIds, range.from, range.to, filters.search || null, filters.category ?? null, filters.status ?? null];
  const [result, byCategory, totals] = await Promise.all([
    pagedQuery({ select: EXPENSE_SELECT, from: `${EXPENSE_FROM} ${where}`, orderBy: 'e.expense_date desc, e.created_at desc', params, page: filters.page, pageSize: filters.pageSize }),
    query(
      `select e.category, coalesce(sum(e.amount), 0) as amount, count(*)::int as count
       ${EXPENSE_FROM} ${where} and e.status in ('approved', 'paid') group by 1 order by amount desc`,
      params,
    ),
    queryOne(
      `select coalesce(sum(e.amount) filter (where e.status in ('approved', 'paid')), 0) as approved_total,
              coalesce(sum(e.amount) filter (where e.status = 'pending'), 0) as pending_total,
              count(*) filter (where e.status = 'pending')::int as pending_count
       ${EXPENSE_FROM} ${where}`,
      params,
    ),
  ]);
  res.json({ ...result, summary: { ...totals, by_category: byCategory }, range });
});

const load = (id: string) => queryOne(`select ${EXPENSE_SELECT} ${EXPENSE_FROM} where e.id = $1`, [id]);

router.post('/', requirePermission('expenses.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(expenseSchema, req.body);
  assertBranchAccess(auth, body.branch_id);
  const row = await queryOne<{ id: string }>(
    `insert into expenses (branch_id, category, description, amount, expense_date, payment_method, vendor, reference, status, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9) returning id`,
    [body.branch_id, body.category, body.description, body.amount, body.expense_date, body.payment_method ?? null,
      body.vendor ?? null, body.reference ?? null, auth.user.id],
  );
  if (!row) throw new Error('Expense insert failed');
  await logActivity(req, {
    userId: auth.user.id, action: 'expense.created', entityType: 'expense', entityId: row.id, branchId: body.branch_id,
    details: { category: body.category, amount: body.amount },
  });
  await notifyAdminsAndBranch({
    type: 'info', title: 'Expense awaiting approval', message: `${body.category} · ${body.amount.toFixed(2)} — ${body.description}`,
    link: '/expenses?status=pending', branchId: body.branch_id,
  }, { excludeUserId: auth.user.id, roles: ['accountant'] });
  res.status(201).json({ data: await load(row.id) });
});

async function loadForChange(id: string) {
  const row = await queryOne<{ branch_id: string; status: string; created_by: string | null; amount: number; category: string }>(
    `select branch_id, status, created_by, amount, category from expenses where id = $1`, [id],
  );
  if (!row) throw notFound('Expense not found');
  return row;
}

router.put('/:id', requirePermission('expenses.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(expenseSchema, req.body);
  const existing = await loadForChange(id);
  assertBranchAccess(auth, existing.branch_id);
  assertBranchAccess(auth, body.branch_id);
  if (!['pending', 'rejected'].includes(existing.status)) throw conflict('Approved expenses cannot be edited');
  await query(
    `update expenses set branch_id=$2, category=$3, description=$4, amount=$5, expense_date=$6, payment_method=$7, vendor=$8,
            reference=$9, status='pending', rejection_reason=null where id = $1`,
    [id, body.branch_id, body.category, body.description, body.amount, body.expense_date, body.payment_method ?? null, body.vendor ?? null, body.reference ?? null],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'expense.updated', entityType: 'expense', entityId: id, branchId: body.branch_id,
    details: { amount: { from: existing.amount, to: body.amount }, category: body.category },
  });
  res.json({ data: await load(id) });
});

const decisionSchema = z.object({
  decision: z.enum(['approve', 'reject', 'pay']),
  reason: nullableText(500),
  payment_method: z.preprocess((v) => (v === '' ? null : v), z.enum(METHODS).nullable().optional()),
  reference: nullableText(100),
});

router.post('/:id/decision', requirePermission('expenses.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(decisionSchema, req.body);
  const existing = await loadForChange(id);
  assertBranchAccess(auth, existing.branch_id);

  if (body.decision === 'approve' || body.decision === 'reject') {
    if (existing.status !== 'pending') throw conflict(`This expense is already ${existing.status}`);
    if (existing.created_by === auth.user.id && auth.user.role.code !== 'super_admin') {
      throw forbidden('Expenses must be approved by someone other than the person who recorded them');
    }
    if (body.decision === 'reject' && !body.reason) throw badRequest('Give a reason', { reason: 'Required' });
    await query(
      `update expenses set status = $2, approved_by = $3, approved_at = now(), rejection_reason = $4 where id = $1`,
      [id, body.decision === 'approve' ? 'approved' : 'rejected', auth.user.id, body.decision === 'reject' ? body.reason : null],
    );
  } else {
    if (existing.status !== 'approved') throw conflict('Only approved expenses can be marked as paid');
    if (!body.payment_method) throw badRequest('Select the payment method', { payment_method: 'Required' });
    await query(
      `update expenses set status = 'paid', payment_method = $2, reference = coalesce($3, reference) where id = $1`,
      [id, body.payment_method, body.reference ?? null],
    );
  }
  await logActivity(req, {
    userId: auth.user.id, action: `expense.${body.decision === 'approve' ? 'approved' : body.decision === 'reject' ? 'rejected' : 'paid'}`,
    entityType: 'expense', entityId: id, branchId: existing.branch_id,
    details: { amount: existing.amount, category: existing.category, reason: body.reason, method: body.payment_method },
  });
  res.json({ data: await load(id) });
});

router.delete('/:id', requirePermission('expenses.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const existing = await loadForChange(id);
  assertBranchAccess(auth, existing.branch_id);
  if (!['pending', 'rejected'].includes(existing.status)) throw conflict('Approved or paid expenses cannot be deleted');
  await query(`delete from expenses where id = $1`, [id]);
  const files = await query<{ file_path: string }>(
    `delete from documents where entity_type = 'expense' and entity_id = $1 returning file_path`, [id],
  );
  await Promise.all(files.map((file) => removeObject(file.file_path).catch(() => undefined)));
  await logActivity(req, {
    userId: auth.user.id, action: 'expense.deleted', entityType: 'expense', entityId: id, branchId: existing.branch_id,
    details: { amount: existing.amount, category: existing.category },
  });
  res.json({ data: { id } });
});

export default router;
