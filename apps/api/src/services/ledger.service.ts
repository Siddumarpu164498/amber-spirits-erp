import type { PoolClient } from '../db/pool.js'
import { queryOne } from '../db/pool.js';
import { AppError } from '../lib/errors.js';
import { nextDocumentNumber } from './sequence.service.js';

export type PaymentMethod = 'cash' | 'card' | 'upi' | 'bank_transfer' | 'cheque' | 'other';
export const PAYMENT_METHODS = ['cash', 'card', 'upi', 'bank_transfer', 'cheque', 'other'] as const;

export interface PaymentInput {
  branchId: string;
  direction: 'in' | 'out';
  partyType: 'customer' | 'supplier' | 'employee' | 'other';
  customerId?: string | null;
  supplierId?: string | null;
  employeeId?: string | null;
  saleId?: string | null;
  purchaseId?: string | null;
  chequeId?: string | null;
  amount: number;
  method: PaymentMethod;
  reference?: string | null;
  paymentDate?: string | null;
  notes?: string | null;
  userId: string | null;
  externalReference?: string | null;
  importId?: string | null;
  /** Name printed on the receipt for incoming payments. */
  receivedFrom?: string | null;
}

/** Recalculates a sale's paid amount and payment status from its non-void payments. */
export async function recomputeSale(client: PoolClient, saleId: string) {
  await client.query(
    `with paid as (
       select coalesce(sum(case when direction = 'in' then amount else -amount end), 0) as net,
              coalesce(sum(amount) filter (where direction = 'in'), 0) as received
         from payments where sale_id = $1 and status = 'completed'
     )
     update sales s set
       paid_amount = greatest(paid.net, 0),
       payment_status = case
         when s.status = 'void' then case when paid.received > 0 then 'refunded' else 'unpaid' end
         when s.total_amount - s.refunded_amount <= 0 then 'refunded'
         when greatest(paid.net, 0) >= s.total_amount - s.refunded_amount then 'paid'
         when paid.net > 0 then 'partial'
         else 'unpaid' end
     from paid where s.id = $1`,
    [saleId],
  );
}

/** Recalculates a purchase's paid amount and payment status from its non-void payments. */
export async function recomputePurchase(client: PoolClient, purchaseId: string) {
  await client.query(
    `with paid as (
       select coalesce(sum(case when direction = 'out' then amount else -amount end), 0) as net
         from payments where purchase_id = $1 and status = 'completed'
     )
     update purchases p set
       paid_amount = greatest(paid.net, 0),
       payment_status = case
         when greatest(paid.net, 0) >= p.total_amount and p.total_amount > 0 then 'paid'
         when paid.net > 0 then 'partial'
         else 'unpaid' end
     from paid where p.id = $1`,
    [purchaseId],
  );
}

/** Outstanding amount still due on a sale (0 when fully settled). */
export async function saleBalance(client: PoolClient, saleId: string) {
  const row = await queryOne<{ balance: number }>(
    `select greatest(total_amount - refunded_amount - paid_amount, 0) as balance from sales where id = $1`, [saleId], client,
  );
  return row?.balance ?? 0;
}

export async function purchaseBalance(client: PoolClient, purchaseId: string) {
  const row = await queryOne<{ balance: number }>(
    `select greatest(total_amount - paid_amount, 0) as balance from purchases where id = $1`, [purchaseId], client,
  );
  return row?.balance ?? 0;
}

/**
 * Inserts a payment, refreshes the linked sale/purchase balance and, for incoming money,
 * issues a numbered receipt. Must run inside a transaction.
 */
export async function recordPayment(client: PoolClient, input: PaymentInput) {
  if (!(input.amount > 0)) throw new AppError(422, 'Payment amount must be greater than zero', 'INVALID_AMOUNT');
  const payment = await queryOne<{ id: string; payment_date: string }>(
    `insert into payments (branch_id, direction, party_type, customer_id, supplier_id, employee_id, sale_id, purchase_id,
                           cheque_id, amount, method, reference, payment_date, notes, created_by, external_reference, import_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,coalesce($13::timestamptz, now()),$14,$15,$16,$17)
     returning id, payment_date`,
    [
      input.branchId, input.direction, input.partyType, input.customerId ?? null, input.supplierId ?? null,
      input.employeeId ?? null, input.saleId ?? null, input.purchaseId ?? null, input.chequeId ?? null,
      Math.round(input.amount * 100) / 100, input.method, input.reference ?? null, input.paymentDate ?? null,
      input.notes ?? null, input.userId, input.externalReference ?? null, input.importId ?? null,
    ],
    client,
  );
  if (!payment) throw new Error('Payment insert failed');
  if (input.saleId) await recomputeSale(client, input.saleId);
  if (input.purchaseId) await recomputePurchase(client, input.purchaseId);

  let receiptNumber: string | null = null;
  if (input.direction === 'in') {
    receiptNumber = await issueReceipt(client, payment.id, input.userId, input.receivedFrom ?? null);
  }
  return { id: payment.id, receiptNumber };
}

/** Creates the receipt for a payment if it does not have one yet; returns its number. */
export async function issueReceipt(client: PoolClient, paymentId: string, userId: string | null, issuedTo: string | null) {
  const existing = await queryOne<{ receipt_number: string }>(`select receipt_number from receipts where payment_id = $1`, [paymentId], client);
  if (existing) return existing.receipt_number;
  const payment = await queryOne<{
    branch_id: string; amount: number; method: string; reference: string | null; sale_id: string | null; payment_date: string;
    party: string | null;
  }>(
    `select p.branch_id, p.amount, p.method, p.reference, p.sale_id, p.payment_date,
            coalesce(c.full_name, s.name, e.full_name) as party
       from payments p
       left join customers c on c.id = p.customer_id
       left join suppliers s on s.id = p.supplier_id
       left join employees e on e.id = p.employee_id
      where p.id = $1`,
    [paymentId],
    client,
  );
  if (!payment) throw new AppError(404, 'Payment not found', 'NOT_FOUND');
  const number = await nextDocumentNumber(client, payment.branch_id, 'RCP');
  await client.query(
    `insert into receipts (branch_id, receipt_number, payment_id, amount, issued_to, issued_date, payment_method, reference, sale_id, created_by)
     values ($1, $2, $3, $4, $5, ($6::timestamptz)::date, $7, $8, $9, $10)`,
    [
      payment.branch_id, number, paymentId, payment.amount, issuedTo ?? payment.party ?? 'Walk-in customer',
      payment.payment_date, payment.method, payment.reference, payment.sale_id, userId,
    ],
  );
  return number;
}
