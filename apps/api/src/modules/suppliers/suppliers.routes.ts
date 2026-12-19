import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { AppError, conflict, forbidden, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, optionalPersonName, optionalPhone, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import { receivedValueSql } from '../../services/ledger.service.js';
import type { AuthContext } from '../../types/auth.js';

const router = Router();

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const supplierSchema = z.object({
  branch_id: z.preprocess((v) => (v === '' || v === 'all' ? null : v), z.guid().nullable()),
  name: z.string().trim().min(2, 'Supplier name is required').max(150).regex(/\p{L}/u, 'Supplier name must contain letters'),
  contact_person: optionalPersonName('Contact person', 120),
  phone: optionalPhone('Enter a valid contact number (digits only)'),
  email: z.preprocess((v) => (v === '' ? null : v), z.email('Enter a valid email').nullable().optional()),
  address: nullableText(400),
  city: nullableText(100),
  state: nullableText(100),
  tax_number: z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim().toUpperCase()) : v),
    z.string().regex(GSTIN, 'Enter a valid 15-character GSTIN').nullable().optional()),
  license_number: nullableText(100),
  payment_terms_days: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(0).max(365).nullable().optional()),
  opening_balance: z.coerce.number().min(-99_999_999).max(99_999_999).default(0),
  notes: nullableText(1000),
  status: z.enum(['active', 'inactive']).default('active'),
});

/**
 * opening balance + value of goods received (verified GRNs) − net payments made.
 * Ordered-but-not-received purchase orders are not owed; a negative balance is an advance paid to the supplier.
 */
const BALANCE = `
  left join lateral (
    select
      coalesce((select sum(pu.total_amount) from purchases pu where pu.supplier_id = s.id and pu.status not in ('draft', 'cancelled')), 0) as purchases_total,
      coalesce((select sum(${receivedValueSql('pu')}) from purchases pu where pu.supplier_id = s.id and pu.status not in ('draft', 'cancelled')), 0) as received_total,
      coalesce((select sum(case when pm.direction = 'out' then pm.amount else -pm.amount end) from payments pm
                 where pm.supplier_id = s.id and pm.status = 'completed'), 0) as paid_total,
      (select max(pu.purchase_date) from purchases pu where pu.supplier_id = s.id and pu.status <> 'cancelled') as last_purchase_date,
      (select count(*)::int from purchases pu where pu.supplier_id = s.id and pu.status in ('ordered', 'partially_received')) as open_orders
  ) bal on true`;
const SUPPLIER_SELECT = `
  s.*, b.name as branch_name, bal.purchases_total, bal.received_total, bal.paid_total, bal.last_purchase_date, bal.open_orders,
  (s.opening_balance + bal.received_total - bal.paid_total) as balance,
  (select count(*)::int from supplier_products sp where sp.supplier_id = s.id) as product_count`;

const visibleTo = (index: number) => `($${index}::uuid[] is null or s.branch_id is null or s.branch_id = any($${index}))`;

router.get('/', requireAnyPermission('suppliers.view', 'purchases.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    with_balance: z.enum(['true', 'false']).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const result = await pagedQuery({
    select: SUPPLIER_SELECT,
    from: `from suppliers s left join branches b on b.id = s.branch_id ${BALANCE}
      where ${visibleTo(1)}
        and ($2::text is null or s.name ilike '%' || $2 || '%' or s.phone ilike '%' || $2 || '%' or s.tax_number ilike '%' || $2 || '%' or s.contact_person ilike '%' || $2 || '%')
        and ($3::text is null or s.status = $3)
        and (not $4::boolean or (s.opening_balance + bal.received_total - bal.paid_total) > 0)`,
    orderBy: 's.name',
    params: [branchIds, filters.search || null, filters.status ?? null, filters.with_balance === 'true'],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

/** Active suppliers that may supply a given branch (company-wide + that branch's own). */
router.get('/options', requireAnyPermission('suppliers.view', 'purchases.create', 'payments.create', 'cheques.create'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const rows = await query(
    `select s.id, s.name, s.branch_id, s.tax_number, s.payment_terms_days from suppliers s
      where s.status = 'active' and ${visibleTo(1)} order by s.name`,
    [branchIds],
  );
  res.json({ data: rows });
});

async function loadSupplier(id: string, auth: AuthContext) {
  const supplier = await queryOne<{ branch_id: string | null }>(
    `select ${SUPPLIER_SELECT} from suppliers s left join branches b on b.id = s.branch_id ${BALANCE} where s.id = $1`, [id],
  );
  if (!supplier) throw notFound('Supplier not found');
  if (supplier.branch_id) assertBranchAccess(auth, supplier.branch_id);
  const products = await query(
    `select p.id, p.name, p.sku, p.volume_ml, p.cost_price, true as listed,
            (select max(pu.purchase_date) from purchase_items pi join purchases pu on pu.id = pi.purchase_id
              where pi.product_id = p.id and pu.supplier_id = $1 and pu.status <> 'cancelled') as last_purchased
       from supplier_products sp join products p on p.id = sp.product_id where sp.supplier_id = $1
     union
     select p.id, p.name, p.sku, p.volume_ml, p.cost_price, false as listed, max(pu.purchase_date) as last_purchased
       from purchase_items pi join purchases pu on pu.id = pi.purchase_id join products p on p.id = pi.product_id
      where pu.supplier_id = $1 and pu.status <> 'cancelled'
        and not exists (select 1 from supplier_products sp where sp.supplier_id = $1 and sp.product_id = p.id)
      group by p.id
     order by name`,
    [id],
  );
  return { ...supplier, products };
}

router.get('/:id', requireAnyPermission('suppliers.view', 'purchases.view'), async (req, res) => {
  res.json({ data: await loadSupplier(parse(uuidParam, req.params.id), getAuth(req)) });
});

/** Chronological ledger with running balance: verified goods receipts increase, payments decrease what is owed. */
router.get('/:id/ledger', requireAnyPermission('suppliers.view', 'payments.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const supplier = await queryOne<{ branch_id: string | null; opening_balance: number; created_at: string }>(
    `select branch_id, opening_balance, created_at from suppliers where id = $1`, [id],
  );
  if (!supplier) throw notFound('Supplier not found');
  if (supplier.branch_id) assertBranchAccess(auth, supplier.branch_id);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const entries = await query<{ debit: number; credit: number }>(
    `select * from (
       -- One debit per verified goods receipt. Cumulative rounding makes a purchase's receipts add up to
       -- exactly its received value (and to its total once fully received).
       select received_date as entry_date, 'purchase' as entry_type, purchase_number || ' / ' || receipt_number as reference,
              description, round(cumulative, 2) - round(coalesce(lag(cumulative) over (partition by purchase_id order by received_date, verified_at, receipt_id), 0), 2) as debit,
              0::numeric as credit, branch_name, purchase_id as source_id
         from (
           select pr.id as receipt_id, pr.received_date, pr.verified_at, pr.receipt_number, pu.id as purchase_id, pu.purchase_number,
                  coalesce(pu.supplier_invoice, '') as description, b.name as branch_name,
                  sum(sum(pri.quantity * pi.line_total / pi.quantity) * pu.total_amount / nullif(tot.lines, 0))
                    over (partition by pu.id order by pr.received_date, pr.verified_at, pr.id) as cumulative
             from purchase_receipts pr
             join purchases pu on pu.id = pr.purchase_id
             join branches b on b.id = pu.branch_id
             join purchase_receipt_items pri on pri.receipt_id = pr.id
             join purchase_items pi on pi.id = pri.purchase_item_id
             cross join lateral (select sum(line_total) as lines from purchase_items where purchase_id = pu.id) tot
            where pu.supplier_id = $1 and pr.status = 'verified' and pu.status not in ('draft', 'cancelled')
              and ($2::uuid[] is null or pu.branch_id = any($2))
            group by pr.id, pu.id, b.name, tot.lines
         ) receipts
       union all
       select pm.payment_date::date, case when pm.direction = 'out' then 'payment' else 'refund' end, coalesce(pm.reference, pm.method),
              coalesce(pm.notes, ''), case when pm.direction = 'in' then pm.amount else 0 end, case when pm.direction = 'out' then pm.amount else 0 end,
              b.name, pm.id
         from payments pm join branches b on b.id = pm.branch_id
        where pm.supplier_id = $1 and pm.status = 'completed' and ($2::uuid[] is null or pm.branch_id = any($2))
     ) ledger order by entry_date, entry_type desc`,
    [id, branchIds],
  );
  let balance = supplier.opening_balance;
  const withBalance = entries.map((entry) => {
    balance = Math.round((balance + entry.debit - entry.credit) * 100) / 100;
    return { ...entry, balance };
  });
  res.json({ data: { opening_balance: supplier.opening_balance, closing_balance: balance, entries: withBalance } });
});

/** A GSTIN identifies one supplier: refuse a second supplier with it in the same scope (branch or company-wide). */
async function assertGstinFree(taxNumber: string | null | undefined, branchId: string | null, excludeId?: string) {
  if (!taxNumber) return;
  const clash = await queryOne<{ name: string }>(
    `select name from suppliers
      where upper(tax_number) = upper($1) and ($3::uuid is null or id <> $3)
        and (branch_id is null or $2::uuid is null or branch_id = $2)
      limit 1`,
    [taxNumber, branchId, excludeId ?? null],
  );
  if (clash) throw new AppError(409, `GSTIN ${taxNumber} is already used by ${clash.name}`, 'CONFLICT', { tax_number: 'GSTIN already in use' });
}

function assertCanManage(auth: AuthContext, branchId: string | null) {
  if (branchId) assertBranchAccess(auth, branchId);
  else if (!auth.isCompanyWide) throw forbidden('Only company administrators can manage company-wide suppliers');
}

router.post('/', requirePermission('suppliers.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(supplierSchema, req.body);
  assertCanManage(auth, body.branch_id);
  await assertGstinFree(body.tax_number, body.branch_id);
  const row = await queryOne<{ id: string }>(
    `insert into suppliers (branch_id, name, contact_person, phone, email, address, city, state, tax_number, license_number,
                            payment_terms_days, opening_balance, notes, status, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
    [body.branch_id, body.name, body.contact_person ?? null, body.phone ?? null, body.email ?? null, body.address ?? null,
      body.city ?? null, body.state ?? null, body.tax_number ?? null, body.license_number ?? null, body.payment_terms_days ?? null,
      body.opening_balance, body.notes ?? null, body.status, auth.user.id],
  );
  if (!row) throw new Error('Supplier insert failed');
  await logActivity(req, { userId: auth.user.id, action: 'supplier.created', entityType: 'supplier', entityId: row.id, branchId: body.branch_id, details: { name: body.name } });
  res.status(201).json({ data: await loadSupplier(row.id, auth) });
});

router.put('/:id', requirePermission('suppliers.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(supplierSchema, req.body);
  const existing = await queryOne<{ branch_id: string | null; opening_balance: number }>(`select branch_id, opening_balance from suppliers where id = $1`, [id]);
  if (!existing) throw notFound('Supplier not found');
  assertCanManage(auth, existing.branch_id);
  assertCanManage(auth, body.branch_id);
  await assertGstinFree(body.tax_number, body.branch_id, id);
  await query(
    `update suppliers set branch_id=$2, name=$3, contact_person=$4, phone=$5, email=$6, address=$7, city=$8, state=$9, tax_number=$10,
            license_number=$11, payment_terms_days=$12, opening_balance=$13, notes=$14, status=$15 where id = $1`,
    [id, body.branch_id, body.name, body.contact_person ?? null, body.phone ?? null, body.email ?? null, body.address ?? null,
      body.city ?? null, body.state ?? null, body.tax_number ?? null, body.license_number ?? null, body.payment_terms_days ?? null,
      body.opening_balance, body.notes ?? null, body.status],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'supplier.updated', entityType: 'supplier', entityId: id, branchId: body.branch_id,
    details: {
      name: body.name, status: body.status,
      opening_balance: existing.opening_balance !== body.opening_balance ? { from: existing.opening_balance, to: body.opening_balance } : undefined,
    },
  });
  res.json({ data: await loadSupplier(id, auth) });
});

router.put('/:id/products', requirePermission('suppliers.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { product_ids } = parse(z.object({ product_ids: z.array(z.guid()).max(2000) }), req.body);
  const existing = await queryOne<{ branch_id: string | null }>(`select branch_id from suppliers where id = $1`, [id]);
  if (!existing) throw notFound('Supplier not found');
  assertCanManage(auth, existing.branch_id);
  await withTransaction(async (client) => {
    await client.query(`delete from supplier_products where supplier_id = $1`, [id]);
    if (product_ids.length) {
      await client.query(`insert into supplier_products (supplier_id, product_id) select $1, unnest($2::uuid[]) on conflict do nothing`, [id, product_ids]);
    }
    await logActivity(req, { userId: auth.user.id, action: 'supplier.products_updated', entityType: 'supplier', entityId: id, branchId: existing.branch_id, details: { count: product_ids.length } }, client);
  });
  res.json({ data: await loadSupplier(id, auth) });
});

router.delete('/:id', requirePermission('suppliers.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const existing = await queryOne<{ branch_id: string | null; name: string }>(`select branch_id, name from suppliers where id = $1`, [id]);
  if (!existing) throw notFound('Supplier not found');
  assertCanManage(auth, existing.branch_id);
  const linked = await queryOne<{ count: number }>(
    `select (select count(*) from purchases where supplier_id = $1) + (select count(*) from payments where supplier_id = $1)
          + (select count(*) from cheques where supplier_id = $1) as count`, [id],
  );
  if (linked && linked.count > 0) throw conflict('This supplier has purchases or payments on record. Mark it inactive instead.');
  await query(`delete from suppliers where id = $1`, [id]);
  await query(`delete from documents where entity_type = 'supplier' and entity_id = $1`, [id]);
  await logActivity(req, { userId: auth.user.id, action: 'supplier.deleted', entityType: 'supplier', entityId: id, branchId: existing.branch_id, details: { name: existing.name } });
  res.json({ data: { id } });
});

export default router;
