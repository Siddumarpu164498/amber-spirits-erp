import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { resolveDateRange } from '../../lib/dates.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { pagedQuery, round2 } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import {
  issueReceipt, purchaseBalance, receivedValueSql, recomputePurchase, recomputeSale, recordPayment, saleBalance,
} from '../../services/ledger.service.js';

const router = Router();

// payment_date is stored as timestamptz (midnight in the business timezone) but is a calendar date
  // to the business; casting to date keeps the API response as YYYY-MM-DD.
const PAYMENT_SELECT = `
  p.*, b.name as branch_name, c.full_name as customer_name, s.name as supplier_name, e.full_name as employee_name,
  sa.invoice_number, pu.purchase_number, ch.cheque_number, u.full_name as created_by_name, r.receipt_number, r.id as receipt_id,
  p.payment_date::date as payment_date`;
const PAYMENT_FROM = `
  from payments p
  join branches b on b.id = p.branch_id
  left join customers c on c.id = p.customer_id
  left join suppliers s on s.id = p.supplier_id
  left join employees e on e.id = p.employee_id
  left join sales sa on sa.id = p.sale_id
  left join purchases pu on pu.id = p.purchase_id
  left join cheques ch on ch.id = p.cheque_id
  left join users u on u.id = p.created_by
  left join receipts r on r.payment_id = p.id`;

router.get('/', requireAnyPermission('payments.view', 'finance.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
    direction: z.enum(['in', 'out']).optional(),
    method: z.enum(['cash', 'card', 'upi', 'bank_transfer', 'cheque', 'other']).optional(),
    party_type: z.enum(['customer', 'supplier', 'employee', 'other']).optional(),
    status: z.enum(['completed', 'void']).optional(),
    supplier_id: z.guid().optional(),
    customer_id: z.guid().optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const range = resolveDateRange(req.query, 'last_30_days');
  const where = `
    where ($1::uuid[] is null or p.branch_id = any($1))
      and p.payment_date >= $2::date and p.payment_date < $3::date + 1
      and ($4::text is null or p.reference ilike '%' || $4 || '%' or sa.invoice_number ilike '%' || $4 || '%'
           or pu.purchase_number ilike '%' || $4 || '%' or c.full_name ilike '%' || $4 || '%' or s.name ilike '%' || $4 || '%'
           or r.receipt_number ilike '%' || $4 || '%')
      and ($5::text is null or p.direction = $5)
      and ($6::text is null or p.method = $6)
      and ($7::text is null or p.party_type = $7)
      and ($8::text is null or p.status = $8)
      and ($9::uuid is null or p.supplier_id = $9)
      and ($10::uuid is null or p.customer_id = $10)`;
  const params = [
    branchIds, range.from, range.to, filters.search || null, filters.direction ?? null, filters.method ?? null,
    filters.party_type ?? null, filters.status ?? null, filters.supplier_id ?? null, filters.customer_id ?? null,
  ];
  const [result, summary] = await Promise.all([
    pagedQuery({ select: PAYMENT_SELECT, from: `${PAYMENT_FROM} ${where}`, orderBy: 'p.payment_date desc', params, page: filters.page, pageSize: filters.pageSize }),
    queryOne(
      `select coalesce(sum(p.amount) filter (where p.direction = 'in' and p.status = 'completed'), 0) as total_in,
              coalesce(sum(p.amount) filter (where p.direction = 'out' and p.status = 'completed'), 0) as total_out,
              count(*)::int as count
       ${PAYMENT_FROM} ${where}`,
      params,
    ),
  ]);
  res.json({ ...result, summary, range });
});

/** Open customer invoices and supplier bills for the payment form. */
router.get('/open-documents', requirePermission('payments.create'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(z.object({ branch_id: uuidParam, customer_id: z.guid().optional(), supplier_id: z.guid().optional() }), req.query);
  assertBranchAccess(auth, filters.branch_id);
  const [sales, purchases] = await Promise.all([
    query(
      `select s.id, s.invoice_number, s.sale_date, s.total_amount - s.refunded_amount as net_amount, s.paid_amount,
              greatest(s.total_amount - s.refunded_amount - s.paid_amount, 0) as balance, c.full_name as customer_name, s.customer_id
         from sales s left join customers c on c.id = s.customer_id
        where s.branch_id = $1 and s.status <> 'void' and s.total_amount - s.refunded_amount - s.paid_amount > 0
          and ($2::uuid is null or s.customer_id = $2)
        order by s.sale_date limit 200`,
      [filters.branch_id, filters.customer_id ?? null],
    ),
    query(
      `select p.id, p.purchase_number, p.purchase_date, p.total_amount, p.paid_amount, greatest(${receivedValueSql('p')} - p.paid_amount, 0) as balance,
              s.name as supplier_name, p.supplier_id
         from purchases p join suppliers s on s.id = p.supplier_id
        where p.branch_id = $1 and p.status not in ('draft', 'cancelled') and ${receivedValueSql('p')} - p.paid_amount > 0
          and ($2::uuid is null or p.supplier_id = $2)
        order by p.purchase_date limit 200`,
      [filters.branch_id, filters.supplier_id ?? null],
    ),
  ]);
  res.json({ data: { sales, purchases } });
});

const paymentSchema = z.object({
  branch_id: z.guid('Select a branch'),
  direction: z.enum(['in', 'out']),
  party_type: z.enum(['customer', 'supplier', 'employee', 'other']),
  customer_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  supplier_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  employee_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  sale_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  purchase_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  amount: z.coerce.number().positive('Amount must be greater than zero').max(99_999_999),
  method: z.enum(['cash', 'card', 'upi', 'bank_transfer', 'other']),
  reference: nullableText(100),
  payment_date: z.iso.date('Enter the payment date'),
  received_from: nullableText(150),
  notes: nullableText(500),
});

router.post('/', requirePermission('payments.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(paymentSchema, req.body);
  assertBranchAccess(auth, body.branch_id);
  if (body.method !== 'cash' && body.method !== 'other' && !body.reference) {
    throw badRequest('Enter the transaction reference', { reference: 'Required for card, UPI and bank transfers' });
  }

  const created = await withTransaction(async (client) => {
    let customerId = body.customer_id ?? null;
    let supplierId = body.supplier_id ?? null;
    if (body.sale_id) {
      const sale = await queryOne<{ branch_id: string; customer_id: string | null; status: string; invoice_number: string }>(
        `select branch_id, customer_id, status, invoice_number from sales where id = $1 for update`, [body.sale_id], client,
      );
      if (!sale || sale.branch_id !== body.branch_id) throw badRequest('Invoice not found in this branch');
      if (sale.status === 'void') throw conflict('This sale was cancelled');
      if (body.direction !== 'in') throw badRequest('Customer invoice payments must be incoming');
      const balance = await saleBalance(client, body.sale_id);
      if (round2(body.amount) > balance) throw conflict(`Only ${balance.toFixed(2)} is outstanding on ${sale.invoice_number}`);
      customerId = sale.customer_id;
    }
    if (body.purchase_id) {
      const purchase = await queryOne<{ branch_id: string; supplier_id: string; status: string; purchase_number: string }>(
        `select branch_id, supplier_id, status, purchase_number from purchases where id = $1 for update`, [body.purchase_id], client,
      );
      if (!purchase || purchase.branch_id !== body.branch_id) throw badRequest('Purchase not found in this branch');
      if (['draft', 'cancelled'].includes(purchase.status)) throw conflict(`Purchase ${purchase.purchase_number} is ${purchase.status}`);
      if (body.direction !== 'out') throw badRequest('Supplier bill payments must be outgoing');
      const balance = await purchaseBalance(client, body.purchase_id);
      if (round2(body.amount) > balance) throw conflict(`Only ${balance.toFixed(2)} is outstanding on ${purchase.purchase_number}`);
      supplierId = purchase.supplier_id;
    }
    if (body.party_type === 'customer' && !customerId && !body.received_from) throw badRequest('Select the customer', { customer_id: 'Required' });
    if (body.party_type === 'supplier' && !supplierId) throw badRequest('Select the supplier', { supplier_id: 'Required' });
    if (body.party_type === 'employee' && !body.employee_id) throw badRequest('Select the employee', { employee_id: 'Required' });
    if (customerId && !body.sale_id) {
      const customer = await queryOne<{ branch_id: string }>(`select branch_id from customers where id = $1`, [customerId], client);
      if (!customer || customer.branch_id !== body.branch_id) throw badRequest('Customer not found in this branch', { customer_id: 'Select a customer of this branch' });
    }

    const base = {
      branchId: body.branch_id, direction: body.direction, partyType: body.party_type, customerId, supplierId,
      employeeId: body.employee_id ?? null, purchaseId: body.purchase_id ?? null, method: body.method,
      reference: body.reference ?? null, paymentDate: body.payment_date, userId: auth.user.id, receivedFrom: body.received_from ?? null,
    } as const;
    // Money received from a customer without choosing an invoice settles their open invoices at this
    // branch oldest first, so the customer's outstanding balance always reflects what they paid.
    const allocations = customerId && !body.sale_id && body.direction === 'in'
      ? await allocateToOpenInvoices(client, body.branch_id, customerId, round2(body.amount))
      : [{ saleId: body.sale_id ?? null, amount: body.amount, invoice: null as string | null }];
    const payments: { id: string; receiptNumber: string | null }[] = [];
    for (const allocation of allocations) {
      payments.push(await recordPayment(client, {
        ...base, saleId: allocation.saleId, amount: allocation.amount,
        notes: [body.notes, allocation.invoice && allocations.length > 1 ? `Part of ${round2(body.amount).toFixed(2)} received, applied to ${allocation.invoice}` : null]
          .filter(Boolean).join(' · ') || null,
      }));
    }
    await logActivity(req, {
      userId: auth.user.id, action: `payment.${body.direction === 'in' ? 'received' : 'made'}`, entityType: 'payment',
      entityId: payments[0]!.id, branchId: body.branch_id,
      details: {
        amount: body.amount, method: body.method, party: body.party_type, receipts: payments.map((p) => p.receiptNumber).filter(Boolean),
        invoices: allocations.map((a) => a.invoice).filter(Boolean),
      },
    }, client);
    return payments.map((p) => p.id);
  });
  const rows = await query(`select ${PAYMENT_SELECT} ${PAYMENT_FROM} where p.id = any($1::uuid[]) order by p.created_at`, [created]);
  res.status(201).json({ data: rows[0], allocations: rows });
});

/**
 * Splits an unallocated customer receipt across the customer's open invoices at the branch, oldest first.
 * Rejects overpayment; a customer with nothing outstanding may still pay an advance (kept unallocated).
 */
async function allocateToOpenInvoices(client: Parameters<typeof saleBalance>[0], branchId: string, customerId: string, amount: number) {
  const open = await query<{ id: string; invoice_number: string; balance: number }>(
    `select id, invoice_number, greatest(total_amount - refunded_amount - paid_amount, 0) as balance
       from sales
      where branch_id = $1 and customer_id = $2 and status <> 'void' and total_amount - refunded_amount - paid_amount > 0
      order by sale_date, created_at
      for update`,
    [branchId, customerId],
    client,
  );
  if (open.length === 0) return [{ saleId: null, amount, invoice: null as string | null }];
  const outstanding = round2(open.reduce((sum, sale) => sum + sale.balance, 0));
  if (amount > outstanding) {
    throw conflict(`Only ${outstanding.toFixed(2)} is outstanding for this customer at this branch. Record the excess separately as an advance.`);
  }
  const allocations: { saleId: string | null; amount: number; invoice: string | null }[] = [];
  let left = amount;
  for (const sale of open) {
    if (left <= 0) break;
    const part = round2(Math.min(left, sale.balance));
    allocations.push({ saleId: sale.id, amount: part, invoice: sale.invoice_number });
    left = round2(left - part);
  }
  return allocations;
}

router.post('/:id/void', requirePermission('payments.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { reason } = parse(z.object({ reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500) }), req.body);
  await withTransaction(async (client) => {
    const payment = await queryOne<{ branch_id: string; status: string; sale_id: string | null; purchase_id: string | null; cheque_id: string | null; amount: number }>(
      `select branch_id, status, sale_id, purchase_id, cheque_id, amount from payments where id = $1 for update`, [id], client,
    );
    if (!payment) throw notFound('Payment not found');
    assertBranchAccess(auth, payment.branch_id);
    if (payment.status === 'void') throw conflict('This payment is already void');
    if (payment.cheque_id) throw conflict('Cheque payments are reversed by marking the cheque as bounced');
    await client.query(`update payments set status = 'void', void_reason = $2, voided_by = $3, voided_at = now() where id = $1`, [id, reason, auth.user.id]);
    await client.query(`update receipts set notes = trim(coalesce(notes, '') || ' VOID: ' || $2) where payment_id = $1`, [id, reason]);
    if (payment.sale_id) await recomputeSale(client, payment.sale_id);
    if (payment.purchase_id) await recomputePurchase(client, payment.purchase_id);
    await logActivity(req, {
      userId: auth.user.id, action: 'payment.voided', entityType: 'payment', entityId: id, branchId: payment.branch_id,
      details: { amount: payment.amount, reason },
    }, client);
  });
  const row = await queryOne(`select ${PAYMENT_SELECT} ${PAYMENT_FROM} where p.id = $1`, [id]);
  res.json({ data: row });
});

router.post('/:id/receipt', requirePermission('payments.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const payment = await queryOne<{ branch_id: string; status: string }>(`select branch_id, status from payments where id = $1`, [id]);
  if (!payment) throw notFound('Payment not found');
  assertBranchAccess(auth, payment.branch_id);
  if (payment.status === 'void') throw conflict('Receipts cannot be issued for void payments');
  const number = await withTransaction(async (client) => {
    const receipt = await issueReceipt(client, id, auth.user.id, null);
    await logActivity(req, { userId: auth.user.id, action: 'receipt.issued', entityType: 'payment', entityId: id, branchId: payment.branch_id, details: { receipt } }, client);
    return receipt;
  });
  const receipt = await queryOne(`select id, receipt_number from receipts where receipt_number = $1 and branch_id = $2`, [number, payment.branch_id]);
  res.status(201).json({ data: receipt });
});

export default router;
