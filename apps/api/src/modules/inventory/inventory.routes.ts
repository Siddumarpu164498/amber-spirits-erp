import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, canAccessBranch, resolveBranchFilter } from '../../lib/branchScope.js';
import { resolveDateRange } from '../../lib/dates.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { redactCost } from '../../services/access.service.js';
import { logActivity } from '../../services/activity.service.js';
import { notifyAdminsAndBranch } from '../../services/notification.service.js';
import { nextDocumentNumber } from '../../services/sequence.service.js';
import { applyStockChanges, type MovementType } from '../../services/stock.service.js';

const router = Router();

const listSchema = paginationSchema.extend({
  branch_id: z.string().optional(),
  search: z.string().trim().max(100).optional(),
  status: z.enum(['in_stock', 'low', 'out']).optional(),
  category_id: z.guid().optional(),
  product_id: z.guid().optional(),
  supplier_id: z.guid().optional(),
  brand: z.string().trim().max(120).optional(),
  volume_ml: z.coerce.number().int().positive().optional(),
});

const MOVEMENT_TOTALS = `
  left join lateral (
    select
      coalesce(sum(sm.quantity_change) filter (where sm.movement_type = 'opening'), 0)::int as opening,
      coalesce(sum(sm.quantity_change) filter (where sm.movement_type in ('purchase', 'purchase_return')), 0)::int as received,
      coalesce(-sum(sm.quantity_change) filter (where sm.movement_type in ('sale', 'sale_return', 'sale_void')), 0)::int as sold,
      coalesce(-sum(sm.quantity_change) filter (where sm.movement_type = 'damage'), 0)::int as damaged,
      coalesce(-sum(sm.quantity_change) filter (where sm.movement_type = 'expiry'), 0)::int as expired,
      coalesce(sum(sm.quantity_change) filter (where sm.movement_type in ('adjustment', 'import')), 0)::int as adjusted,
      coalesce(sum(sm.quantity_change) filter (where sm.movement_type in ('transfer_in', 'transfer_out')), 0)::int as transferred,
      max(sm.created_at) as last_movement_at
    from stock_movements sm where sm.branch_id = bi.branch_id and sm.product_id = bi.product_id
  ) m on true`;

/** Same rule as the product form (products.routes.ts). */
const BARCODE_PATTERN = /^[0-9A-Za-z-]{4,40}$/;

const STOCK_STATUS = `case when bi.quantity = 0 then 'out' when bi.quantity <= bi.reorder_level then 'low' else 'in_stock' end`;

router.get('/', requirePermission('inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(listSchema, req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const result = await pagedQuery({
    select: `bi.id, bi.branch_id, bi.product_id, bi.quantity, bi.reorder_level, bi.shelf_location, bi.is_active, bi.updated_at,
             p.name as product_name, p.sku, p.barcode, p.brand, p.volume_ml, p.cost_price, p.selling_price, p.is_active as product_active,
             c.name as category_name, b.name as branch_name, b.code as branch_code,
             (bi.quantity * p.cost_price) as cost_value, (bi.quantity * p.selling_price) as retail_value,
             ${STOCK_STATUS} as stock_status, m.*`,
    from: `from branch_inventory bi
           join products p on p.id = bi.product_id
           join branches b on b.id = bi.branch_id
           left join product_categories c on c.id = p.category_id
           ${MOVEMENT_TOTALS}
          where ($1::uuid[] is null or bi.branch_id = any($1))
            and ($2::text is null or p.name ilike '%' || $2 || '%' or p.sku ilike '%' || $2 || '%' or p.barcode = $2 or p.brand ilike '%' || $2 || '%')
            and ($3::text is null or ${STOCK_STATUS} = $3)
            and ($4::uuid is null or p.category_id = $4)
            and ($5::uuid is null or bi.product_id = $5)
            and ($6::uuid is null or exists (
                  select 1 from purchase_items pi join purchases pu on pu.id = pi.purchase_id
                   where pi.product_id = bi.product_id and pu.branch_id = bi.branch_id and pu.supplier_id = $6))
            and ($7::text is null or upper(p.brand) = upper($7))
            and ($8::int is null or p.volume_ml = $8)`,
    orderBy: `case ${STOCK_STATUS} when 'out' then 0 when 'low' then 1 else 2 end, p.name, b.name`,
    params: [
      branchIds,
      filters.search || null,
      filters.status ?? null,
      filters.category_id ?? null,
      filters.product_id ?? null,
      filters.supplier_id ?? null,
      filters.brand || null,
      filters.volume_ml ?? null,
    ],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json({ ...result, data: redactCost(auth, result.data, ['cost_price', 'cost_value']) });
});

router.get('/summary', requirePermission('inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const [totals, byCategory, byBranch] = await Promise.all([
    queryOne(
      `select count(*)::int as items, count(distinct bi.product_id)::int as products,
              coalesce(sum(bi.quantity), 0)::int as units,
              coalesce(sum(bi.quantity * p.cost_price), 0) as cost_value,
              coalesce(sum(bi.quantity * p.selling_price), 0) as retail_value,
              count(*) filter (where bi.quantity = 0)::int as out_of_stock,
              count(*) filter (where bi.quantity > 0 and bi.quantity <= bi.reorder_level)::int as low_stock
         from branch_inventory bi join products p on p.id = bi.product_id
        where bi.is_active and p.is_active and ($1::uuid[] is null or bi.branch_id = any($1))`,
      [branchIds],
    ),
    query(
      `select coalesce(c.name, 'Uncategorised') as category, coalesce(sum(bi.quantity), 0)::int as units,
              coalesce(sum(bi.quantity * p.cost_price), 0) as cost_value, coalesce(sum(bi.quantity * p.selling_price), 0) as retail_value
         from branch_inventory bi join products p on p.id = bi.product_id left join product_categories c on c.id = p.category_id
        where bi.is_active and ($1::uuid[] is null or bi.branch_id = any($1))
        group by 1 order by cost_value desc`,
      [branchIds],
    ),
    query(
      `select b.id, b.name, b.code, coalesce(sum(bi.quantity), 0)::int as units,
              coalesce(sum(bi.quantity * p.cost_price), 0) as cost_value, coalesce(sum(bi.quantity * p.selling_price), 0) as retail_value,
              count(*) filter (where bi.quantity <= bi.reorder_level)::int as low_or_out
         from branches b
         left join branch_inventory bi on bi.branch_id = b.id and bi.is_active
         left join products p on p.id = bi.product_id
        where ($1::uuid[] is null or b.id = any($1))
        group by b.id order by b.name`,
      [branchIds],
    ),
  ]);
  // Stock at cost is purchase-price data: Sales and other non-purchasing roles see retail value only.
  res.json({
    data: {
      totals: totals && redactCost(auth, [totals], ['cost_value'])[0],
      by_category: redactCost(auth, byCategory, ['cost_value']),
      by_branch: redactCost(auth, byBranch, ['cost_value']),
    },
  });
});

router.get('/movements', requirePermission('inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    product_id: z.guid().optional(),
    type: z.string().regex(/^[a-z_]+$/).optional(),
    search: z.string().trim().max(100).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const range = req.query.range || req.query.from ? resolveDateRange(req.query) : null;
  const result = await pagedQuery({
    select: `sm.*, p.name as product_name, p.sku, b.name as branch_name, u.full_name as user_name`,
    from: `from stock_movements sm
           join products p on p.id = sm.product_id
           join branches b on b.id = sm.branch_id
           left join users u on u.id = sm.created_by
          where ($1::uuid[] is null or sm.branch_id = any($1))
            and ($2::uuid is null or sm.product_id = $2)
            and ($3::text is null or sm.movement_type = $3)
            and ($4::date is null or sm.created_at >= $4::date)
            and ($5::date is null or sm.created_at < $5::date + 1)
            and ($6::text is null or p.name ilike '%' || $6 || '%' or p.sku ilike '%' || $6 || '%' or sm.notes ilike '%' || $6 || '%')`,
    orderBy: 'sm.created_at desc, sm.id desc',
    params: [branchIds, filters.product_id ?? null, filters.type ?? null, range?.from ?? null, range?.to ?? null, filters.search || null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json({ ...result, data: redactCost(auth, result.data, ['unit_cost']) });
});

/** Stock grouped by the supplier it was received from (verified goods receipts). */
router.get('/by-supplier', requirePermission('inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const rows = await query(
    `select s.id as supplier_id, s.name as supplier_name, p.id as product_id, p.name as product_name, p.sku,
            sum(pri.quantity)::int as received_quantity,
            sum(pri.quantity * pi.unit_cost) as received_value,
            max(pr.received_date) as last_received,
            (select coalesce(sum(bi.quantity), 0)::int from branch_inventory bi
              where bi.product_id = p.id and ($1::uuid[] is null or bi.branch_id = any($1))) as current_stock
       from purchase_receipt_items pri
       join purchase_receipts pr on pr.id = pri.receipt_id and pr.status = 'verified'
       join purchase_items pi on pi.id = pri.purchase_item_id
       join purchases pu on pu.id = pr.purchase_id
       join suppliers s on s.id = pu.supplier_id
       join products p on p.id = pi.product_id
      where ($1::uuid[] is null or pu.branch_id = any($1))
      group by s.id, p.id
      order by s.name, p.name
      limit 1000`,
    [branchIds],
  );
  res.json({ data: redactCost(auth, rows, ['received_value']) });
});

const adjustmentSchema = z.object({
  branch_id: z.guid(),
  product_id: z.guid(),
  type: z.enum(['opening', 'adjustment', 'damage', 'expiry']),
  /** Positive for opening/damage/expiry; signed for adjustments. */
  quantity: z.coerce.number().int('Enter a whole number of units').max(1_000_000).min(-1_000_000).refine((value) => value !== 0, 'Quantity cannot be zero'),
  notes: nullableText(500),
});

router.post('/adjustments', requireAnyPermission('inventory.create', 'inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(adjustmentSchema, req.body);
  assertBranchAccess(auth, body.branch_id);
  if (body.type !== 'adjustment' && body.quantity < 0) throw badRequest('Enter a positive quantity', { quantity: 'Enter a positive quantity' });
  if (body.type !== 'opening' && !body.notes) throw badRequest('A reason is required', { notes: 'Explain why stock is being changed' });

  const result = await withTransaction(async (client) => {
    if (body.type === 'opening') {
      const existing = await queryOne<{ count: number }>(
        `select count(*)::int as count from stock_movements where branch_id = $1 and product_id = $2`,
        [body.branch_id, body.product_id],
        client,
      );
      if (existing && existing.count > 0) {
        throw conflict('Opening stock can only be set before any other stock movement. Use a stock adjustment instead.');
      }
    }
    const product = await queryOne<{ cost_price: number; is_active: boolean }>(
      `select cost_price, is_active from products where id = $1`, [body.product_id], client,
    );
    if (!product) throw notFound('Product not found');
    const change = body.type === 'damage' || body.type === 'expiry' ? -body.quantity : body.quantity;
    const [stock] = await applyStockChanges(client, [{
      branchId: body.branch_id, productId: body.product_id, change, type: body.type as MovementType,
      userId: auth.user.id, referenceType: 'adjustment', notes: body.notes ?? null, unitCost: product.cost_price,
    }]);
    await client.query(
      `insert into stock_adjustments (branch_id, product_id, adjustment_type, quantity_change, balance_after, reason, movement_id, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [body.branch_id, body.product_id, body.type, change, stock.after, body.notes ?? null, stock.movementId, auth.user.id],
    );
    await logActivity(req, {
      userId: auth.user.id, action: `inventory.${body.type}`, entityType: 'product', entityId: body.product_id, branchId: body.branch_id,
      details: { quantity: change, balance_after: stock?.after, notes: body.notes },
    }, client);
    return stock;
  });
  res.status(201).json({ data: result });
});

// ---------------------------------------------------------------------
// Alerts, audits, barcodes, reports — registered before PATCH /:id
// ---------------------------------------------------------------------

router.get('/alerts', requirePermission('inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    status: z.enum(['open', 'acknowledged', 'resolved']).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const statusFilter = filters.status ?? null;
  const result = await pagedQuery({
    select: `sa.*, p.name as product_name, p.sku, p.barcode, b.name as branch_name, b.code as branch_code,
             u.full_name as acknowledged_by_name`,
    from: `from stock_alerts sa
           join products p on p.id = sa.product_id
           join branches b on b.id = sa.branch_id
           left join users u on u.id = sa.acknowledged_by
          where ($1::uuid[] is null or sa.branch_id = any($1))
            and (
              ($2::text is null and sa.status in ('open', 'acknowledged'))
              or ($2::text is not null and sa.status = $2)
            )`,
    orderBy: `case sa.alert_type when 'out_of_stock' then 0 else 1 end, sa.created_at desc`,
    params: [branchIds, statusFilter],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

router.post('/alerts/:id/acknowledge', requirePermission('inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const row = await withTransaction(async (client) => {
    const alert = await queryOne<{ id: string; branch_id: string; status: string }>(
      `select id, branch_id, status from stock_alerts where id = $1 for update`, [id], client,
    );
    if (!alert) throw notFound('Alert not found');
    assertBranchAccess(auth, alert.branch_id);
    if (alert.status === 'resolved') throw conflict('This alert is already resolved');
    if (alert.status === 'acknowledged') {
      return queryOne(`select sa.*, p.name as product_name from stock_alerts sa join products p on p.id = sa.product_id where sa.id = $1`, [id], client);
    }
    return queryOne(
      `update stock_alerts set status = 'acknowledged', acknowledged_by = $2
        where id = $1
        returning *`,
      [id, auth.user.id],
      client,
    );
  });
  res.json({ data: row });
});

router.post('/alerts/:id/resolve', requirePermission('inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const row = await withTransaction(async (client) => {
    const alert = await queryOne<{ id: string; branch_id: string; status: string }>(
      `select id, branch_id, status from stock_alerts where id = $1 for update`, [id], client,
    );
    if (!alert) throw notFound('Alert not found');
    assertBranchAccess(auth, alert.branch_id);
    if (alert.status === 'resolved') throw conflict('This alert is already resolved');
    return queryOne(
      `update stock_alerts set status = 'resolved', resolved_at = now(),
              acknowledged_by = coalesce(acknowledged_by, $2)
        where id = $1
        returning *`,
      [id, auth.user.id],
      client,
    );
  });
  res.json({ data: row });
});

const AUDIT_SELECT = `
  a.*, b.name as branch_name, b.code as branch_code,
  cu.full_name as created_by_name, ou.full_name as counted_by_name, ru.full_name as reviewed_by_name,
  (select count(*)::int from stock_audit_items i where i.audit_id = a.id) as item_count,
  (select count(*)::int from stock_audit_items i where i.audit_id = a.id and i.counted_quantity is not null) as counted_count`;
const AUDIT_JOINS = `
  from stock_audits a
  join branches b on b.id = a.branch_id
  left join users cu on cu.id = a.created_by
  left join users ou on ou.id = a.counted_by
  left join users ru on ru.id = a.reviewed_by`;

async function loadAudit(id: string) {
  const audit = await queryOne<{ id: string; branch_id: string; status: string; audit_number: string }>(
    `select ${AUDIT_SELECT} ${AUDIT_JOINS} where a.id = $1`, [id],
  );
  if (!audit) throw notFound('Audit not found');
  const items = await query(
    `select i.*, p.name as product_name, p.sku, p.barcode, p.volume_ml
       from stock_audit_items i join products p on p.id = i.product_id
      where i.audit_id = $1 order by p.name`,
    [id],
  );
  return { ...audit, items };
}

router.get('/audits', requirePermission('inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    status: z.enum(['draft', 'in_progress', 'completed', 'cancelled']).optional(),
    search: z.string().trim().max(60).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const result = await pagedQuery({
    select: AUDIT_SELECT,
    from: `${AUDIT_JOINS}
      where ($1::uuid[] is null or a.branch_id = any($1))
        and ($2::text is null or a.status = $2)
        and ($3::text is null or a.audit_number ilike '%' || $3 || '%')`,
    orderBy: 'a.created_at desc',
    params: [branchIds, filters.status ?? null, filters.search || null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

router.post('/audits', requireAnyPermission('inventory.create', 'inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(z.object({
    branch_id: z.guid(),
    notes: nullableText(500),
    seed_inventory: z.boolean().optional().default(true),
  }), req.body);
  assertBranchAccess(auth, body.branch_id);

  const id = await withTransaction(async (client) => {
    const number = await nextDocumentNumber(client, body.branch_id, 'AUD');
    const audit = await queryOne<{ id: string }>(
      `insert into stock_audits (audit_number, branch_id, status, started_at, notes, created_by, counted_by)
       values ($1, $2, 'in_progress', now(), $3, $4, $4) returning id`,
      [number, body.branch_id, body.notes ?? null, auth.user.id],
      client,
    );
    if (!audit) throw new Error('Audit insert failed');
    if (body.seed_inventory) {
      await client.query(
        `insert into stock_audit_items (audit_id, product_id, system_quantity)
         select $1, bi.product_id, bi.quantity
           from branch_inventory bi
           join products p on p.id = bi.product_id
          where bi.branch_id = $2 and bi.is_active and p.is_active`,
        [audit.id, body.branch_id],
      );
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'stock_audit.created', entityType: 'stock_audit', entityId: audit.id,
      branchId: body.branch_id, details: { number },
    }, client);
    return audit.id;
  });
  res.status(201).json({ data: await loadAudit(id) });
});

router.get('/audits/:id', requirePermission('inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const audit = await loadAudit(parse(uuidParam, req.params.id));
  assertBranchAccess(auth, audit.branch_id);
  res.json({ data: audit });
});

router.post('/audits/:id/items', requirePermission('inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({
    items: z.array(z.object({
      product_id: z.guid(),
      counted_quantity: z.coerce.number().int().min(0).max(1_000_000).nullable().optional(),
      notes: nullableText(500),
      system_quantity: z.coerce.number().int().min(0).max(1_000_000).optional(),
    })).min(1).max(500),
  }), req.body);

  await withTransaction(async (client) => {
    const audit = await queryOne<{ branch_id: string; status: string }>(
      `select branch_id, status from stock_audits where id = $1 for update`, [id], client,
    );
    if (!audit) throw notFound('Audit not found');
    assertBranchAccess(auth, audit.branch_id);
    if (audit.status === 'completed' || audit.status === 'cancelled') {
      throw conflict(`This audit is already ${audit.status}`);
    }
    if (audit.status === 'draft') {
      await client.query(
        `update stock_audits set status = 'in_progress', started_at = coalesce(started_at, now()), counted_by = coalesce(counted_by, $2) where id = $1`,
        [id, auth.user.id],
      );
    } else {
      await client.query(`update stock_audits set counted_by = coalesce(counted_by, $2) where id = $1`, [id, auth.user.id]);
    }

    const productIds = [...new Set(body.items.map((item) => item.product_id))];
    const known = await query<{ id: string }>(`select id from products where id = any($1)`, [productIds], client);
    if (known.length !== productIds.length) throw badRequest('One of the products no longer exists');

    for (const item of body.items) {
      let systemQty = item.system_quantity;
      if (systemQty === undefined) {
        const inv = await queryOne<{ quantity: number }>(
          `select quantity from branch_inventory where branch_id = $1 and product_id = $2`,
          [audit.branch_id, item.product_id],
          client,
        );
        systemQty = inv?.quantity ?? 0;
      }
      await client.query(
        `insert into stock_audit_items (audit_id, product_id, system_quantity, counted_quantity, notes)
         values ($1, $2, $3, $4, $5)
         on conflict (audit_id, product_id) do update set
           counted_quantity = coalesce(excluded.counted_quantity, stock_audit_items.counted_quantity),
           notes = coalesce(excluded.notes, stock_audit_items.notes),
           system_quantity = excluded.system_quantity`,
        [id, item.product_id, systemQty, item.counted_quantity ?? null, item.notes ?? null],
      );
    }
  });
  res.json({ data: await loadAudit(id) });
});

router.post('/audits/:id/complete', requirePermission('inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({ notes: nullableText(500) }).optional().default({}), req.body ?? {});

  await withTransaction(async (client) => {
    const audit = await queryOne<{ branch_id: string; status: string; audit_number: string }>(
      `select branch_id, status, audit_number from stock_audits where id = $1 for update`, [id], client,
    );
    if (!audit) throw notFound('Audit not found');
    assertBranchAccess(auth, audit.branch_id);
    if (audit.status === 'completed') throw conflict('This audit is already completed');
    if (audit.status === 'cancelled') throw conflict('This audit was cancelled');

    const items = await query<{ product_id: string; system_quantity: number; counted_quantity: number | null; variance: number | null; cost_price: number; name: string }>(
      `select i.product_id, i.system_quantity, i.counted_quantity, i.variance, p.cost_price, p.name
         from stock_audit_items i join products p on p.id = i.product_id
        where i.audit_id = $1`,
      [id],
      client,
    );
    if (items.length === 0) throw badRequest('Add at least one product before completing the audit');
    const uncounted = items.filter((item) => item.counted_quantity === null);
    if (uncounted.length > 0) {
      throw badRequest(`Count all products before completing (${uncounted.length} remaining)`);
    }

    for (const item of items) {
      const current = await queryOne<{ quantity: number }>(
        `select quantity from branch_inventory where branch_id = $1 and product_id = $2 for update`,
        [audit.branch_id, item.product_id],
        client,
      );
      const liveSystem = current?.quantity ?? 0;
      const liveVariance = item.counted_quantity! - liveSystem;
      if (liveVariance === 0) continue;

      const [stock] = await applyStockChanges(client, [{
        branchId: audit.branch_id,
        productId: item.product_id,
        change: liveVariance,
        type: 'adjustment',
        userId: auth.user.id,
        referenceType: 'stock_audit',
        referenceId: id,
        notes: `Audit ${audit.audit_number}: counted ${item.counted_quantity}, system ${liveSystem}`,
        unitCost: item.cost_price,
      }]);
      await client.query(
        `insert into stock_adjustments (branch_id, product_id, adjustment_type, quantity_change, balance_after, reason, movement_id, created_by)
         values ($1, $2, 'adjustment', $3, $4, $5, $6, $7)`,
        [
          audit.branch_id, item.product_id, liveVariance, stock.after,
          `Audit ${audit.audit_number}`, stock.movementId, auth.user.id,
        ],
      );
    }

    await client.query(
      `update stock_audits set status = 'completed', completed_at = now(), reviewed_by = $2,
              notes = coalesce($3, notes) where id = $1`,
      [id, auth.user.id, body.notes ?? null],
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'stock_audit.completed', entityType: 'stock_audit', entityId: id,
      branchId: audit.branch_id, details: { number: audit.audit_number, items: items.length },
    }, client);
  });
  res.json({ data: await loadAudit(id) });
});

router.post('/audits/:id/cancel', requirePermission('inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) }), req.body);
  await withTransaction(async (client) => {
    const audit = await queryOne<{ branch_id: string; status: string; audit_number: string }>(
      `select branch_id, status, audit_number from stock_audits where id = $1 for update`, [id], client,
    );
    if (!audit) throw notFound('Audit not found');
    assertBranchAccess(auth, audit.branch_id);
    if (audit.status === 'completed' || audit.status === 'cancelled') throw conflict(`This audit is already ${audit.status}`);
    await client.query(
      `update stock_audits set status = 'cancelled', reviewed_by = $2, notes = concat_ws(E'\n', notes, $3::text) where id = $1`,
      [id, auth.user.id, `Cancelled: ${reason}`],
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'stock_audit.cancelled', entityType: 'stock_audit', entityId: id,
      branchId: audit.branch_id, details: { number: audit.audit_number, reason },
    }, client);
  });
  res.json({ data: await loadAudit(id) });
});

router.get('/reports/opening-closing', requirePermission('inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(z.object({
    branch_id: z.guid(),
    from: z.iso.date('Use YYYY-MM-DD').optional(),
    to: z.iso.date('Use YYYY-MM-DD').optional(),
    range: z.string().optional(),
  }), req.query);
  assertBranchAccess(auth, filters.branch_id);
  const dateRange = resolveDateRange(req.query);
  const rows = await query(
    `with products_in_scope as (
       select distinct product_id from branch_inventory where branch_id = $1
       union
       select distinct product_id from stock_movements where branch_id = $1 and created_at < ($3::date + 1)
     ),
     opening as (
       select p.product_id, coalesce(sum(sm.quantity_change), 0)::int as qty
         from products_in_scope p
         left join stock_movements sm on sm.product_id = p.product_id and sm.branch_id = $1
          and sm.created_at < $2::date
        group by p.product_id
     ),
     period as (
       select p.product_id,
              coalesce(sum(sm.quantity_change) filter (where sm.quantity_change > 0), 0)::int as inward,
              coalesce(-sum(sm.quantity_change) filter (where sm.quantity_change < 0), 0)::int as outward
         from products_in_scope p
         left join stock_movements sm on sm.product_id = p.product_id and sm.branch_id = $1
          and sm.created_at >= $2::date and sm.created_at < ($3::date + 1)
        group by p.product_id
     )
     select pr.id as product_id, pr.name as product_name, pr.sku, pr.barcode,
            o.qty as opening,
            coalesce(pe.inward, 0) as inward,
            coalesce(pe.outward, 0) as outward,
            o.qty + coalesce(pe.inward, 0) - coalesce(pe.outward, 0) as closing
       from products_in_scope s
       join products pr on pr.id = s.product_id
       join opening o on o.product_id = s.product_id
       left join period pe on pe.product_id = s.product_id
      where o.qty <> 0 or coalesce(pe.inward, 0) <> 0 or coalesce(pe.outward, 0) <> 0
         or exists (select 1 from branch_inventory bi where bi.branch_id = $1 and bi.product_id = s.product_id and bi.quantity > 0)
      order by pr.name`,
    [filters.branch_id, dateRange.from, dateRange.to],
  );
  res.json({ data: rows, meta: { branch_id: filters.branch_id, from: dateRange.from, to: dateRange.to } });
});

router.get('/barcodes', requirePermission('inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const result = await pagedQuery({
    select: `p.id as product_id, p.name as product_name, p.sku, p.barcode, p.brand, p.volume_ml,
             bi.branch_id, bi.quantity, b.name as branch_name, b.code as branch_code`,
    from: `from products p
           join branch_inventory bi on bi.product_id = p.id and bi.is_active
           join branches b on b.id = bi.branch_id
          where p.barcode is not null
            and ($1::uuid[] is null or bi.branch_id = any($1))
            and ($2::text is null or p.barcode ilike '%' || $2 || '%' or p.name ilike '%' || $2 || '%'
                 or p.sku ilike '%' || $2 || '%' or p.brand ilike '%' || $2 || '%')`,
    orderBy: 'p.name, b.name',
    params: [branchIds, filters.search || null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

router.patch('/barcodes/:productId', requireAnyPermission('products.update', 'inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const productId = parse(uuidParam, req.params.productId);
  const body = parse(z.object({
    barcode: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
      z.string().trim().regex(BARCODE_PATTERN, 'Barcode may contain 4-40 letters, digits or hyphens').nullable(),
    ),
  }), req.body);
  const existing = await queryOne<{ id: string; barcode: string | null }>(`select id, barcode from products where id = $1`, [productId]);
  if (!existing) throw notFound('Product not found');
  if (!auth.isCompanyWide) {
    // The barcode is part of the shared catalogue: branch staff may only change products stocked solely in their branches.
    const outside = await queryOne<{ count: number }>(
      `select count(*)::int as count from branch_inventory where product_id = $1 and not (branch_id = any($2))`,
      [productId, auth.branches.map((b) => b.id)],
    );
    if (outside && outside.count > 0) throw forbidden('This product is shared with other branches. Ask a company administrator to change its barcode.');
  }
  if (body.barcode) {
    const clash = await queryOne<{ id: string }>(
      `select id from products where barcode = $1 and id <> $2`, [body.barcode, productId],
    );
    if (clash) throw conflict('Another product already uses this barcode');
  }
  const row = await queryOne(
    `update products set barcode = $2 where id = $1 returning id, name, sku, barcode`,
    [productId, body.barcode],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'product.barcode_updated', entityType: 'product', entityId: productId,
    details: { barcode: body.barcode, previous: existing.barcode },
  });
  res.json({ data: row });
});

router.patch('/:id', requireAnyPermission('inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({
    reorder_level: z.coerce.number().int().min(0).max(1_000_000),
    shelf_location: nullableText(60),
  }), req.body);
  const existing = await queryOne<{ branch_id: string; product_id: string }>(`select branch_id, product_id from branch_inventory where id = $1`, [id]);
  if (!existing) throw notFound('Inventory item not found');
  assertBranchAccess(auth, existing.branch_id);
  const row = await queryOne(
    `update branch_inventory set reorder_level = $2, shelf_location = $3 where id = $1 returning *`,
    [id, body.reorder_level, body.shelf_location ?? null],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'inventory.settings_updated', entityType: 'product', entityId: existing.product_id,
    branchId: existing.branch_id, details: body,
  });
  res.json({ data: row });
});

// ---------------------------------------------------------------------
// Transfers: approve → dispatch (out) → receive/confirm (in); cancelling in transit returns stock to the source.
// ---------------------------------------------------------------------

router.get('/transfer-destinations', requirePermission('inventory.view'), async (_req, res) => {
  const rows = await query(`select id, name, code from branches where status = 'active' order by name`);
  res.json({ data: rows });
});

const TRANSFER_SELECT = `
  t.*, fb.name as from_branch_name, fb.code as from_branch_code, tb.name as to_branch_name, tb.code as to_branch_code,
  ru.full_name as requested_by_name, cu.full_name as confirmed_by_name,
  au.full_name as approved_by_name, du.full_name as dispatched_by_name,
  (select count(*)::int from stock_transfer_items i where i.transfer_id = t.id) as item_count,
  (select coalesce(sum(i.quantity), 0)::int from stock_transfer_items i where i.transfer_id = t.id) as total_quantity`;
const TRANSFER_JOINS = `
  from stock_transfers t
  join branches fb on fb.id = t.from_branch_id
  join branches tb on tb.id = t.to_branch_id
  left join users ru on ru.id = t.requested_by
  left join users cu on cu.id = t.confirmed_by
  left join users au on au.id = t.approved_by
  left join users du on du.id = t.dispatched_by`;

router.get('/transfers', requirePermission('inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    status: z.enum(['pending', 'approved', 'dispatched', 'completed', 'cancelled']).optional(),
    search: z.string().trim().max(60).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const result = await pagedQuery({
    select: TRANSFER_SELECT,
    from: `${TRANSFER_JOINS}
      where ($1::uuid[] is null or t.from_branch_id = any($1) or t.to_branch_id = any($1))
        and ($2::text is null or t.status = $2)
        and ($3::text is null or t.transfer_number ilike '%' || $3 || '%')`,
    orderBy: 't.created_at desc',
    params: [branchIds, filters.status ?? null, filters.search || null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

async function loadTransfer(id: string) {
  const transfer = await queryOne<{ id: string; from_branch_id: string; to_branch_id: string; status: string; transfer_number: string }>(
    `select ${TRANSFER_SELECT} ${TRANSFER_JOINS} where t.id = $1`, [id],
  );
  if (!transfer) throw notFound('Transfer not found');
  const items = await query(
    `select i.id, i.product_id, i.quantity, p.name as product_name, p.sku, p.volume_ml,
            coalesce((select quantity from branch_inventory where branch_id = $2 and product_id = i.product_id), 0)::int as source_stock
       from stock_transfer_items i join products p on p.id = i.product_id
      where i.transfer_id = $1 order by p.name`,
    [id, transfer.from_branch_id],
  );
  return { ...transfer, items };
}

router.get('/transfers/:id', requirePermission('inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const transfer = await loadTransfer(parse(uuidParam, req.params.id));
  if (!canAccessBranch(auth, transfer.from_branch_id) && !canAccessBranch(auth, transfer.to_branch_id)) throw forbidden();
  res.json({ data: transfer });
});

const transferSchema = z.object({
  from_branch_id: z.guid(),
  to_branch_id: z.guid(),
  notes: nullableText(500),
  items: z.array(z.object({
    product_id: z.guid(),
    quantity: z.coerce.number().int().positive('Quantity must be at least 1').max(1_000_000),
  })).min(1, 'Add at least one product').max(200),
}).refine((value) => value.from_branch_id !== value.to_branch_id, { path: ['to_branch_id'], message: 'Choose a different destination branch' });

router.post('/transfers', requirePermission('inventory.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(transferSchema, req.body);
  assertBranchAccess(auth, body.from_branch_id);
  const productIds = body.items.map((item) => item.product_id);
  if (new Set(productIds).size !== productIds.length) throw badRequest('Each product can only appear once per transfer');

  const id = await withTransaction(async (client) => {
    const destination = await queryOne<{ status: string; name: string }>(`select status, name from branches where id = $1`, [body.to_branch_id], client);
    if (!destination || destination.status !== 'active') throw badRequest('Destination branch is not active');
    const stock = await query<{ product_id: string; quantity: number; name: string }>(
      `select p.id as product_id, coalesce(bi.quantity, 0)::int as quantity, p.name
         from products p left join branch_inventory bi on bi.product_id = p.id and bi.branch_id = $1
        where p.id = any($2)`,
      [body.from_branch_id, productIds],
      client,
    );
    for (const item of body.items) {
      const row = stock.find((s) => s.product_id === item.product_id);
      if (!row) throw badRequest('One of the products no longer exists');
      if (row.quantity < item.quantity) throw conflict(`Only ${row.quantity} of ${row.name} available at the source branch`);
    }
    const number = await nextDocumentNumber(client, body.from_branch_id, 'TRF');
    const transfer = await queryOne<{ id: string }>(
      `insert into stock_transfers (transfer_number, from_branch_id, to_branch_id, notes, requested_by)
       values ($1, $2, $3, $4, $5) returning id`,
      [number, body.from_branch_id, body.to_branch_id, body.notes ?? null, auth.user.id],
      client,
    );
    if (!transfer) throw new Error('Transfer insert failed');
    for (const item of body.items) {
      await client.query(`insert into stock_transfer_items (transfer_id, product_id, quantity) values ($1, $2, $3)`, [transfer.id, item.product_id, item.quantity]);
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'stock_transfer.created', entityType: 'stock_transfer', entityId: transfer.id,
      branchId: body.from_branch_id, details: { number, to: destination.name, items: body.items.length },
    }, client);
    await notifyAdminsAndBranch({
      type: 'info', title: 'Incoming stock transfer', message: `${number} is waiting for confirmation at ${destination.name}.`,
      link: '/inventory?tab=transfers', branchId: body.to_branch_id,
    }, { excludeUserId: auth.user.id, roles: ['stock_manager'] }, client);
    return transfer.id;
  });
  res.status(201).json({ data: await loadTransfer(id) });
});

router.post('/transfers/:id/approve', requirePermission('inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  await withTransaction(async (client) => {
    const transfer = await queryOne<{ from_branch_id: string; to_branch_id: string; status: string; transfer_number: string }>(
      `select from_branch_id, to_branch_id, status, transfer_number from stock_transfers where id = $1 for update`, [id], client,
    );
    if (!transfer) throw notFound('Transfer not found');
    assertBranchAccess(auth, transfer.from_branch_id);
    if (transfer.status !== 'pending') throw conflict(`This transfer is already ${transfer.status}`);
    await client.query(
      `update stock_transfers set status = 'approved', approved_by = $2, approved_at = now() where id = $1`,
      [id, auth.user.id],
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'stock_transfer.approved', entityType: 'stock_transfer', entityId: id,
      branchId: transfer.from_branch_id, details: { number: transfer.transfer_number },
    }, client);
  });
  res.json({ data: await loadTransfer(id) });
});

router.post('/transfers/:id/dispatch', requirePermission('inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  await withTransaction(async (client) => {
    const transfer = await queryOne<{ from_branch_id: string; to_branch_id: string; status: string; transfer_number: string }>(
      `select from_branch_id, to_branch_id, status, transfer_number from stock_transfers where id = $1 for update`, [id], client,
    );
    if (!transfer) throw notFound('Transfer not found');
    assertBranchAccess(auth, transfer.from_branch_id);
    if (transfer.status !== 'approved') throw conflict(`Only approved transfers can be dispatched (current: ${transfer.status})`);
    const items = await query<{ product_id: string; quantity: number; cost_price: number }>(
      `select i.product_id, i.quantity, p.cost_price from stock_transfer_items i join products p on p.id = i.product_id where i.transfer_id = $1`,
      [id],
      client,
    );
    await applyStockChanges(client, items.map((item) => ({
      branchId: transfer.from_branch_id, productId: item.product_id, change: -item.quantity, type: 'transfer_out' as const,
      userId: auth.user.id, referenceType: 'stock_transfer', referenceId: id, notes: transfer.transfer_number, unitCost: item.cost_price,
    })));
    await client.query(
      `update stock_transfers set status = 'dispatched', dispatched_by = $2, dispatched_at = now() where id = $1`,
      [id, auth.user.id],
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'stock_transfer.dispatched', entityType: 'stock_transfer', entityId: id,
      branchId: transfer.from_branch_id, details: { number: transfer.transfer_number, items: items.length },
    }, client);
    await notifyAdminsAndBranch({
      type: 'info', title: 'Stock transfer dispatched', message: `${transfer.transfer_number} is in transit and ready to receive.`,
      link: '/inventory?tab=transfers', branchId: transfer.to_branch_id,
    }, { excludeUserId: auth.user.id, roles: ['stock_manager'] }, client);
  });
  res.json({ data: await loadTransfer(id) });
});

router.post('/transfers/:id/confirm', requirePermission('inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  await withTransaction(async (client) => {
    const transfer = await queryOne<{ from_branch_id: string; to_branch_id: string; status: string; transfer_number: string }>(
      `select from_branch_id, to_branch_id, status, transfer_number from stock_transfers where id = $1 for update`, [id], client,
    );
    if (!transfer) throw notFound('Transfer not found');
    assertBranchAccess(auth, transfer.to_branch_id);
    // Stock only arrives after the source branch approved and dispatched it (it left the source on dispatch).
    if (transfer.status !== 'dispatched') {
      throw conflict(transfer.status === 'pending' || transfer.status === 'approved'
        ? 'The source branch must approve and dispatch this transfer before it can be received'
        : `This transfer cannot be received (current: ${transfer.status})`);
    }
    const items = await query<{ product_id: string; quantity: number; cost_price: number }>(
      `select i.product_id, i.quantity, p.cost_price from stock_transfer_items i join products p on p.id = i.product_id where i.transfer_id = $1`,
      [id],
      client,
    );
    await applyStockChanges(client, items.map((item) => ({
      branchId: transfer.to_branch_id, productId: item.product_id, change: item.quantity, type: 'transfer_in' as const,
      userId: auth.user.id, referenceType: 'stock_transfer', referenceId: id, notes: transfer.transfer_number, unitCost: item.cost_price,
    })));

    await client.query(
      `update branch_inventory set is_active = true where branch_id = $1 and product_id = any($2)`,
      [transfer.to_branch_id, items.map((item) => item.product_id)],
    );
    await client.query(
      `update stock_transfers set status = 'completed', confirmed_by = $2, confirmed_at = now() where id = $1`, [id, auth.user.id],
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'stock_transfer.confirmed', entityType: 'stock_transfer', entityId: id,
      branchId: transfer.to_branch_id, details: { number: transfer.transfer_number, items: items.length },
    }, client);
    await notifyAdminsAndBranch({
      type: 'success', title: 'Stock transfer received', message: `${transfer.transfer_number} was confirmed by the destination branch.`,
      link: '/inventory?tab=transfers', branchId: transfer.from_branch_id,
    }, { excludeUserId: auth.user.id, roles: ['stock_manager'] }, client);
  });
  res.json({ data: await loadTransfer(id) });
});

router.post('/transfers/:id/cancel', requirePermission('inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) }), req.body);
  await withTransaction(async (client) => {
    const transfer = await queryOne<{ from_branch_id: string; to_branch_id: string; status: string; transfer_number: string }>(
      `select from_branch_id, to_branch_id, status, transfer_number from stock_transfers where id = $1 for update`, [id], client,
    );
    if (!transfer) throw notFound('Transfer not found');
    if (!canAccessBranch(auth, transfer.from_branch_id) && !canAccessBranch(auth, transfer.to_branch_id)) throw forbidden();
    if (!['pending', 'approved', 'dispatched'].includes(transfer.status)) {
      throw conflict(`Only pending, approved or dispatched transfers can be cancelled (current: ${transfer.status})`);
    }
    if (transfer.status === 'dispatched') {
      // In-transit stock never reached the destination: book it back into the source branch.
      assertBranchAccess(auth, transfer.from_branch_id);
      const items = await query<{ product_id: string; quantity: number; cost_price: number }>(
        `select i.product_id, i.quantity, p.cost_price from stock_transfer_items i join products p on p.id = i.product_id where i.transfer_id = $1`,
        [id],
        client,
      );
      await applyStockChanges(client, items.map((item) => ({
        branchId: transfer.from_branch_id, productId: item.product_id, change: item.quantity, type: 'transfer_in' as const,
        userId: auth.user.id, referenceType: 'stock_transfer', referenceId: id,
        notes: `${transfer.transfer_number} cancelled in transit — returned to source`, unitCost: item.cost_price,
      })));
    }
    await client.query(
      `update stock_transfers set status = 'cancelled', cancelled_by = $2, cancelled_at = now(), cancel_reason = $3 where id = $1`,
      [id, auth.user.id, reason],
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'stock_transfer.cancelled', entityType: 'stock_transfer', entityId: id,
      branchId: transfer.from_branch_id, details: { number: transfer.transfer_number, reason, from_status: transfer.status },
    }, client);
  });
  res.json({ data: await loadTransfer(id) });
});

export default router;
