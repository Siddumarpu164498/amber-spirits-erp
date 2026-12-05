import type { PoolClient } from '../../db/pool.js'
import { query, queryOne } from '../../db/pool.js';
import { AppError, badRequest, conflict } from '../../lib/errors.js';
import { round2 } from '../../lib/paging.js';
import { recordPayment } from '../../services/ledger.service.js';
import { nextDocumentNumber } from '../../services/sequence.service.js';
import { applyStockChanges, type StockResult } from '../../services/stock.service.js';
import { calculateSale, type PricedProduct, type SaleTotals } from './sales.calc.js';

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
}

export async function loadPricedProducts(client: PoolClient, branchId: string, productIds: string[]) {
  const rows = await query<PricedProduct & { is_active: boolean; in_catalogue: boolean }>(
    `select p.id, p.name, p.selling_price, p.cost_price, p.tax_rate, p.tax_inclusive, p.is_active,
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

  const totals: SaleTotals = calculateSale(items, products, input.discountAmount);

  let customer: { id: string; full_name: string; credit_limit: number; branch_id: string; status: string } | null = null;
  if (input.customerId) {
    customer = await queryOne(`select id, full_name, credit_limit, branch_id, status from customers where id = $1`, [input.customerId], client);
    if (!customer) throw badRequest('Customer not found');
    if (customer.status === 'blocked') throw conflict(`${customer.full_name} is blocked and cannot be billed`);
  }
  if (input.paymentMethod === 'credit') {
    if (!customer) throw badRequest('Select a customer for credit sales', { customer_id: 'Required for credit sales' });
    if (customer.credit_limit <= 0) throw conflict(`${customer.full_name} has no credit limit set`);
    const outstanding = await queryOne<{ amount: number }>(
      `select coalesce(sum(greatest(total_amount - refunded_amount - paid_amount, 0)), 0) as amount
         from sales where customer_id = $1 and status <> 'void'`,
      [customer.id],
      client,
    );
    const due = (outstanding?.amount ?? 0) + totals.total;
    if (due > customer.credit_limit) {
      throw conflict(`This sale would take ${customer.full_name} to ${due.toFixed(2)}, above the credit limit of ${customer.credit_limit.toFixed(2)}`);
    }
  }
  if (input.paymentMethod === 'cheque' && !input.cheque) {
    throw badRequest('Enter the cheque details', { cheque: 'Cheque details are required' });
  }

  const invoiceNumber = input.invoiceNumber ?? (await nextDocumentNumber(client, input.branchId, 'INV'));
  const sale = await queryOne<{ id: string; sale_date: string }>(
    `insert into sales (branch_id, invoice_number, customer_id, cashier_user_id, sale_date, subtotal, discount_amount, tax_amount,
                        total_amount, paid_amount, payment_status, payment_method, status, notes, cost_amount, source, import_id)
     values ($1,$2,$3,$4,coalesce($5::timestamptz, now()),$6,$7,$8,$9,0,'unpaid',$10,'completed',$11,$12,$13,$14)
     returning id, sale_date`,
    [
      input.branchId, invoiceNumber, customer?.id ?? null, input.userId, input.saleDate ?? null, totals.subtotal,
      totals.discount, totals.tax, totals.total, input.paymentMethod, input.notes ?? null, totals.cost,
      input.source ?? 'pos', input.importId ?? null,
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
        input.branchId, input.cheque.cheque_number, input.cheque.bank_name, totals.total, input.cheque.cheque_date,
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
  }

  return { id: sale.id, invoiceNumber, totals, stock, receiptNumber, branchName: branch.name };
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
