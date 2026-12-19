import { Router } from 'express';
import { z } from 'zod';
import { pool, query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { resolveDateRange } from '../../lib/dates.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { pagedQuery, round2 } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import { customerAdvance, recomputeSale, recordPayment } from '../../services/ledger.service.js';
import { notifyAdminsAndBranch } from '../../services/notification.service.js';
import { nextDocumentNumber } from '../../services/sequence.service.js';
import { getBusinessRules, getCompanyProfile } from '../../services/settings.service.js';
import { applyStockChanges } from '../../services/stock.service.js';
import { calculateSale, gstSummary } from './sales.calc.js';
import { assertWithinMrp, createSale, loadPricedProducts, prorate, SALE_PAYMENT_METHODS } from './sales.service.js';

const router = Router();

const chequeSchema = z.object({
  cheque_number: z.string().trim().regex(/^[0-9]{6,12}$/, 'Cheque numbers have 6-12 digits'),
  bank_name: z.string().trim().min(2, 'Bank name is required').max(120),
  cheque_date: z.iso.date('Enter the cheque date'),
  party_name: nullableText(150),
  account_last4: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^[0-9]{4}$/, 'Enter the last 4 digits').nullable().optional()),
  ifsc_code: z.preprocess((v) => (v === '' ? null : typeof v === 'string' ? v.toUpperCase() : v),
    z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Enter a valid IFSC code').nullable().optional()),
});

const saleSchema = z.object({
  branch_id: z.guid('Select a branch'),
  customer_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  items: z.array(z.object({
    product_id: z.guid(),
    quantity: z.coerce.number().int().positive('Quantity must be at least 1').max(10_000),
  })).min(1, 'Add at least one product').max(200),
  discount_type: z.enum(['none', 'percent', 'amount']).default('none'),
  discount_value: z.coerce.number().min(0).default(0),
  payment_method: z.enum(SALE_PAYMENT_METHODS),
  payment_reference: nullableText(100),
  amount_tendered: z.coerce.number().min(0).optional(),
  cheque: chequeSchema.nullable().optional(),
  notes: nullableText(500),
  /** One id per POS cart: a repeated submit with the same id returns the sale already recorded. */
  client_request_id: z.guid().optional(),
});

/** Price preview so the POS shows exactly what the server will charge. */
router.post('/quote', requirePermission('sales.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(saleSchema.pick({ branch_id: true, items: true, discount_type: true, discount_value: true }), req.body);
  assertBranchAccess(auth, body.branch_id);
  const rules = await getBusinessRules();
  const result = await withTransaction(async (client) => {
    const products = await loadPricedProducts(client, body.branch_id, body.items.map((item) => item.product_id));
    const items = body.items.filter((item) => products.has(item.product_id)).map((item) => ({ productId: item.product_id, quantity: item.quantity }));
    assertWithinMrp(items.map((item) => products.get(item.productId)!));
    const base = calculateSale(items, products, 0);
    const discount = resolveDiscount(body.discount_type, body.discount_value, base.subtotal, rules.max_discount_percent);
    return calculateSale(items, products, discount);
  });
  res.json({ data: result });
});

function resolveDiscount(type: 'none' | 'percent' | 'amount', value: number, subtotal: number, maxPercent: number) {
  if (type === 'none' || value === 0) return 0;
  const amount = type === 'percent' ? round2((subtotal * value) / 100) : round2(value);
  const percent = subtotal > 0 ? (amount / subtotal) * 100 : 0;
  if (maxPercent <= 0) throw conflict('Discounts are not enabled. An administrator can set the permitted limit in Settings → Business rules.');
  if (percent > maxPercent + 1e-9) throw conflict(`Discount exceeds the permitted limit of ${maxPercent}%`);
  return amount;
}

/** The create-sale response for a sale already recorded under this POS request id, if any. */
async function findReplayedSale(branchId: string, clientRequestId: string | undefined) {
  if (!clientRequestId) return null;
  const sale = await queryOne<{ id: string; invoice_number: string; subtotal: number; discount_amount: number; tax_amount: number; total_amount: number; cost_amount: number }>(
    `select id, invoice_number, subtotal, discount_amount, tax_amount, total_amount, cost_amount
       from sales where branch_id = $1 and client_request_id = $2`,
    [branchId, clientRequestId],
  );
  if (!sale) return null;
  const [lines, receipt] = await Promise.all([
    query<{ product_id: string; name: string; quantity: number; unit_price: number; unit_cost: number; tax_rate: number; discount_amount: number; tax_amount: number; line_total: number }>(
      `select si.product_id, p.name, si.quantity, si.unit_price, si.unit_cost, si.tax_rate, si.discount_amount, si.tax_amount, si.line_total
         from sale_items si join products p on p.id = si.product_id where si.sale_id = $1 order by si.created_at`,
      [sale.id],
    ),
    queryOne<{ receipt_number: string }>(
      `select r.receipt_number from receipts r join payments p on p.id = r.payment_id where p.sale_id = $1 and p.direction = 'in' order by r.created_at limit 1`,
      [sale.id],
    ),
  ]);
  return {
    id: sale.id, invoice_number: sale.invoice_number, receipt_number: receipt?.receipt_number ?? null, replayed: true,
    lines: lines.map((line) => ({
      productId: line.product_id, name: line.name, quantity: line.quantity, unitPrice: line.unit_price, unitCost: line.unit_cost,
      taxRate: line.tax_rate, gross: round2(line.unit_price * line.quantity), discount: line.discount_amount, tax: line.tax_amount,
      lineTotal: line.line_total,
    })),
    subtotal: sale.subtotal, discount: sale.discount_amount, tax: sale.tax_amount, total: sale.total_amount, cost: sale.cost_amount,
  };
}

const isClientRequestClash = (error: unknown) =>
  (error as { code?: string; constraint?: string })?.code === '23505'
  && (error as { constraint?: string }).constraint === 'uq_sales_client_request';

router.post('/', requirePermission('sales.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(saleSchema, req.body);
  assertBranchAccess(auth, body.branch_id);
  const replay = await findReplayedSale(body.branch_id, body.client_request_id);
  if (replay) {
    res.json({ data: replay });
    return;
  }
  const rules = await getBusinessRules();

  const created = await withTransaction(async (client) => {
    const products = await loadPricedProducts(client, body.branch_id, body.items.map((item) => item.product_id));
    const items = body.items.map((item) => ({ productId: item.product_id, quantity: item.quantity }));
    if (items.some((item) => !products.has(item.productId))) throw badRequest('One of the products no longer exists');
    const base = calculateSale(items, products, 0);
    const discount = resolveDiscount(body.discount_type, body.discount_value, base.subtotal, rules.max_discount_percent);
    const total = calculateSale(items, products, discount).total;
    if (body.payment_method === 'cash' && body.amount_tendered !== undefined && body.amount_tendered < total) {
      throw badRequest('Cash tendered is less than the total', { amount_tendered: 'Less than the amount due' });
    }

    const sale = await createSale(client, {
      branchId: body.branch_id, userId: auth.user.id, customerId: body.customer_id ?? null, items, discountAmount: discount,
      paymentMethod: body.payment_method, paymentReference: body.payment_reference ?? null, cheque: body.cheque ?? null,
      notes: body.notes ?? null, source: 'pos', clientRequestId: body.client_request_id ?? null,
    });
    await logActivity(req, {
      userId: auth.user.id, action: 'sale.created', entityType: 'sale', entityId: sale.id, branchId: body.branch_id,
      details: {
        invoice: sale.invoiceNumber, total: sale.totals.total, discount: sale.totals.discount, method: body.payment_method,
        items: sale.totals.lines.length,
      },
    }, client);
    if (rules.notify_new_sales) {
      await notifyAdminsAndBranch({
        type: 'success', title: 'New sale', message: `${sale.invoiceNumber} · ${sale.totals.total.toFixed(2)} at ${sale.branchName}`,
        link: `/sales?id=${sale.id}`, branchId: body.branch_id,
      }, { excludeUserId: auth.user.id }, client);
    }
    return sale;
  }).catch(async (error: unknown) => {
    // A concurrent submit of the same cart won the race: answer with the sale it recorded.
    const winner = isClientRequestClash(error) ? await findReplayedSale(body.branch_id, body.client_request_id) : null;
    if (!winner) throw error;
    return winner;
  });

  if ('replayed' in created) {
    res.json({ data: created });
    return;
  }
  res.status(201).json({ data: { id: created.id, invoice_number: created.invoiceNumber, receipt_number: created.receiptNumber, ...created.totals } });
});

const listSchema = paginationSchema.extend({
  branch_id: z.string().optional(),
  search: z.string().trim().max(100).optional(),
  status: z.enum(['completed', 'partially_returned', 'returned', 'void']).optional(),
  payment_status: z.enum(['paid', 'partial', 'unpaid', 'refunded']).optional(),
  payment_method: z.enum(SALE_PAYMENT_METHODS).optional(),
  cashier_user_id: z.guid().optional(),
  customer_id: z.guid().optional(),
  product_id: z.guid().optional(),
});

const SALE_SELECT = `
  s.*, b.name as branch_name, b.code as branch_code, c.full_name as customer_name, c.phone as customer_phone,
  u.full_name as cashier_name,
  (select coalesce(sum(si.quantity), 0)::int from sale_items si where si.sale_id = s.id) as item_quantity,
  (select string_agg(p.name || ' × ' || si.quantity, ', ' order by si.created_at)
     from sale_items si join products p on p.id = si.product_id where si.sale_id = s.id) as items_summary,
  case when s.status = 'void' then 0 else greatest(s.total_amount - s.refunded_amount - s.paid_amount, 0) end as balance_due`;
const SALE_FROM = `
  from sales s
  join branches b on b.id = s.branch_id
  left join customers c on c.id = s.customer_id
  left join users u on u.id = s.cashier_user_id`;

router.get('/', requirePermission('sales.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(listSchema, req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const range = resolveDateRange(req.query, 'last_30_days');
  const where = `
      where ($1::uuid[] is null or s.branch_id = any($1))
        and s.sale_date >= $2::date and s.sale_date < $3::date + 1
        and ($4::text is null or s.invoice_number ilike '%' || $4 || '%' or c.full_name ilike '%' || $4 || '%' or c.phone ilike '%' || $4 || '%')
        and ($5::text is null or s.status = $5)
        and ($6::text is null or s.payment_status = $6)
        and ($7::text is null or s.payment_method = $7)
        and ($8::uuid is null or s.cashier_user_id = $8)
        and ($9::uuid is null or s.customer_id = $9)
        and ($10::uuid is null or exists (select 1 from sale_items si where si.sale_id = s.id and si.product_id = $10))`;
  const params = [
    branchIds, range.from, range.to, filters.search || null, filters.status ?? null, filters.payment_status ?? null,
    filters.payment_method ?? null, filters.cashier_user_id ?? null, filters.customer_id ?? null, filters.product_id ?? null,
  ];
  // The summary uses the same filters as the list, so the cards always describe the rows shown (and exported).
  const [result, summary] = await Promise.all([
    pagedQuery({ select: SALE_SELECT, from: `${SALE_FROM} ${where}`, orderBy: 's.sale_date desc', params, page: filters.page, pageSize: filters.pageSize }),
    queryOne(
      `select count(*)::int as count,
              coalesce(sum(s.total_amount - s.refunded_amount) filter (where s.status <> 'void'), 0) as net_total,
              coalesce(sum(greatest(s.total_amount - s.refunded_amount - s.paid_amount, 0)) filter (where s.status <> 'void'), 0) as outstanding,
              count(*) filter (where s.status = 'void')::int as void_count
         ${SALE_FROM} ${where}`,
      params,
    ),
  ]);
  res.json({ ...result, summary, range });
});

/** Cashiers filter: users who have recorded sales in the visible branches. */
router.get('/cashiers', requirePermission('sales.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const rows = await query(
    `select distinct u.id, u.full_name from sales s join users u on u.id = s.cashier_user_id
      where ($1::uuid[] is null or s.branch_id = any($1)) order by u.full_name`,
    [branchIds],
  );
  res.json({ data: rows });
});

/** Unallocated advance a customer has paid; the POS applies it automatically to their next credit sale. */
router.get('/customer-advance/:customerId', requirePermission('sales.create'), async (req, res) => {
  const auth = getAuth(req);
  const customerId = parse(uuidParam, req.params.customerId);
  const customer = await queryOne<{ branch_id: string }>(`select branch_id from customers where id = $1`, [customerId]);
  if (!customer) throw notFound('Customer not found');
  assertBranchAccess(auth, customer.branch_id);
  res.json({ data: { customer_id: customerId, advance: await customerAdvance(pool, customerId) } });
});

async function loadSale(id: string) {
  const sale = await queryOne<{ id: string; branch_id: string }>(
    `select ${SALE_SELECT}, b.address_line as branch_address, b.city as branch_city, b.phone as branch_phone,
            b.license_number as branch_license, vu.full_name as voided_by_name
     ${SALE_FROM} left join users vu on vu.id = s.voided_by where s.id = $1`,
    [id],
  );
  if (!sale) throw notFound('Sale not found');
  const [items, payments, returns, cheques, company] = await Promise.all([
    query(
      `select si.*, p.name as product_name, p.sku, p.volume_ml, p.hsn_code, (si.quantity - si.returned_quantity) as returnable_quantity
         from sale_items si join products p on p.id = si.product_id where si.sale_id = $1 order by si.created_at`,
      [id],
    ),
    query(
      `select p.id, p.direction, p.amount, p.method, p.reference, p.payment_date, p.status, r.receipt_number, r.id as receipt_id
         from payments p left join receipts r on r.payment_id = p.id where p.sale_id = $1 order by p.payment_date`,
      [id],
    ),
    query(
      `select sr.*, u.full_name as created_by_name,
              (select json_agg(json_build_object('product_name', p.name, 'quantity', sri.quantity, 'amount', sri.amount))
                 from sale_return_items sri join sale_items si on si.id = sri.sale_item_id join products p on p.id = si.product_id
                where sri.return_id = sr.id) as items
         from sale_returns sr left join users u on u.id = sr.created_by where sr.sale_id = $1 order by sr.created_at`,
      [id],
    ),
    query(`select id, cheque_number, bank_name, cheque_date, amount, status from cheques where sale_id = $1`, [id]),
    getCompanyProfile(),
  ]);
  const taxSummary = gstSummary(items as unknown as { tax_rate: number; tax_amount: number; line_total: number }[]);
  return { ...sale, items, payments, returns, cheques, company, tax_summary: taxSummary };
}

router.get('/:id', requirePermission('sales.view'), async (req, res) => {
  const auth = getAuth(req);
  const sale = await loadSale(parse(uuidParam, req.params.id));
  assertBranchAccess(auth, sale.branch_id);
  res.json({ data: sale });
});

const REFUND_METHODS = ['cash', 'card', 'upi', 'bank_transfer', 'other'] as const;

router.post('/:id/void', requirePermission('sales.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({
    reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500),
    refund_method: z.enum(REFUND_METHODS).default('cash'),
  }), req.body);
  const rules = await getBusinessRules();

  await withTransaction(async (client) => {
    const sale = await queryOne<{
      branch_id: string; status: string; invoice_number: string; sale_date: string; paid_amount: number; customer_id: string | null; age_hours: number;
    }>(
      `select branch_id, status, invoice_number, sale_date, paid_amount, customer_id,
              extract(epoch from now() - sale_date) / 3600 as age_hours
         from sales where id = $1 for update`,
      [id],
      client,
    );
    if (!sale) throw notFound('Sale not found');
    assertBranchAccess(auth, sale.branch_id);
    if (sale.status !== 'completed') throw conflict('Only sales without returns can be cancelled. Use a return instead.');
    if (rules.sale_void_window_hours !== null && sale.age_hours > rules.sale_void_window_hours) {
      throw forbidden(`Sales can only be cancelled within ${rules.sale_void_window_hours} hour(s). Process a return instead.`);
    }

    const items = await query<{ product_id: string; quantity: number; unit_cost: number }>(
      `select product_id, quantity, unit_cost from sale_items where sale_id = $1`, [id], client,
    );
    await applyStockChanges(client, items.map((item) => ({
      branchId: sale.branch_id, productId: item.product_id, change: item.quantity, type: 'sale_void' as const,
      userId: auth.user.id, referenceType: 'sale', referenceId: id, notes: `Cancelled ${sale.invoice_number}`, unitCost: item.unit_cost,
    })));
    await client.query(
      `update sales set status = 'void', void_reason = $2, voided_by = $3, voided_at = now() where id = $1`,
      [id, body.reason, auth.user.id],
    );
    await client.query(`update cheques set status = 'cancelled', notes = coalesce(notes || ' · ', '') || 'Sale cancelled'
                          where sale_id = $1 and status in ('received', 'deposited')`, [id]);
    if (sale.paid_amount > 0) {
      await recordPayment(client, {
        branchId: sale.branch_id, direction: 'out', partyType: sale.customer_id ? 'customer' : 'other', customerId: sale.customer_id,
        saleId: id, amount: sale.paid_amount, method: body.refund_method, userId: auth.user.id,
        notes: `Refund for cancelled sale ${sale.invoice_number}`,
      });
    } else {
      await recomputeSale(client, id);
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'sale.voided', entityType: 'sale', entityId: id, branchId: sale.branch_id,
      details: { invoice: sale.invoice_number, reason: body.reason, refunded: sale.paid_amount },
    }, client);
    await notifyAdminsAndBranch({
      type: 'warning', title: 'Sale cancelled', message: `${sale.invoice_number} was cancelled: ${body.reason}`,
      link: `/sales?id=${id}`, branchId: sale.branch_id,
    }, { excludeUserId: auth.user.id }, client);
  });
  res.json({ data: await loadSale(id) });
});

const returnSchema = z.object({
  items: z.array(z.object({
    sale_item_id: z.guid(),
    quantity: z.coerce.number().int().positive().max(10_000),
  })).min(1, 'Select at least one item to return'),
  reason: z.string().trim().min(5, 'Give a reason of at least 5 characters').max(500),
  restock: z.boolean().default(true),
  refund_method: z.enum(REFUND_METHODS).default('cash'),
});

router.post('/:id/returns', requirePermission('sales.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(returnSchema, req.body);
  const rules = await getBusinessRules();

  const result = await withTransaction(async (client) => {
    const sale = await queryOne<{
      branch_id: string; status: string; invoice_number: string; total_amount: number; refunded_amount: number;
      paid_amount: number; customer_id: string | null; age_days: number;
    }>(
      `select branch_id, status, invoice_number, total_amount, refunded_amount, paid_amount, customer_id,
              extract(epoch from now() - sale_date) / 86400 as age_days
         from sales where id = $1 for update`,
      [id],
      client,
    );
    if (!sale) throw notFound('Sale not found');
    assertBranchAccess(auth, sale.branch_id);
    if (sale.status === 'void' || sale.status === 'returned') throw conflict(`This sale is already ${sale.status === 'void' ? 'cancelled' : 'fully returned'}`);
    if (rules.return_window_days !== null && sale.age_days > rules.return_window_days) {
      throw forbidden(`Returns are only accepted within ${rules.return_window_days} day(s) of the sale`);
    }
    // A cheque still in the bank's hands is booked at the full sale amount; refunding against it would
    // leave the cheque un-clearable. Wait for it to clear (becomes a payment) or bounce first.
    const pendingCheque = await queryOne<{ cheque_number: string }>(
      `select cheque_number from cheques where sale_id = $1 and status in ('received', 'deposited') order by created_at limit 1`,
      [id],
      client,
    );
    if (pendingCheque) {
      throw conflict(`Wait until cheque #${pendingCheque.cheque_number} clears or bounces before returning items`);
    }

    const lines = await query<{ id: string; product_id: string; quantity: number; returned_quantity: number; line_total: number; tax_amount: number; unit_cost: number }>(
      `select id, product_id, quantity, returned_quantity, line_total, tax_amount, unit_cost from sale_items where sale_id = $1 for update`,
      [id],
      client,
    );
    let value = 0;
    let tax = 0;
    let cost = 0;
    const prepared = body.items.map((item) => {
      const line = lines.find((l) => l.id === item.sale_item_id);
      if (!line) throw badRequest('An item does not belong to this sale');
      if (item.quantity > line.quantity - line.returned_quantity) {
        throw conflict(`Only ${line.quantity - line.returned_quantity} unit(s) of an item can still be returned`);
      }
      const amounts = prorate(line, item.quantity);
      value = round2(value + amounts.amount);
      tax = round2(tax + amounts.tax);
      if (body.restock) cost = round2(cost + amounts.cost);
      return { line, quantity: item.quantity, ...amounts };
    });

    const newRefunded = round2(sale.refunded_amount + value);
    const cashBack = round2(Math.max(0, sale.paid_amount - (sale.total_amount - newRefunded)));
    const number = await nextDocumentNumber(client, sale.branch_id, 'RET');
    const saleReturn = await queryOne<{ id: string }>(
      `insert into sale_returns (branch_id, sale_id, return_number, return_value, refund_amount, refund_method, reason, restock, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [sale.branch_id, id, number, value, cashBack, cashBack > 0 ? body.refund_method : null, body.reason, body.restock, auth.user.id],
      client,
    );
    if (!saleReturn) throw new Error('Return insert failed');

    for (const item of prepared) {
      await client.query(
        `insert into sale_return_items (return_id, sale_item_id, quantity, amount, tax_amount) values ($1,$2,$3,$4,$5)`,
        [saleReturn.id, item.line.id, item.quantity, item.amount, item.tax],
      );
      await client.query(`update sale_items set returned_quantity = returned_quantity + $2 where id = $1`, [item.line.id, item.quantity]);
    }
    if (body.restock) {
      await applyStockChanges(client, prepared.map((item) => ({
        branchId: sale.branch_id, productId: item.line.product_id, change: item.quantity, type: 'sale_return' as const,
        userId: auth.user.id, referenceType: 'sale_return', referenceId: saleReturn.id, notes: `${number} for ${sale.invoice_number}`,
        unitCost: item.line.unit_cost,
      })));
    }

    const remaining = await queryOne<{ open: number }>(
      `select coalesce(sum(quantity - returned_quantity), 0)::int as open from sale_items where sale_id = $1`, [id], client,
    );
    await client.query(
      `update sales set refunded_amount = $2, refunded_tax = refunded_tax + $3, cost_amount = greatest(cost_amount - $4, 0),
              status = $5 where id = $1`,
      [id, newRefunded, tax, cost, (remaining?.open ?? 0) === 0 ? 'returned' : 'partially_returned'],
    );
    if (cashBack > 0) {
      await recordPayment(client, {
        branchId: sale.branch_id, direction: 'out', partyType: sale.customer_id ? 'customer' : 'other', customerId: sale.customer_id,
        saleId: id, amount: cashBack, method: body.refund_method, userId: auth.user.id, reference: number,
        notes: `Refund ${number} for ${sale.invoice_number}`,
      });
    } else {
      await recomputeSale(client, id);
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'sale.returned', entityType: 'sale', entityId: id, branchId: sale.branch_id,
      details: { invoice: sale.invoice_number, return_number: number, value, refund: cashBack, restock: body.restock, reason: body.reason },
    }, client);
    return { return_number: number, return_value: value, refund_amount: cashBack };
  });
  res.status(201).json({ data: { ...result, sale: await loadSale(id) } });
});

export default router;
