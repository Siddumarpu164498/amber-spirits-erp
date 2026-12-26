import { Router } from 'express';
import costSheetsRoutes from './cost-sheets.routes.js';
import financeImportRoutes from './finance-import.routes.js';
import materialsRoutes from './materials.routes.js';
import packingWorkbooksRoutes from './packing-workbooks.routes.js';
import packingContiRoutes from './packing-conti/packing-conti.routes.js';
import stockWorkingRoutes from './stock-working/stock-working.routes.js';
import { hasAtMostTwoDecimals } from './finance.calc.js';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { businessToday, daysBetween, previousWindow, resolveDateRange } from '../../lib/dates.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import {
  branchPerformance, expensesByCategory, financeSeries, financeTotals, outstandingBalances, profitAndLoss, supplierBalances,
} from '../../services/finance.service.js';

const router = Router();

router.use('/materials', materialsRoutes);
router.use('/cost-sheets', costSheetsRoutes);
router.use('/imports', financeImportRoutes);
router.use('/packing-workbooks', packingWorkbooksRoutes);
router.use('/packing-conti', packingContiRoutes);
router.use('/stock-working', stockWorkingRoutes);

router.get('/summary', requirePermission('finance.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const range = resolveDateRange(req.query, 'this_month');
  const previous = previousWindow(range);
  const bucket = daysBetween(range.from, range.to) > 92 ? 'month' : 'day';
  const [current, prior, outstanding, series, branches, expenses, suppliers] = await Promise.all([
    financeTotals(branchIds, range.from, range.to),
    financeTotals(branchIds, previous.from, previous.to),
    outstandingBalances(branchIds),
    financeSeries(branchIds, range.from, range.to, bucket),
    branchPerformance(branchIds, range.from, range.to),
    expensesByCategory(branchIds, range.from, range.to),
    supplierBalances(branchIds, 10),
  ]);
  res.json({
    data: {
      range, bucket, totals: current,
      previous: { range: previous, totals: prior },
      outstanding, series, branches, expenses_by_category: expenses, supplier_balances: suppliers,
    },
  });
});

router.get('/profit-loss', requireAnyPermission('profit_loss.view', 'finance.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const range = resolveDateRange(req.query, 'this_month');
  const bucket = daysBetween(range.from, range.to) > 62 ? 'month' : 'day';
  const [statement, branches, series] = await Promise.all([
    profitAndLoss(branchIds, range.from, range.to),
    branchPerformance(branchIds, range.from, range.to),
    financeSeries(branchIds, range.from, range.to, bucket),
  ]);
  res.json({ data: { range, bucket, ...statement, branches, series } });
});

// ---------------------------------------------------------------------
// Other authorised income (commissions from distributors, scrap sales, rent received…)
// ---------------------------------------------------------------------

const incomeSchema = z.object({
  branch_id: z.guid('Select a branch'),
  category: z.string().trim().min(2, 'Enter a category').max(60)
    .regex(/^[\p{L}\p{N}][\p{L}\p{N} &/().,'-]*$/u, 'Use letters, numbers, spaces and & / ( ) . , \' - only'),
  description: z.string().trim().min(3, 'Describe the income').max(500),
  amount: z.coerce.number().positive('Amount must be greater than zero').max(99_999_999)
    .refine(hasAtMostTwoDecimals, 'Use at most 2 decimal places'),
  income_date: z.iso.date('Enter the date').refine((date) => date <= businessToday(), 'Income cannot be dated in the future'),
  payment_method: z.enum(['cash', 'card', 'upi', 'bank_transfer', 'cheque', 'other']),
  reference: nullableText(100),
});

const INCOME_SELECT = `i.*, b.name as branch_name, u.full_name as created_by_name`;
const INCOME_FROM = `from other_income i join branches b on b.id = i.branch_id left join users u on u.id = i.created_by`;

router.get('/income', requirePermission('finance.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
    status: z.enum(['recorded', 'void']).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const range = resolveDateRange(req.query, 'this_month');
  const where = `
    where ($1::uuid[] is null or i.branch_id = any($1)) and i.income_date between $2 and $3
      and ($4::text is null or i.description ilike '%' || $4 || '%' or i.category ilike '%' || $4 || '%' or i.reference ilike '%' || $4 || '%')
      and ($5::text is null or i.status = $5)`;
  const params = [branchIds, range.from, range.to, filters.search || null, filters.status ?? null];
  const [result, total, categories] = await Promise.all([
    pagedQuery({ select: INCOME_SELECT, from: `${INCOME_FROM} ${where}`, orderBy: 'i.income_date desc, i.created_at desc', params, page: filters.page, pageSize: filters.pageSize }),
    queryOne(`select coalesce(sum(i.amount) filter (where i.status = 'recorded'), 0) as total ${INCOME_FROM} ${where}`, params),
    query(`select distinct category from other_income where ($1::uuid[] is null or branch_id = any($1)) order by 1`, [branchIds]),
  ]);
  res.json({ ...result, summary: total, categories: categories.map((row) => (row as { category: string }).category), range });
});

router.post('/income', requirePermission('finance.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(incomeSchema, req.body);
  assertBranchAccess(auth, body.branch_id);
  const row = await queryOne<{ id: string }>(
    `insert into other_income (branch_id, category, description, amount, income_date, payment_method, reference, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [body.branch_id, body.category, body.description, body.amount, body.income_date, body.payment_method, body.reference ?? null, auth.user.id],
  );
  if (!row) throw new Error('Income insert failed');
  await logActivity(req, {
    userId: auth.user.id, action: 'income.recorded', entityType: 'other_income', entityId: row.id, branchId: body.branch_id,
    details: { category: body.category, amount: body.amount },
  });
  res.status(201).json({ data: await queryOne(`select ${INCOME_SELECT} ${INCOME_FROM} where i.id = $1`, [row.id]) });
});

router.put('/income/:id', requirePermission('finance.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(incomeSchema, req.body);
  const existing = await queryOne<{ branch_id: string; status: string; amount: number }>(`select branch_id, status, amount from other_income where id = $1`, [id]);
  if (!existing) throw notFound('Income entry not found');
  assertBranchAccess(auth, existing.branch_id);
  assertBranchAccess(auth, body.branch_id);
  if (existing.status === 'void') throw conflict('Void entries cannot be edited');
  await query(
    `update other_income set branch_id=$2, category=$3, description=$4, amount=$5, income_date=$6, payment_method=$7, reference=$8 where id = $1`,
    [id, body.branch_id, body.category, body.description, body.amount, body.income_date, body.payment_method, body.reference ?? null],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'income.updated', entityType: 'other_income', entityId: id, branchId: body.branch_id,
    details: { amount: { from: existing.amount, to: body.amount } },
  });
  res.json({ data: await queryOne(`select ${INCOME_SELECT} ${INCOME_FROM} where i.id = $1`, [id]) });
});

router.post('/income/:id/void', requirePermission('finance.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { reason } = parse(z.object({ reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500) }), req.body);
  const existing = await queryOne<{ branch_id: string; status: string; amount: number }>(`select branch_id, status, amount from other_income where id = $1`, [id]);
  if (!existing) throw notFound('Income entry not found');
  assertBranchAccess(auth, existing.branch_id);
  if (existing.status === 'void') throw badRequest('Already void');
  await query(`update other_income set status = 'void', void_reason = $2 where id = $1`, [id, reason]);
  await logActivity(req, {
    userId: auth.user.id, action: 'income.voided', entityType: 'other_income', entityId: id, branchId: existing.branch_id,
    details: { amount: existing.amount, reason },
  });
  res.json({ data: await queryOne(`select ${INCOME_SELECT} ${INCOME_FROM} where i.id = $1`, [id]) });
});

export default router;
