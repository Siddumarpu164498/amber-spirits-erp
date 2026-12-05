import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { resolveDateRange } from '../../lib/dates.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { pagedQuery, round2 } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import { purchaseBalance, recordPayment, saleBalance } from '../../services/ledger.service.js';
import { notifyAdminsAndBranch } from '../../services/notification.service.js';
import { getCompanyProfile } from '../../services/settings.service.js';

const router = Router();

const STATUSES = ['received', 'deposited', 'cleared', 'bounced', 'cancelled'] as const;
type ChequeStatus = (typeof STATUSES)[number];

/** Allowed status changes. Issued cheques skip "deposited". */
const TRANSITIONS: Record<ChequeStatus, ChequeStatus[]> = {
  received: ['deposited', 'cleared', 'bounced', 'cancelled'],
  deposited: ['cleared', 'bounced'],
  bounced: ['deposited', 'cancelled'],
  cleared: [],
  cancelled: [],
};

const CHEQUE_SELECT = `
  ch.id, ch.branch_id, ch.direction, ch.cheque_number, ch.bank_name, ch.amount, ch.cheque_date, ch.party_name, ch.customer_id,
  ch.supplier_id, ch.status, ch.cleared_date, ch.deposited_date, ch.bounce_reason, ch.notes, ch.sale_id, ch.purchase_id,
  ch.payment_id, ch.account_holder, ch.ifsc_code, ch.created_at, ch.updated_at,
  case when ch.account_last4 is null then null else 'XXXXXX' || ch.account_last4 end as account_masked,
  b.name as branch_name, c.full_name as customer_name, s.name as supplier_name, sa.invoice_number, pu.purchase_number,
  u.full_name as created_by_name,
  (select count(*)::int from documents d where d.entity_type = 'cheque' and d.entity_id = ch.id) as document_count`;
const CHEQUE_FROM = `
  from cheques ch
  join branches b on b.id = ch.branch_id
  left join customers c on c.id = ch.customer_id
  left join suppliers s on s.id = ch.supplier_id
  left join sales sa on sa.id = ch.sale_id
  left join purchases pu on pu.id = ch.purchase_id
  left join users u on u.id = ch.created_by`;

router.get('/', requirePermission('cheques.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
    status: z.enum(STATUSES).optional(),
    direction: z.enum(['received', 'issued']).optional(),
    pending: z.enum(['true', 'false']).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const range = req.query.range || req.query.from ? resolveDateRange(req.query) : null;
  const where = `
    where ($1::uuid[] is null or ch.branch_id = any($1))
      and ($2::text is null or ch.cheque_number ilike '%' || $2 || '%' or ch.bank_name ilike '%' || $2 || '%' or ch.party_name ilike '%' || $2 || '%')
      and ($3::text is null or ch.status = $3)
      and ($4::text is null or ch.direction = $4)
      and (not $5::boolean or ch.status in ('received', 'deposited'))
      and ($6::date is null or ch.cheque_date >= $6) and ($7::date is null or ch.cheque_date <= $7)`;
  const params = [branchIds, filters.search || null, filters.status ?? null, filters.direction ?? null, filters.pending === 'true', range?.from ?? null, range?.to ?? null];
  const [result, summary] = await Promise.all([
    pagedQuery({ select: CHEQUE_SELECT, from: `${CHEQUE_FROM} ${where}`, orderBy: 'ch.cheque_date desc, ch.created_at desc', params, page: filters.page, pageSize: filters.pageSize }),
    query(
      `select ch.status, ch.direction, count(*)::int as count, coalesce(sum(ch.amount), 0) as amount ${CHEQUE_FROM} ${where} group by 1, 2`,
      params,
    ),
  ]);
  res.json({ ...result, summary });
});

router.get('/:id', requirePermission('cheques.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const cheque = await queryOne<{ branch_id: string }>(`select ${CHEQUE_SELECT} ${CHEQUE_FROM} where ch.id = $1`, [id]);
  if (!cheque) throw notFound('Cheque not found');
  assertBranchAccess(auth, cheque.branch_id);
  const history = await query(
    `select a.action, a.details, a.created_at, u.full_name as user_name from activity_logs a left join users u on u.id = a.user_id
      where a.entity_type = 'cheque' and a.entity_id = $1 order by a.created_at`,
    [id],
  );
  res.json({ data: { ...cheque, history } });
});

const chequeSchema = z.object({
  branch_id: z.guid('Select a branch'),
  direction: z.enum(['received', 'issued']),
  cheque_number: z.string().trim().regex(/^[0-9]{6,12}$/, 'Cheque numbers have 6-12 digits'),
  bank_name: z.string().trim().min(2, 'Bank name is required').max(120),
  account_holder: nullableText(150),
  account_number: z.preprocess((v) => (typeof v === 'string' ? v.replace(/\s/g, '') || null : v),
    z.string().regex(/^[0-9]{6,20}$/, 'Account numbers have 6-20 digits').nullable().optional()),
  ifsc_code: z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim().toUpperCase()) : v),
    z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid IFSC code').nullable().optional()),
  amount: z.coerce.number().positive('Amount must be greater than zero').max(99_999_999),
  cheque_date: z.iso.date('Enter the cheque date'),
  party_name: z.string().trim().min(2, 'Enter who the cheque is from / to').max(150),
  customer_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  supplier_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  sale_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  purchase_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  notes: nullableText(500),
});

/** Only the last four digits of an account number are stored. */
const last4 = (accountNumber: string | null | undefined) => (accountNumber ? accountNumber.slice(-4) : null);

router.post('/', requirePermission('cheques.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(chequeSchema, req.body);
  assertBranchAccess(auth, body.branch_id);
  const id = await withTransaction(async (client) => {
    if (body.sale_id) {
      if (body.direction !== 'received') throw badRequest('Cheques against customer invoices must be received cheques');
      const sale = await queryOne<{ branch_id: string; customer_id: string | null }>(`select branch_id, customer_id from sales where id = $1`, [body.sale_id], client);
      if (!sale || sale.branch_id !== body.branch_id) throw badRequest('Invoice not found in this branch');
      const balance = await saleBalance(client, body.sale_id);
      if (round2(body.amount) > balance) throw conflict(`Only ${balance.toFixed(2)} is outstanding on this invoice`);
      body.customer_id = sale.customer_id;
    }
    if (body.purchase_id) {
      if (body.direction !== 'issued') throw badRequest('Cheques against supplier bills must be issued cheques');
      const purchase = await queryOne<{ branch_id: string; supplier_id: string }>(`select branch_id, supplier_id from purchases where id = $1`, [body.purchase_id], client);
      if (!purchase || purchase.branch_id !== body.branch_id) throw badRequest('Purchase not found in this branch');
      const balance = await purchaseBalance(client, body.purchase_id);
      if (round2(body.amount) > balance) throw conflict(`Only ${balance.toFixed(2)} is outstanding on this purchase`);
      body.supplier_id = purchase.supplier_id;
    }
    const row = await queryOne<{ id: string }>(
      `insert into cheques (branch_id, direction, cheque_number, bank_name, account_holder, account_last4, ifsc_code, amount, cheque_date,
                            party_name, customer_id, supplier_id, sale_id, purchase_id, notes, status, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'received',$16) returning id`,
      [body.branch_id, body.direction, body.cheque_number, body.bank_name, body.account_holder ?? null, last4(body.account_number),
        body.ifsc_code ?? null, body.amount, body.cheque_date, body.party_name, body.customer_id ?? null, body.supplier_id ?? null,
        body.sale_id ?? null, body.purchase_id ?? null, body.notes ?? null, auth.user.id],
      client,
    );
    if (!row) throw new Error('Cheque insert failed');
    await logActivity(req, {
      userId: auth.user.id, action: 'cheque.recorded', entityType: 'cheque', entityId: row.id, branchId: body.branch_id,
      details: { number: body.cheque_number, amount: body.amount, direction: body.direction },
    }, client);
    return row.id;
  });
  const row = await queryOne(`select ${CHEQUE_SELECT} ${CHEQUE_FROM} where ch.id = $1`, [id]);
  res.status(201).json({ data: row });
});

router.put('/:id', requirePermission('cheques.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(chequeSchema.omit({ sale_id: true, purchase_id: true, direction: true, branch_id: true }), req.body);
  const existing = await queryOne<{ branch_id: string; status: string; account_last4: string | null }>(
    `select branch_id, status, account_last4 from cheques where id = $1`, [id],
  );
  if (!existing) throw notFound('Cheque not found');
  assertBranchAccess(auth, existing.branch_id);
  if (existing.status !== 'received') throw conflict('Only cheques that have not been deposited can be edited');
  await query(
    `update cheques set cheque_number=$2, bank_name=$3, account_holder=$4, account_last4=$5, ifsc_code=$6, amount=$7, cheque_date=$8,
            party_name=$9, customer_id=$10, supplier_id=$11, notes=$12 where id = $1`,
    [id, body.cheque_number, body.bank_name, body.account_holder ?? null, body.account_number ? last4(body.account_number) : existing.account_last4,
      body.ifsc_code ?? null, body.amount, body.cheque_date, body.party_name, body.customer_id ?? null, body.supplier_id ?? null, body.notes ?? null],
  );
  await logActivity(req, { userId: auth.user.id, action: 'cheque.updated', entityType: 'cheque', entityId: id, branchId: existing.branch_id, details: { amount: body.amount } });
  res.json({ data: await queryOne(`select ${CHEQUE_SELECT} ${CHEQUE_FROM} where ch.id = $1`, [id]) });
});

const statusSchema = z.object({
  status: z.enum(['deposited', 'cleared', 'bounced', 'cancelled']),
  date: z.iso.date('Enter the date'),
  reason: nullableText(500),
});

router.post('/:id/status', requirePermission('cheques.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(statusSchema, req.body);
  if ((body.status === 'bounced' || body.status === 'cancelled') && !body.reason) {
    throw badRequest('Give a reason', { reason: 'Required' });
  }
  await withTransaction(async (client) => {
    const cheque = await queryOne<{
      branch_id: string; status: ChequeStatus; direction: 'received' | 'issued'; amount: number; cheque_number: string;
      customer_id: string | null; supplier_id: string | null; sale_id: string | null; purchase_id: string | null; party_name: string;
      bank_name: string;
    }>(`select * from cheques where id = $1 for update`, [id], client);
    if (!cheque) throw notFound('Cheque not found');
    assertBranchAccess(auth, cheque.branch_id);
    if (!TRANSITIONS[cheque.status].includes(body.status)) throw conflict(`A ${cheque.status} cheque cannot be marked ${body.status}`);
    if (body.status === 'deposited' && cheque.direction === 'issued') throw conflict('Issued cheques are cleared or bounced by the bank');

    if (body.status === 'cleared') {
      // Income/expense is only recognised now that the bank has confirmed clearance.
      if (cheque.sale_id && round2(cheque.amount) > (await saleBalance(client, cheque.sale_id))) {
        throw conflict('The linked invoice no longer has this much outstanding. Edit the cheque link before clearing.');
      }
      if (cheque.purchase_id && round2(cheque.amount) > (await purchaseBalance(client, cheque.purchase_id))) {
        throw conflict('The linked purchase no longer has this much outstanding.');
      }
      const payment = await recordPayment(client, {
        branchId: cheque.branch_id, direction: cheque.direction === 'received' ? 'in' : 'out',
        partyType: cheque.customer_id ? 'customer' : cheque.supplier_id ? 'supplier' : 'other',
        customerId: cheque.customer_id, supplierId: cheque.supplier_id, saleId: cheque.sale_id, purchaseId: cheque.purchase_id,
        chequeId: id, amount: cheque.amount, method: 'cheque', reference: `${cheque.bank_name} #${cheque.cheque_number}`,
        paymentDate: body.date, userId: auth.user.id, receivedFrom: cheque.party_name, notes: body.reason ?? null,
      });
      await client.query(`update cheques set status = 'cleared', cleared_date = $2, payment_id = $3 where id = $1`, [id, body.date, payment.id]);
    } else if (body.status === 'deposited') {
      await client.query(`update cheques set status = 'deposited', deposited_date = $2, bounce_reason = null where id = $1`, [id, body.date]);
    } else if (body.status === 'bounced') {
      await client.query(`update cheques set status = 'bounced', bounce_reason = $2 where id = $1`, [id, body.reason]);
      await notifyAdminsAndBranch({
        type: 'error', title: 'Cheque bounced',
        message: `Cheque #${cheque.cheque_number} (${cheque.bank_name}) from ${cheque.party_name} for ${cheque.amount.toFixed(2)} bounced: ${body.reason}`,
        link: `/cheques?id=${id}`, branchId: cheque.branch_id,
      }, { excludeUserId: auth.user.id, roles: ['accountant'] }, client);
    } else {
      await client.query(`update cheques set status = 'cancelled', notes = trim(coalesce(notes, '') || ' Cancelled: ' || $2) where id = $1`, [id, body.reason]);
    }

    await logActivity(req, {
      userId: auth.user.id, action: `cheque.${body.status}`, entityType: 'cheque', entityId: id, branchId: cheque.branch_id,
      details: { number: cheque.cheque_number, from: cheque.status, to: body.status, date: body.date, reason: body.reason, amount: cheque.amount },
    }, client);
  });
  res.json({ data: await queryOne(`select ${CHEQUE_SELECT} ${CHEQUE_FROM} where ch.id = $1`, [id]) });
});

router.delete('/:id', requirePermission('cheques.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const cheque = await queryOne<{ branch_id: string; status: string; cheque_number: string; payment_id: string | null }>(
    `select branch_id, status, cheque_number, payment_id from cheques where id = $1`, [id],
  );
  if (!cheque) throw notFound('Cheque not found');
  assertBranchAccess(auth, cheque.branch_id);
  if (!['received', 'cancelled'].includes(cheque.status) || cheque.payment_id) {
    throw conflict('Only cheques that were never deposited can be deleted. Cancel it instead.');
  }
  await query(`delete from cheques where id = $1`, [id]);
  await logActivity(req, { userId: auth.user.id, action: 'cheque.deleted', entityType: 'cheque', entityId: id, branchId: cheque.branch_id, details: { number: cheque.cheque_number } });
  res.json({ data: { id } });
});

// ---------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------

export const receiptsRouter = Router();

const RECEIPT_SELECT = `
  r.*, b.name as branch_name, b.code as branch_code, b.address_line as branch_address, b.phone as branch_phone,
  u.full_name as employee_name, p.direction, p.status as payment_status, p.payment_date, sa.invoice_number,
  coalesce(c.full_name, s.name) as party_name`;
const RECEIPT_FROM = `
  from receipts r
  join branches b on b.id = r.branch_id
  left join users u on u.id = r.created_by
  left join payments p on p.id = r.payment_id
  left join sales sa on sa.id = r.sale_id
  left join customers c on c.id = p.customer_id
  left join suppliers s on s.id = p.supplier_id`;

receiptsRouter.get('/', requirePermission('cheques.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
    method: z.enum(['cash', 'card', 'upi', 'bank_transfer', 'cheque', 'other']).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const range = resolveDateRange(req.query, 'last_30_days');
  const result = await pagedQuery({
    select: RECEIPT_SELECT,
    from: `${RECEIPT_FROM}
      where ($1::uuid[] is null or r.branch_id = any($1))
        and r.issued_date between $2 and $3
        and ($4::text is null or r.receipt_number ilike '%' || $4 || '%' or r.issued_to ilike '%' || $4 || '%' or r.reference ilike '%' || $4 || '%'
             or sa.invoice_number ilike '%' || $4 || '%')
        and ($5::text is null or r.payment_method = $5)`,
    orderBy: 'r.issued_date desc, r.created_at desc',
    params: [branchIds, range.from, range.to, filters.search || null, filters.method ?? null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json({ ...result, range });
});

receiptsRouter.get('/:id', requirePermission('cheques.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const receipt = await queryOne<{ branch_id: string }>(`select ${RECEIPT_SELECT} ${RECEIPT_FROM} where r.id = $1`, [id]);
  if (!receipt) throw notFound('Receipt not found');
  assertBranchAccess(auth, receipt.branch_id);
  res.json({ data: { ...receipt, company: await getCompanyProfile() } });
});

export default router;
