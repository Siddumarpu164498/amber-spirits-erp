import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { businessToday, resolveDateRange } from '../../lib/dates.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import { receivedValueSql } from '../../services/ledger.service.js';
import { notifyAdminsAndBranch } from '../../services/notification.service.js';
import {
  assertPurchasableProducts, assertSupplierForBranch, calculatePurchase, createReceipt, insertPurchase, insertPurchaseLines, verifyReceipt,
} from './purchases.service.js';

const router = Router();

const pastDate = (label: string, message: string) =>
  z.iso.date(message).refine((value) => value <= businessToday(), `${label} cannot be in the future`);

const lineSchema = z.object({
  product_id: z.guid(),
  quantity: z.coerce.number().int().positive('Quantity must be at least 1').max(1_000_000),
  unit_cost: z.coerce.number().min(0, 'Enter the purchase price').max(99_999_999),
  tax_rate: z.coerce.number().min(0).max(100).default(0),
  discount_amount: z.coerce.number().min(0).max(99_999_999).default(0),
});

const purchaseSchema = z.object({
  branch_id: z.guid('Select a branch'),
  supplier_id: z.guid('Select a supplier'),
  supplier_invoice: nullableText(80),
  purchase_date: pastDate('Purchase date', 'Enter the purchase date'),
  expected_date: z.preprocess((v) => (v === '' ? null : v), z.iso.date().nullable().optional()),
  discount_amount: z.coerce.number().min(0).default(0),
  notes: nullableText(1000),
  status: z.enum(['draft', 'ordered']).default('ordered'),
  items: z.array(lineSchema).min(1, 'Add at least one product').max(300),
});

const PURCHASE_SELECT = `
  p.*, b.name as branch_name, b.code as branch_code, s.name as supplier_name, u.full_name as created_by_name,
  ${receivedValueSql('p')} as received_value,
  -- Only verified (received) goods are payable; an order with nothing received has no balance due yet.
  greatest(${receivedValueSql('p')} - p.paid_amount, 0) as balance_due,
  (select count(*)::int from purchase_items pi where pi.purchase_id = p.id) as item_count,
  (select coalesce(sum(pi.quantity), 0)::int from purchase_items pi where pi.purchase_id = p.id) as ordered_quantity,
  (select coalesce(sum(pi.received_quantity), 0)::int from purchase_items pi where pi.purchase_id = p.id) as received_quantity,
  (select count(*)::int from purchase_receipts pr where pr.purchase_id = p.id and pr.status = 'pending') as pending_receipts,
  (select count(*)::int from documents d where d.entity_type = 'purchase' and d.entity_id = p.id) as document_count`;
const PURCHASE_FROM = `
  from purchases p
  join branches b on b.id = p.branch_id
  join suppliers s on s.id = p.supplier_id
  left join users u on u.id = p.created_by`;

router.get('/', requirePermission('purchases.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
    status: z.enum(['draft', 'ordered', 'partially_received', 'received', 'cancelled', 'pending']).optional(),
    payment_status: z.enum(['paid', 'partial', 'unpaid']).optional(),
    supplier_id: z.guid().optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const range = req.query.range || req.query.from ? resolveDateRange(req.query) : null;
  const status = filters.status === 'pending' ? null : filters.status ?? null;
  const result = await pagedQuery({
    select: PURCHASE_SELECT,
    from: `${PURCHASE_FROM}
      where ($1::uuid[] is null or p.branch_id = any($1))
        and ($2::text is null or p.purchase_number ilike '%' || $2 || '%' or p.supplier_invoice ilike '%' || $2 || '%' or s.name ilike '%' || $2 || '%')
        and ($3::text is null or p.status = $3)
        and (not $4::boolean or p.status in ('ordered', 'partially_received'))
        and ($5::text is null or p.payment_status = $5)
        and ($6::uuid is null or p.supplier_id = $6)
        and ($7::date is null or p.purchase_date >= $7) and ($8::date is null or p.purchase_date <= $8)`,
    orderBy: 'p.purchase_date desc, p.created_at desc',
    params: [branchIds, filters.search || null, status, filters.status === 'pending', filters.payment_status ?? null,
      filters.supplier_id ?? null, range?.from ?? null, range?.to ?? null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  const summary = await queryOne(
    `select count(*) filter (where status in ('ordered', 'partially_received'))::int as pending_count,
            count(*) filter (where status = 'received')::int as received_count,
            coalesce(sum(total_amount) filter (where status not in ('draft', 'cancelled')), 0) as total_value,
            coalesce(sum(greatest(${receivedValueSql('p')} - paid_amount, 0)) filter (where status not in ('draft', 'cancelled')), 0) as outstanding,
            (select count(*)::int from purchase_receipts pr where pr.status = 'pending' and ($1::uuid[] is null or pr.branch_id = any($1))) as awaiting_verification
       from purchases p where ($1::uuid[] is null or p.branch_id = any($1))
        and ($2::date is null or p.purchase_date >= $2) and ($3::date is null or p.purchase_date <= $3)`,
    [branchIds, range?.from ?? null, range?.to ?? null],
  );
  res.json({ ...result, summary });
});

async function loadPurchase(id: string) {
  const purchase = await queryOne<{ id: string; branch_id: string; status: string }>(
    `select ${PURCHASE_SELECT}, s.phone as supplier_phone, s.tax_number as supplier_gstin ${PURCHASE_FROM} where p.id = $1`, [id],
  );
  if (!purchase) throw notFound('Purchase not found');
  const [items, receipts, payments] = await Promise.all([
    query(
      `select pi.*, p.name as product_name, p.sku, p.volume_ml,
              coalesce((select sum(pri.quantity) from purchase_receipt_items pri join purchase_receipts pr on pr.id = pri.receipt_id
                         where pri.purchase_item_id = pi.id and pr.status = 'pending'), 0)::int as pending_quantity
         from purchase_items pi join products p on p.id = pi.product_id where pi.purchase_id = $1 order by pi.created_at`,
      [id],
    ),
    query(
      `select pr.*, ru.full_name as received_by_name, vu.full_name as verified_by_name,
              (select json_agg(json_build_object('product_name', p.name, 'quantity', pri.quantity) order by p.name)
                 from purchase_receipt_items pri join purchase_items pi on pi.id = pri.purchase_item_id join products p on p.id = pi.product_id
                where pri.receipt_id = pr.id) as items
         from purchase_receipts pr
         left join users ru on ru.id = pr.received_by
         left join users vu on vu.id = pr.verified_by
        where pr.purchase_id = $1 order by pr.created_at`,
      [id],
    ),
    query(
      `select id, direction, amount, method, reference, payment_date::date as payment_date, status from payments where purchase_id = $1 order by payment_date`,
      [id],
    ),
  ]);
  return { ...purchase, items, receipts, payments };
}

router.get('/:id', requirePermission('purchases.view'), async (req, res) => {
  const auth = getAuth(req);
  const purchase = await loadPurchase(parse(uuidParam, req.params.id));
  assertBranchAccess(auth, purchase.branch_id);
  res.json({ data: purchase });
});

router.post('/', requirePermission('purchases.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(purchaseSchema, req.body);
  assertBranchAccess(auth, body.branch_id);
  const created = await withTransaction(async (client) => {
    const purchase = await insertPurchase(client, {
      branchId: body.branch_id, supplierId: body.supplier_id, userId: auth.user.id, supplierInvoice: body.supplier_invoice ?? null,
      purchaseDate: body.purchase_date, expectedDate: body.expected_date ?? null, status: body.status, items: body.items,
      billDiscount: body.discount_amount, notes: body.notes ?? null,
    });
    await logActivity(req, {
      userId: auth.user.id, action: 'purchase.created', entityType: 'purchase', entityId: purchase.id, branchId: body.branch_id,
      details: { number: purchase.number, total: purchase.totals.total, status: body.status },
    }, client);
    return purchase;
  });
  res.status(201).json({ data: await loadPurchase(created.id) });
});

router.put('/:id', requirePermission('purchases.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(purchaseSchema, req.body);
  await withTransaction(async (client) => {
    const existing = await queryOne<{ branch_id: string; status: string; purchase_number: string }>(
      `select branch_id, status, purchase_number from purchases where id = $1 for update`, [id], client,
    );
    if (!existing) throw notFound('Purchase not found');
    assertBranchAccess(auth, existing.branch_id);
    if (body.branch_id !== existing.branch_id) throw badRequest('The branch of a purchase cannot be changed');
    const receipts = await queryOne<{ count: number }>(`select count(*)::int as count from purchase_receipts where purchase_id = $1 and status <> 'rejected'`, [id], client);
    if (!['draft', 'ordered'].includes(existing.status) || (receipts?.count ?? 0) > 0) {
      throw conflict('Purchases can only be edited before any goods are received');
    }
    await assertSupplierForBranch(client, body.supplier_id, body.branch_id);
    await assertPurchasableProducts(client, body.items);
    const totals = calculatePurchase(body.items, body.discount_amount);
    await client.query(`delete from purchase_items where purchase_id = $1`, [id]);
    await insertPurchaseLines(client, id, totals.lines);
    await client.query(
      `update purchases set supplier_id=$2, supplier_invoice=$3, purchase_date=$4, expected_date=$5, subtotal=$6, discount_amount=$7,
              tax_amount=$8, total_amount=$9, status=$10, notes=$11 where id = $1`,
      [id, body.supplier_id, body.supplier_invoice ?? null, body.purchase_date, body.expected_date ?? null, totals.subtotal,
        totals.discount, totals.tax, totals.total, body.status, body.notes ?? null],
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'purchase.updated', entityType: 'purchase', entityId: id, branchId: existing.branch_id,
      details: { number: existing.purchase_number, total: totals.total, status: body.status },
    }, client);
  });
  res.json({ data: await loadPurchase(id) });
});

router.post('/:id/cancel', requirePermission('purchases.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) }), req.body);
  await withTransaction(async (client) => {
    const existing = await queryOne<{ branch_id: string; status: string; purchase_number: string; paid_amount: number }>(
      `select branch_id, status, purchase_number, paid_amount from purchases where id = $1 for update`, [id], client,
    );
    if (!existing) throw notFound('Purchase not found');
    assertBranchAccess(auth, existing.branch_id);
    if (!['draft', 'ordered'].includes(existing.status)) throw conflict('Purchases with received goods cannot be cancelled');
    if (existing.paid_amount > 0) throw conflict('This purchase has payments recorded. Void them before cancelling.');
    await client.query(`update purchase_receipts set status = 'rejected', rejection_reason = 'Purchase cancelled' where purchase_id = $1 and status = 'pending'`, [id]);
    await client.query(`update purchases set status = 'cancelled', cancelled_reason = $2 where id = $1`, [id, reason]);
    await logActivity(req, {
      userId: auth.user.id, action: 'purchase.cancelled', entityType: 'purchase', entityId: id, branchId: existing.branch_id,
      details: { number: existing.purchase_number, reason },
    }, client);
  });
  res.json({ data: await loadPurchase(id) });
});

router.delete('/:id', requirePermission('purchases.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  await withTransaction(async (client) => {
    const existing = await queryOne<{ branch_id: string; status: string; purchase_number: string }>(
      `select branch_id, status, purchase_number from purchases where id = $1 for update`, [id], client,
    );
    if (!existing) throw notFound('Purchase not found');
    assertBranchAccess(auth, existing.branch_id);
    if (existing.status !== 'draft') throw conflict('Only draft purchases can be deleted. Cancel ordered purchases instead.');
    await client.query(`delete from purchases where id = $1`, [id]);
    await logActivity(req, {
      userId: auth.user.id, action: 'purchase.deleted', entityType: 'purchase', entityId: id, branchId: existing.branch_id,
      details: { number: existing.purchase_number },
    }, client);
  });
  res.json({ data: { id } });
});

const receiptSchema = z.object({
  received_date: pastDate('Delivery date', 'Enter the delivery date'),
  notes: nullableText(500),
  items: z.array(z.object({ purchase_item_id: z.guid(), quantity: z.coerce.number().int().min(0).max(1_000_000) })).min(1),
});

router.post('/:id/receipts', requirePermission('purchases.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(receiptSchema, req.body);
  const branch = await queryOne<{ branch_id: string }>(`select branch_id from purchases where id = $1`, [id]);
  if (!branch) throw notFound('Purchase not found');
  assertBranchAccess(auth, branch.branch_id);
  await withTransaction(async (client) => {
    const receipt = await createReceipt(client, id, { items: body.items, receivedDate: body.received_date, notes: body.notes ?? null, userId: auth.user.id });
    await logActivity(req, {
      userId: auth.user.id, action: 'purchase.goods_received', entityType: 'purchase', entityId: id, branchId: receipt.branchId,
      details: { receipt: receipt.number, purchase: receipt.purchaseNumber },
    }, client);
    await notifyAdminsAndBranch({
      type: 'info', title: 'Delivery awaiting verification',
      message: `${receipt.number} for ${receipt.purchaseNumber} must be verified before stock is added.`,
      link: `/purchases?id=${id}`, branchId: receipt.branchId,
    }, { excludeUserId: auth.user.id, roles: ['stock_manager'] }, client);
  });
  res.status(201).json({ data: await loadPurchase(id) });
});

router.post('/receipts/:receiptId/verify', requirePermission('purchases.update', 'inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const receiptId = parse(uuidParam, req.params.receiptId);
  const { update_cost_price } = parse(z.object({ update_cost_price: z.boolean().default(false) }), req.body ?? {});
  const owner = await queryOne<{ branch_id: string; purchase_id: string }>(`select branch_id, purchase_id from purchase_receipts where id = $1`, [receiptId]);
  if (!owner) throw notFound('Goods receipt not found');
  assertBranchAccess(auth, owner.branch_id);
  await withTransaction(async (client) => {
    const receipt = await verifyReceipt(client, receiptId, auth.user.id, { updateCostPrice: update_cost_price });
    await logActivity(req, {
      userId: auth.user.id, action: 'purchase.receipt_verified', entityType: 'purchase', entityId: receipt.purchase_id,
      branchId: receipt.branch_id, details: { receipt: receipt.receipt_number, update_cost_price },
    }, client);
  });
  res.json({ data: await loadPurchase(owner.purchase_id) });
});

router.post('/receipts/:receiptId/reject', requirePermission('purchases.update'), async (req, res) => {
  const auth = getAuth(req);
  const receiptId = parse(uuidParam, req.params.receiptId);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) }), req.body);
  const owner = await queryOne<{ branch_id: string; purchase_id: string; status: string; receipt_number: string }>(
    `select branch_id, purchase_id, status, receipt_number from purchase_receipts where id = $1`, [receiptId],
  );
  if (!owner) throw notFound('Goods receipt not found');
  assertBranchAccess(auth, owner.branch_id);
  if (owner.status !== 'pending') throw conflict(`This goods receipt is already ${owner.status}`);
  // Conditional update: a verification committed in the meantime must not be overwritten.
  const rejected = await queryOne(
    `update purchase_receipts set status = 'rejected', rejection_reason = $2, verified_by = $3, verified_at = now()
      where id = $1 and status = 'pending' returning id`,
    [receiptId, reason, auth.user.id],
  );
  if (!rejected) throw conflict('This goods receipt was just processed by someone else; refresh to see its status');
  await logActivity(req, {
    userId: auth.user.id, action: 'purchase.receipt_rejected', entityType: 'purchase', entityId: owner.purchase_id,
    branchId: owner.branch_id, details: { receipt: owner.receipt_number, reason },
  });
  res.json({ data: await loadPurchase(owner.purchase_id) });
});

export default router;
