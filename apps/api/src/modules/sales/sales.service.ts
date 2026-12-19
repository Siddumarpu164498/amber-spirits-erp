import type { PoolClient } from '../../db/pool.js'
import { query, queryOne } from '../../db/pool.js';
import { AppError, badRequest, conflict } from '../../lib/errors.js';
import { round2 } from '../../lib/paging.js';
import { applyCustomerAdvance, customerAdvance, recordPayment } from '../../services/ledger.service.js';
import { nextDocumentNumber } from '../../services/sequence.service.js';
import { applyStockChanges, type StockResult } from '../../services/stock.service.js';
import { assertChequeNumberFree } from '../cheques/cheques.service.js';
import { calculateSale, mrpViolations, type PricedProduct, type SaleTotals } from './sales.calc.js';

export const SALE_PAYMENT_METHODS = ['cash', 'card', 'upi', 'bank_transfer', 'cheque', 'credit'] as const;
export type SalePaymentMethod = (typeof SALE_PAYMENT_METHODS)[number];

export interface ChequeDetails {
  cheque_number: string;
  bank_name: string;
  cheque_date: string;
  party_name?: string | null;
  account_last4?: string | null;
  ifsc_code?: string | null;
}

export interface CreateSaleInput {
  branchId: string;
  userId: string | null;
  customerId?: string | null;
  items: { productId: string; quantity: number; unitPrice?: number }[];
  discountAmount: number;
  paymentMethod: SalePaymentMethod;
  paymentReference?: string | null;
  cheque?: ChequeDetails | null;
  notes?: string | null;
  /** Imports only. */
  invoiceNumber?: string | null;
  saleDate?: string | null;
  source?: 'pos' | 'excel';
  importId?: string | null;
  /** Imports may choose not to touch stock (e.g. stock maintained separately). */
  updateStock?: boolean;
  /** POS double-submit protection: one id per cart (see migration 028). */
  clientRequestId?: string | null;
}

export async function loadPricedProducts(client: PoolClient, branchId: string, productIds: string[]) {
  const rows = await query<PricedProduct & { is_active: boolean; in_catalogue: boolean }>(
    `select p.id, p.name, p.selling_price, p.cost_price, p.tax_rate, p.tax_inclusive, p.mrp, p.is_active,
            coalesce(bi.is_active, false) as in_catalogue
       from products p left join branch_inventory bi on bi.product_id = p.id and bi.branch_id = $1
      where p.id = any($2)`,
    [branchId, productIds],
    client,
  );
  return new Map(rows.map((row) => [row.id, row]));
}

/** Creates a sale with its items, stock deductions and payment/cheque records. Runs in the caller's transaction. */
export async function createSale(client: PoolClient, input: CreateSaleInput) {
  const branch = await queryOne<{ status: string; name: string }>(`select status, name from branches where id = $1`, [input.branchId], client);
  if (!branch) throw badRequest('Branch not found');
  if (branch.status !== 'active') throw conflict(`${branch.name} is ${branch.status}; sales cannot be recorded`);

  const merged = new Map<string, { productId: string; quantity: number; unitPrice?: number }>();
  for (const item of input.items) {
    const key = `${item.productId}:${item.unitPrice ?? ''}`;
    const existing = merged.get(key);
    if (existing) existing.quantity += item.quantity;
    else merged.set(key, { ...item });
  }
  const items = [...merged.values()];
  const products = await loadPricedProducts(client, input.branchId, items.map((item) => item.productId));
  for (const item of items) {
    const product = products.get(item.productId);
    if (!product) throw badRequest('One of the products no longer exists');
    if (input.source !== 'excel' && (!product.is_active || !product.in_catalogue)) {
      throw conflict(`${product.name} is not available for sale at ${branch.name}`);
    }
  }
  if (input.source !== 'excel') assertWithinMrp(items.map((item) => products.get(item.productId)!));

  const totals: SaleTotals = calculateSale(items, products, input.discountAmount);

  let customer: { id: string; full_name: string; credit_limit: number; branch_id: string; status: string } | null = null;
  if (input.customerId) {
    // Credit sales lock the customer so concurrent sales cannot spend the same advance or credit headroom.
    customer = await queryOne(
      `select id, full_name, credit_limit, branch_id, status from customers where id = $1${input.paymentMethod === 'credit' ? ' for update' : ''}`,
      [input.customerId],
      client,
    );
    if (!customer) throw badRequest('Customer not found');
    if (customer.status === 'blocked') throw conflict(`${customer.full_name} is blocked and cannot be billed`);
    if (input.source !== 'excel' && customer.branch_id !== input.branchId) {
      throw badRequest(`${customer.full_name} is a customer of another branch`, { customer_id: 'Select a customer of this branch' });
    }
  }
  // Money the customer paid in advance settles a credit sale first; only the rest needs credit.
  const advance = input.paymentMethod === 'credit' && customer && input.source !== 'excel' ? await customerAdvance(client, customer.id) : 0;
  if (input.paymentMethod === 'credit' && !(customer && advance >= totals.total)) {
    if (!customer) throw badRequest('Select a customer for credit sales', { customer_id: 'Required for credit sales' });
    if (customer.credit_limit <= 0) throw conflict(`${customer.full_name} has no credit limit set`);
    const outstanding = await queryOne<{ amount: number }>(
      `select coalesce(sum(greatest(total_amount - refunded_amount - paid_amount, 0)), 0) as amount
         from sales where customer_id = $1 and status <> 'void'`,
      [customer.id],
      client,
    );
    const due = round2((outstanding?.amount ?? 0) + totals.total - advance);
    if (due > customer.credit_limit) {
      throw conflict(`This sale would take ${customer.full_name} to ${due.toFixed(2)}, above the credit limit of ${customer.credit_limit.toFixed(2)}`);
    }
  }
  if (input.paymentMethod === 'cheque' && !input.cheque) {
    throw badRequest('Enter the cheque details', { cheque: 'Cheque details are required' });
  }
  if (input.paymentMethod === 'cheque' && input.cheque) {
    await assertChequeNumberFree(client, { branchId: input.branchId, chequeNumber: input.cheque.cheque_number, bankName: input.cheque.bank_name });
  }

  const invoiceNumber = input.invoiceNumber ?? (await nextDocumentNumber(client, input.branchId, 'INV'));
  const sale = await queryOne<{ id: string; sale_date: string }>(
    `insert into sales (branch_id, invoice_number, customer_id, cashier_user_id, sale_date, subtotal, discount_amount, tax_amount,
                        total_amount, paid_amount, payment_status, payment_method, status, notes, cost_amount, source, import_id,
                        client_request_id)
     values ($1,$2,$3,$4,coalesce($5::timestamptz, now()),$6,$7,$8,$9,0,'unpaid',$10,'completed',$11,$12,$13,$14,$15)
     returning id, sale_date`,
    [
      input.branchId, invoiceNumber, customer?.id ?? null, input.userId, input.saleDate ?? null, totals.subtotal,
      totals.discount, totals.tax, totals.total, input.paymentMethod, input.notes ?? null, totals.cost,
      input.source ?? 'pos', input.importId ?? null, input.clientRequestId ?? null,
    ],
    client,
  );
  if (!sale) throw new Error('Sale insert failed');

  for (const line of totals.lines) {
    await client.query(
      `insert into sale_items (sale_id, product_id, quantity, unit_price, unit_cost, discount_amount, tax_amount, tax_rate, line_total)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [sale.id, line.productId, line.quantity, line.unitPrice, line.unitCost, line.discount, line.tax, line.taxRate, line.lineTotal],
    );
  }

  let stock: StockResult[] = [];
  if (input.updateStock !== false) {
    const byProduct = new Map<string, number>();
    for (const line of totals.lines) byProduct.set(line.productId, (byProduct.get(line.productId) ?? 0) + line.quantity);
    stock = await applyStockChanges(client, [...byProduct.entries()].map(([productId, quantity]) => ({
      branchId: input.branchId, productId, change: -quantity, type: 'sale' as const, userId: input.userId,
      referenceType: 'sale', referenceId: sale.id, notes: invoiceNumber, unitCost: products.get(productId)?.cost_price ?? null,
    })));
  }

  let receiptNumber: string | null = null;
  if (input.paymentMethod === 'cheque' && input.cheque) {
    await client.query(
      `insert into cheques (branch_id, direction, cheque_number, bank_name, amount, cheque_date, party_name, customer_id, sale_id,
                            status, account_last4, ifsc_code, created_by)
       values ($1, 'received', $2, $3, $4, $5, $6, $7, $8, 'received', $9, $10, $11)`,
      [
        input.branchId, input.cheque.cheque_number, input.cheque.bank_name.trim(), totals.total, input.cheque.cheque_date,
        input.cheque.party_name || customer?.full_name || 'Walk-in customer', customer?.id ?? null, sale.id,
        input.cheque.account_last4 ?? null, input.cheque.ifsc_code ?? null, input.userId,
      ],
    );
  } else if (input.paymentMethod !== 'credit' && totals.total > 0) {
    const payment = await recordPayment(client, {
      branchId: input.branchId, direction: 'in', partyType: customer ? 'customer' : 'other', customerId: customer?.id ?? null,
      saleId: sale.id, amount: totals.total, method: input.paymentMethod, reference: input.paymentReference ?? null,
      paymentDate: input.saleDate ?? null, userId: input.userId, receivedFrom: customer?.full_name ?? 'Walk-in customer',
      notes: `Payment for ${invoiceNumber}`, importId: input.importId ?? null,
    });
    receiptNumber = payment.receiptNumber;
  } else if (input.paymentMethod === 'credit' && customer && input.source !== 'excel') {
    await applyCustomerAdvance(client, { saleId: sale.id, customerId: customer.id, invoiceNumber, userId: input.userId });
  }

  return { id: sale.id, invoiceNumber, totals, stock, receiptNumber, branchName: branch.name };
}

/** Rejects a cart containing products whose GST-inclusive price would exceed the printed MRP. */
export function assertWithinMrp(products: PricedProduct[]) {
  const [violation] = mrpViolations(products);
  if (violation) {
    throw conflict(
      `${violation.name} would sell at ${violation.price.toFixed(2)} including GST, above its MRP of ${violation.mrp.toFixed(2)}. `
        + 'Correct the selling price in Products before billing it.',
    );
  }
}

/** Prorates a sale line for a partial return, rounding to paise. */
export function prorate(line: { quantity: number; line_total: number; tax_amount: number; unit_cost: number }, quantity: number) {
  if (quantity <= 0 || quantity > line.quantity) throw new AppError(422, 'Invalid return quantity', 'INVALID_QUANTITY');
  return {
    amount: round2((line.line_total * quantity) / line.quantity),
    tax: round2((line.tax_amount * quantity) / line.quantity),
    cost: round2(line.unit_cost * quantity),
  };
}
