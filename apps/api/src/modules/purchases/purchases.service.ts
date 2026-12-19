import type { PoolClient } from '../../db/pool.js'
import { query, queryOne } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { round2 } from '../../lib/paging.js';
import { recomputePurchase } from '../../services/ledger.service.js';
import { nextDocumentNumber } from '../../services/sequence.service.js';
import { applyStockChanges } from '../../services/stock.service.js';

export interface PurchaseLineInput {
  product_id: string;
  quantity: number;
  unit_cost: number;
  tax_rate: number;
  discount_amount: number;
}

export function calculatePurchase(items: PurchaseLineInput[], billDiscount: number) {
  const lines = items.map((item) => {
    const gross = round2(item.quantity * item.unit_cost);
    if (item.discount_amount > gross) throw badRequest('A line discount is larger than the line value');
    const net = round2(gross - item.discount_amount);
    const tax = round2((net * item.tax_rate) / 100);
    return { ...item, gross, net, tax, line_total: round2(net + tax) };
  });
  const subtotal = round2(lines.reduce((sum, line) => sum + line.gross, 0));
  const lineDiscounts = round2(lines.reduce((sum, line) => sum + line.discount_amount, 0));
  const tax = round2(lines.reduce((sum, line) => sum + line.tax, 0));
  const beforeBill = round2(lines.reduce((sum, line) => sum + line.line_total, 0));
  if (billDiscount > beforeBill) throw badRequest('The bill discount is larger than the purchase total');
  return { lines, subtotal, discount: round2(lineDiscounts + billDiscount), tax, total: round2(beforeBill - billDiscount) };
}

export interface CreatePurchaseInput {
  branchId: string;
  supplierId: string;
  userId: string | null;
  purchaseNumber?: string | null;
  supplierInvoice?: string | null;
  purchaseDate?: string | null;
  expectedDate?: string | null;
  status: 'draft' | 'ordered';
  items: PurchaseLineInput[];
  billDiscount: number;
  notes?: string | null;
  importId?: string | null;
}

export async function assertSupplierForBranch(client: PoolClient, supplierId: string, branchId: string) {
  const supplier = await queryOne<{ branch_id: string | null; status: string; name: string }>(
    `select branch_id, status, name from suppliers where id = $1`, [supplierId], client,
  );
  if (!supplier) throw badRequest('Supplier not found');
  if (supplier.branch_id && supplier.branch_id !== branchId) throw badRequest(`${supplier.name} does not supply this branch`);
  if (supplier.status !== 'active') throw conflict(`${supplier.name} is inactive`);
  return supplier;
}

/** Purchase lines must reference existing, active products (inactive products are no longer traded). */
export async function assertPurchasableProducts(client: PoolClient, items: { product_id: string }[]) {
  const ids = [...new Set(items.map((item) => item.product_id))];
  const products = await query<{ id: string; name: string; is_active: boolean }>(
    `select id, name, is_active from products where id = any($1)`, [ids], client,
  );
  if (products.length !== ids.length) throw badRequest('One of the products no longer exists');
  const inactive = products.filter((product) => !product.is_active);
  if (inactive.length) throw badRequest(`${inactive.map((product) => product.name).join(', ')} ${inactive.length === 1 ? 'is' : 'are'} inactive and cannot be purchased`);
}

export async function insertPurchase(client: PoolClient, input: CreatePurchaseInput) {
  await assertSupplierForBranch(client, input.supplierId, input.branchId);
  await assertPurchasableProducts(client, input.items);
  const totals = calculatePurchase(input.items, input.billDiscount);
  const number = input.purchaseNumber ?? (await nextDocumentNumber(client, input.branchId, 'PO'));
  const purchase = await queryOne<{ id: string }>(
    `insert into purchases (branch_id, supplier_id, purchase_number, supplier_invoice, purchase_date, expected_date, subtotal,
                            discount_amount, tax_amount, total_amount, status, notes, created_by, import_id)
     values ($1,$2,$3,$4,coalesce($5::date, current_date),$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
    [
      input.branchId, input.supplierId, number, input.supplierInvoice ?? null, input.purchaseDate ?? null, input.expectedDate ?? null,
      totals.subtotal, totals.discount, totals.tax, totals.total, input.status, input.notes ?? null, input.userId, input.importId ?? null,
    ],
    client,
  );
  if (!purchase) throw new Error('Purchase insert failed');
  await insertPurchaseLines(client, purchase.id, totals.lines);
  return { id: purchase.id, number, totals };
}

export async function insertPurchaseLines(client: PoolClient, purchaseId: string, lines: ReturnType<typeof calculatePurchase>['lines']) {
  for (const line of lines) {
    await client.query(
      `insert into purchase_items (purchase_id, product_id, quantity, unit_cost, discount_amount, tax_amount, tax_rate, line_total)
       values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [purchaseId, line.product_id, line.quantity, line.unit_cost, line.discount_amount, line.tax, line.tax_rate, line.line_total],
    );
  }
}

/** Records a goods receipt (pending verification). */
export async function createReceipt(
  client: PoolClient,
  purchaseId: string,
  input: { items: { purchase_item_id: string; quantity: number }[]; receivedDate?: string | null; notes?: string | null; userId: string | null },
) {
  const purchase = await queryOne<{ branch_id: string; status: string; purchase_number: string }>(
    `select branch_id, status, purchase_number from purchases where id = $1 for update`, [purchaseId], client,
  );
  if (!purchase) throw notFound('Purchase not found');
  if (!['ordered', 'partially_received'].includes(purchase.status)) {
    throw conflict(purchase.status === 'draft' ? 'Place the order before receiving goods' : `This purchase is already ${purchase.status}`);
  }
  const lines = await query<{ id: string; quantity: number; received_quantity: number; pending: number; name: string }>(
    `select pi.id, pi.quantity, pi.received_quantity, p.name,
            coalesce((select sum(pri.quantity) from purchase_receipt_items pri join purchase_receipts pr on pr.id = pri.receipt_id
                       where pri.purchase_item_id = pi.id and pr.status = 'pending'), 0)::int as pending
       from purchase_items pi join products p on p.id = pi.product_id where pi.purchase_id = $1`,
    [purchaseId],
    client,
  );
  const items = input.items.filter((item) => item.quantity > 0);
  if (items.length === 0) throw badRequest('Enter the quantity received for at least one item');
  for (const item of items) {
    const line = lines.find((l) => l.id === item.purchase_item_id);
    if (!line) throw badRequest('An item does not belong to this purchase');
    const open = line.quantity - line.received_quantity - line.pending;
    if (item.quantity > open) throw conflict(`Only ${open} unit(s) of ${line.name} are still awaiting delivery`);
  }
  const number = await nextDocumentNumber(client, purchase.branch_id, 'GRN');
  const receipt = await queryOne<{ id: string }>(
    `insert into purchase_receipts (purchase_id, branch_id, receipt_number, received_date, notes, received_by)
     values ($1,$2,$3,coalesce($4::date, current_date),$5,$6) returning id`,
    [purchaseId, purchase.branch_id, number, input.receivedDate ?? null, input.notes ?? null, input.userId],
    client,
  );
  if (!receipt) throw new Error('Receipt insert failed');
  for (const item of items) {
    await client.query(`insert into purchase_receipt_items (receipt_id, purchase_item_id, quantity) values ($1,$2,$3)`, [receipt.id, item.purchase_item_id, item.quantity]);
  }
  return { id: receipt.id, number, branchId: purchase.branch_id, purchaseNumber: purchase.purchase_number };
}

/** Verifies a goods receipt: adds stock, updates received quantities and the purchase status. */
export async function verifyReceipt(client: PoolClient, receiptId: string, userId: string | null, options: { updateCostPrice?: boolean } = {}) {
  const receipt = await queryOne<{ purchase_id: string; branch_id: string; status: string; receipt_number: string }>(
    `select purchase_id, branch_id, status, receipt_number from purchase_receipts where id = $1 for update`, [receiptId], client,
  );
  if (!receipt) throw notFound('Goods receipt not found');
  if (receipt.status !== 'pending') throw conflict(`This goods receipt is already ${receipt.status}`);
  const items = await query<{ purchase_item_id: string; quantity: number; product_id: string; unit_cost: number; line_total: number; tax_amount: number; ordered: number }>(
    `select pri.purchase_item_id, pri.quantity, pi.product_id, pi.unit_cost, pi.line_total, pi.tax_amount, pi.quantity as ordered
       from purchase_receipt_items pri join purchase_items pi on pi.id = pri.purchase_item_id where pri.receipt_id = $1`,
    [receiptId],
    client,
  );
  await applyStockChanges(client, items.map((item) => ({
    branchId: receipt.branch_id, productId: item.product_id, change: item.quantity, type: 'purchase' as const, userId,
    referenceType: 'purchase_receipt', referenceId: receiptId, notes: receipt.receipt_number,
    unitCost: round2((item.line_total - item.tax_amount) / item.ordered),
  })));
  for (const item of items) {
    await client.query(`update purchase_items set received_quantity = received_quantity + $2 where id = $1`, [item.purchase_item_id, item.quantity]);
    if (options.updateCostPrice) {
      await client.query(`update products set cost_price = $2 where id = $1`, [item.product_id, round2((item.line_total - item.tax_amount) / item.ordered)]);
    }
  }
  await client.query(
    `update branch_inventory set is_active = true where branch_id = $1 and product_id = any($2)`,
    [receipt.branch_id, items.map((item) => item.product_id)],
  );
  await client.query(`update purchase_receipts set status = 'verified', verified_by = $2, verified_at = now() where id = $1`, [receiptId, userId]);
  const open = await queryOne<{ open: number }>(
    `select coalesce(sum(quantity - received_quantity), 0)::int as open from purchase_items where purchase_id = $1`, [receipt.purchase_id], client,
  );
  await client.query(`update purchases set status = $2 where id = $1`, [receipt.purchase_id, (open?.open ?? 0) === 0 ? 'received' : 'partially_received']);
  await recomputePurchase(client, receipt.purchase_id);
  return receipt;
}
