import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction, type PoolClient } from '../../db/pool.js';
import { businessToday } from '../../lib/dates.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { round2 } from '../../lib/paging.js';
import { nullableText, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import {
  COMPONENT_TYPES, CONTAINERS, DEFAULT_AUTO_PO_SETTINGS, GSTIN_PATTERN, PO_STATUSES, SIZE_CODES, SIZES, closingBalance, consumption, financialYear,
  isLowStock, perCaseFor, planLine, purchaseOrderTotals, reorderQuantity,
} from './stocks.calc.js';
import { autoPoSettingsSchema, getAutoPoSettings, saveAutoPoSettings } from './stocks.settings.js';

/**
 * Stocks: packaging stock ledger (PET / Glass), raw components, stock suppliers, purchase orders,
 * production log (auto-deducts packaging) and the low-stock auto-PO agent.
 */
const router = Router();

const id = uuidParam;
const qty = z.coerce.number().finite().min(0, 'Cannot be negative').max(1_000_000_000);
const optionalId = z.preprocess((v) => (v === '' || v === 'all' ? undefined : v), z.guid('Invalid identifier').optional());
const nullableId = z.preprocess((v) => (v === '' || v === undefined ? null : v), z.guid('Invalid identifier').nullable());
const text = (label: string, max = 200) => z.string().trim().min(1, `${label} is required`).max(max);
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const pastDate = (label: string) => dateString.refine((value) => value <= businessToday(), `${label} cannot be in the future`);
const named = (label: string, max = 200) => text(label, max).regex(/\p{L}/u, `${label} must contain letters`);
const gstin = z.string().trim().toUpperCase().regex(GSTIN_PATTERN, 'Enter a valid 15-character GSTIN');

async function nextPoNumber(client: PoolClient, date: string) {
  const fy = financialYear(date);
  const row = await queryOne<{ last_value: number }>(
    `insert into stk_po_sequences (fy, last_value) values ($1, 1)
     on conflict (fy) do update set last_value = stk_po_sequences.last_value + 1
     returning last_value`,
    [fy],
    client,
  );
  return `ASPL/PO/${fy}/${String(row?.last_value ?? 1).padStart(3, '0')}`;
}

function uniqueViolation(error: unknown, message: string): never {
  if ((error as { code?: string })?.code === '23505') throw conflict(message);
  throw error;
}

// ---------------------------------------------------------------------------
// Masters: units, brands, suppliers
// ---------------------------------------------------------------------------
router.get('/meta', requirePermission('stocks.view'), async (_req, res) => {
  const [units, brands, suppliers] = await Promise.all([
    query(`select * from stk_units order by branch_code`),
    query(`select * from stk_brands order by name`),
    query(`select * from stk_suppliers order by supplier_name`),
  ]);
  res.json({
    data: {
      units,
      brands,
      suppliers,
      sizes: SIZE_CODES.map((code) => ({ code, ml: SIZES[code].ml, per_case: SIZES[code].perCase })),
      containers: CONTAINERS,
      component_types: COMPONENT_TYPES,
      po_statuses: PO_STATUSES,
    },
  });
});

const unitSchema = z.object({
  branch_code: text('Branch code', 24).transform((v) => v.toUpperCase()),
  unit_name: named('Unit name', 160),
  sub_lease_name: named('Sub-lease name', 200),
  address: text('Address', 500),
  phone: nullableText(40),
  gstin,
  is_active: z.boolean().optional(),
});

router.post('/units', requirePermission('stocks.create'), async (req, res) => {
  const body = parse(unitSchema, req.body);
  const row = await queryOne(
    `insert into stk_units (branch_code, unit_name, sub_lease_name, address, phone, gstin) values ($1,$2,$3,$4,$5,$6) returning *`,
    [body.branch_code, body.unit_name, body.sub_lease_name, body.address, body.phone ?? null, body.gstin],
  ).catch((e) => uniqueViolation(e, 'Branch code already exists'));
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.unit.created', entityType: 'stk_unit', entityId: row?.id, details: { code: body.branch_code } });
  res.status(201).json({ data: row });
});

router.put('/units/:id', requirePermission('stocks.update'), async (req, res) => {
  const unitId = parse(id, req.params.id);
  const body = parse(unitSchema, req.body);
  const row = await queryOne(
    `update stk_units set branch_code=$2, unit_name=$3, sub_lease_name=$4, address=$5, phone=$6, gstin=$7, is_active=coalesce($8, is_active)
      where id=$1 returning *`,
    [unitId, body.branch_code, body.unit_name, body.sub_lease_name, body.address, body.phone ?? null, body.gstin, body.is_active ?? null],
  ).catch((e) => uniqueViolation(e, 'Branch code already exists'));
  if (!row) throw notFound('Unit not found');
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.unit.updated', entityType: 'stk_unit', entityId: unitId });
  res.json({ data: row });
});

const brandSchema = z.object({
  brand_code: text('Brand code', 24).transform((v) => v.toUpperCase()),
  name: named('Brand name', 160),
  category: z.string().trim().min(1).max(60).default('Whisky'),
  is_active: z.boolean().optional(),
});

router.post('/brands', requirePermission('stocks.create'), async (req, res) => {
  const body = parse(brandSchema, req.body);
  const row = await queryOne(`insert into stk_brands (brand_code, name, category) values ($1,$2,$3) returning *`, [body.brand_code, body.name, body.category])
    .catch((e) => uniqueViolation(e, 'Brand code already exists'));
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.brand.created', entityType: 'stk_brand', entityId: row?.id, details: { code: body.brand_code } });
  res.status(201).json({ data: row });
});

router.put('/brands/:id', requirePermission('stocks.update'), async (req, res) => {
  const brandId = parse(id, req.params.id);
  const body = parse(brandSchema, req.body);
  const row = await queryOne(
    `update stk_brands set brand_code=$2, name=$3, category=$4, is_active=coalesce($5, is_active) where id=$1 returning *`,
    [brandId, body.brand_code, body.name, body.category, body.is_active ?? null],
  ).catch((e) => uniqueViolation(e, 'Brand code already exists'));
  if (!row) throw notFound('Brand not found');
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.brand.updated', entityType: 'stk_brand', entityId: brandId });
  res.json({ data: row });
});

const supplierSchema = z.object({
  supplier_code: text('Supplier code', 40),
  supplier_name: named('Supplier name', 200),
  address: text('Address', 500),
  gstin: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), gstin.nullable().optional()),
  hsn_code: nullableText(30),
  payment_terms: z.string().trim().min(1).max(80).default('45days from invoice'),
  is_active: z.boolean().optional(),
});

router.post('/suppliers', requirePermission('stocks.create'), async (req, res) => {
  const body = parse(supplierSchema, req.body);
  const row = await queryOne(
    `insert into stk_suppliers (supplier_code, supplier_name, address, gstin, hsn_code, payment_terms) values ($1,$2,$3,$4,$5,$6) returning *`,
    [body.supplier_code, body.supplier_name, body.address, body.gstin ?? null, body.hsn_code ?? null, body.payment_terms],
  ).catch((e) => uniqueViolation(e, 'Supplier code already exists'));
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.supplier.created', entityType: 'stk_supplier', entityId: row?.id, details: { name: body.supplier_name } });
  res.status(201).json({ data: row });
});

router.put('/suppliers/:id', requirePermission('stocks.update'), async (req, res) => {
  const supplierId = parse(id, req.params.id);
  const body = parse(supplierSchema, req.body);
  const row = await queryOne(
    `update stk_suppliers set supplier_code=$2, supplier_name=$3, address=$4, gstin=$5, hsn_code=$6, payment_terms=$7, is_active=coalesce($8, is_active)
      where id=$1 returning *`,
    [supplierId, body.supplier_code, body.supplier_name, body.address, body.gstin ?? null, body.hsn_code ?? null, body.payment_terms, body.is_active ?? null],
  ).catch((e) => uniqueViolation(e, 'Supplier code already exists'));
  if (!row) throw notFound('Supplier not found');
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.supplier.updated', entityType: 'stk_supplier', entityId: supplierId });
  res.json({ data: row });
});

// ---------------------------------------------------------------------------
// Packaging stock ledger
// ---------------------------------------------------------------------------
const PACKAGING_SELECT = `
  select ps.id, ps.unit_id, u.branch_code, u.unit_name, ps.brand_id, b.brand_code, b.name as brand_name,
         ps.container_type, ps.size_code, ps.size_ml, ps.material_type,
         ps.opening_balance, ps.receipts, ps.utilised, ps.wastage, ps.bottles_per_case, ps.updated_at,
         (ps.opening_balance + ps.receipts - ps.utilised - ps.wastage) as closing_balance
    from stk_packaging ps
    join stk_units u on u.id = ps.unit_id
    join stk_brands b on b.id = ps.brand_id`;

router.get('/packaging', requirePermission('stocks.view'), async (req, res) => {
  const filters = parse(
    z.object({
      unit_id: optionalId,
      brand_id: optionalId,
      container_type: z.preprocess((v) => (v === '' ? undefined : v), z.enum(CONTAINERS).optional()),
    }),
    req.query,
  );
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.unit_id) { params.push(filters.unit_id); where.push(`ps.unit_id = $${params.length}`); }
  if (filters.brand_id) { params.push(filters.brand_id); where.push(`ps.brand_id = $${params.length}`); }
  if (filters.container_type) { params.push(filters.container_type); where.push(`ps.container_type = $${params.length}`); }
  const [rows, settings] = await Promise.all([
    query<{ material_type: string; closing_balance: number }>(
      `${PACKAGING_SELECT} ${where.length ? `where ${where.join(' and ')}` : ''}
       order by u.branch_code, b.name, ps.container_type, ps.size_ml desc, ps.material_type`,
      params,
    ),
    getAutoPoSettings(),
  ]);
  res.json({ data: rows.map((r) => ({ ...r, is_low: isLowStock(r.material_type, r.closing_balance, settings) })) });
});

const NEGATIVE_BALANCE = 'Utilised + wastage cannot exceed opening balance + receipts';

const packagingSchema = z.object({
  unit_id: id,
  brand_id: id,
  container_type: z.enum(CONTAINERS),
  size_code: z.enum(SIZE_CODES),
  material_type: text('Material type', 40),
  opening_balance: qty.default(0),
  receipts: qty.default(0),
  utilised: qty.default(0),
  wastage: qty.default(0),
  bottles_per_case: z.coerce.number().int().min(1).max(1000).optional(),
}).refine((row) => closingBalance(row) >= 0, { path: ['utilised'], message: NEGATIVE_BALANCE });

const UPSERT_PACKAGING = `
  insert into stk_packaging (unit_id, brand_id, container_type, size_code, size_ml, material_type,
                             opening_balance, receipts, utilised, wastage, bottles_per_case)
  values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
  on conflict (unit_id, brand_id, container_type, size_code, material_type)
  do update set opening_balance = excluded.opening_balance, receipts = excluded.receipts, utilised = excluded.utilised,
                wastage = excluded.wastage, bottles_per_case = excluded.bottles_per_case, updated_at = now()
  returning id`;

function packagingParams(row: z.infer<typeof packagingSchema>) {
  const size = SIZES[row.size_code];
  return [
    row.unit_id, row.brand_id, row.container_type, row.size_code, size.ml, row.material_type,
    row.opening_balance, row.receipts, row.utilised, row.wastage, row.bottles_per_case ?? perCaseFor(row.material_type, row.size_code),
  ];
}

router.post('/packaging', requirePermission('stocks.create'), async (req, res) => {
  const body = parse(packagingSchema, req.body);
  const saved = await queryOne<{ id: string }>(UPSERT_PACKAGING, packagingParams(body)).catch((e) => {
    if ((e as { code?: string })?.code === '23503') throw badRequest('Choose a valid unit and brand');
    throw e;
  });
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.packaging.saved', entityType: 'stk_packaging', entityId: saved?.id, details: { material: body.material_type } });
  res.status(201).json({ data: await queryOne(`${PACKAGING_SELECT} where ps.id = $1`, [saved?.id]) });
});

router.patch('/packaging/:id', requirePermission('stocks.update'), async (req, res) => {
  const rowId = parse(id, req.params.id);
  const body = parse(
    z.object({ opening_balance: qty.optional(), receipts: qty.optional(), utilised: qty.optional(), wastage: qty.optional() }),
    req.body,
  );
  await withTransaction(async (client) => {
    const cur = await queryOne<{ opening_balance: number; receipts: number; utilised: number; wastage: number }>(
      `select opening_balance, receipts, utilised, wastage from stk_packaging where id = $1 for update`, [rowId], client,
    );
    if (!cur) throw notFound('Packaging stock line not found');
    const next = {
      opening_balance: body.opening_balance ?? cur.opening_balance, receipts: body.receipts ?? cur.receipts,
      utilised: body.utilised ?? cur.utilised, wastage: body.wastage ?? cur.wastage,
    };
    if (closingBalance(next) < 0) throw badRequest(NEGATIVE_BALANCE, { utilised: NEGATIVE_BALANCE });
    await query(
      `update stk_packaging set opening_balance = $2, receipts = $3, utilised = $4, wastage = $5, updated_at = now() where id = $1`,
      [rowId, next.opening_balance, next.receipts, next.utilised, next.wastage],
      client,
    );
  });
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.packaging.updated', entityType: 'stk_packaging', entityId: rowId, details: body });
  res.json({ data: await queryOne(`${PACKAGING_SELECT} where ps.id = $1`, [rowId]) });
});

router.delete('/packaging/:id', requirePermission('stocks.delete'), async (req, res) => {
  const rowId = parse(id, req.params.id);
  const row = await queryOne(`delete from stk_packaging where id = $1 returning id`, [rowId]);
  if (!row) throw notFound('Packaging stock line not found');
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.packaging.deleted', entityType: 'stk_packaging', entityId: rowId });
  res.json({ data: { id: rowId } });
});

/** Bulk upsert from a stock sheet. Every row is validated; the whole import fails if any row is invalid. */
router.post('/packaging/import', requirePermission('stocks.create', 'stocks.update'), async (req, res) => {
  const { rows } = parse(z.object({ rows: z.array(packagingSchema).min(1, 'Provide at least one row').max(5000) }), req.body);
  await withTransaction(async (client) => {
    for (const row of rows) await query(UPSERT_PACKAGING, packagingParams(row), client);
  });
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.packaging.imported', details: { rows: rows.length } });
  res.json({ data: { imported: rows.length } });
});

// ---------------------------------------------------------------------------
// Raw components
// ---------------------------------------------------------------------------
const RAW_SELECT = `
  select rc.id, rc.component_code, rc.name, rc.component_type, rc.unit_measure, rc.unit_id, u.branch_code,
         rc.opening_balance, rc.receipts, rc.utilised, rc.wastage, rc.reorder_level, rc.updated_at,
         (rc.opening_balance + rc.receipts - rc.utilised - rc.wastage) as closing_balance
    from stk_raw_components rc left join stk_units u on u.id = rc.unit_id`;

router.get('/raw-components', requirePermission('stocks.view'), async (_req, res) => {
  const rows = await query<{ closing_balance: number; reorder_level: number }>(`${RAW_SELECT} order by rc.component_type, rc.name`);
  res.json({ data: rows.map((r) => ({ ...r, is_low: r.closing_balance <= r.reorder_level })) });
});

const rawSchema = z.object({
  component_code: text('Component code', 40).transform((v) => v.toUpperCase()),
  name: named('Name', 200),
  component_type: z.enum(COMPONENT_TYPES),
  unit_measure: z.string().trim().min(1).max(20).default('Ltr'),
  unit_id: nullableId,
  opening_balance: qty.default(0),
  receipts: qty.default(0),
  reorder_level: qty.default(50),
});

router.post('/raw-components', requirePermission('stocks.create'), async (req, res) => {
  const body = parse(rawSchema, req.body);
  const row = await queryOne<{ id: string }>(
    `insert into stk_raw_components (component_code, name, component_type, unit_measure, unit_id, opening_balance, receipts, reorder_level)
     values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [body.component_code, body.name, body.component_type, body.unit_measure, body.unit_id, body.opening_balance, body.receipts, body.reorder_level],
  ).catch((e) => uniqueViolation(e, 'Component code already exists'));
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.raw.created', entityType: 'stk_raw_component', entityId: row?.id, details: { name: body.name } });
  res.status(201).json({ data: await queryOne(`${RAW_SELECT} where rc.id = $1`, [row?.id]) });
});

router.put('/raw-components/:id', requirePermission('stocks.update'), async (req, res) => {
  const rowId = parse(id, req.params.id);
  const body = parse(rawSchema, req.body);
  await withTransaction(async (client) => {
    const cur = await queryOne<{ receipts: number; utilised: number; wastage: number }>(
      `select receipts, utilised, wastage from stk_raw_components where id = $1 for update`, [rowId], client,
    );
    if (!cur) throw notFound('Raw component not found');
    if (closingBalance({ ...cur, opening_balance: body.opening_balance }) < 0) {
      throw badRequest('This opening balance would make the closing stock negative', { opening_balance: 'Too low for the recorded usage' });
    }
    await query(
      `update stk_raw_components set component_code=$2, name=$3, component_type=$4, unit_measure=$5, unit_id=$6,
              opening_balance=$7, reorder_level=$8, updated_at=now() where id=$1`,
      [rowId, body.component_code, body.name, body.component_type, body.unit_measure, body.unit_id, body.opening_balance, body.reorder_level],
      client,
    ).catch((e) => uniqueViolation(e, 'Component code already exists'));
  });
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.raw.updated', entityType: 'stk_raw_component', entityId: rowId });
  res.json({ data: await queryOne(`${RAW_SELECT} where rc.id = $1`, [rowId]) });
});

/** Adds a movement to the running totals. Utilised / wastage may not take the stock below zero. */
router.patch('/raw-components/:id/entry', requirePermission('stocks.update'), async (req, res) => {
  const rowId = parse(id, req.params.id);
  const body = parse(z.object({ add_receipts: qty.default(0), add_utilised: qty.default(0), add_wastage: qty.default(0) }), req.body);
  if (!body.add_receipts && !body.add_utilised && !body.add_wastage) throw badRequest('Enter a quantity to record');
  await withTransaction(async (client) => {
    const cur = await queryOne<{ opening_balance: number; receipts: number; utilised: number; wastage: number }>(
      `select opening_balance, receipts, utilised, wastage from stk_raw_components where id = $1 for update`, [rowId], client,
    );
    if (!cur) throw notFound('Raw component not found');
    const next = {
      opening_balance: cur.opening_balance,
      receipts: cur.receipts + body.add_receipts,
      utilised: cur.utilised + body.add_utilised,
      wastage: cur.wastage + body.add_wastage,
    };
    if (closingBalance(next) < 0) throw conflict(`Not enough stock: only ${closingBalance(cur)} available.`);
    await query(
      `update stk_raw_components set receipts=$2, utilised=$3, wastage=$4, updated_at=now() where id=$1`,
      [rowId, next.receipts, next.utilised, next.wastage], client,
    );
  });
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.raw.entry', entityType: 'stk_raw_component', entityId: rowId, details: body });
  res.json({ data: await queryOne(`${RAW_SELECT} where rc.id = $1`, [rowId]) });
});

router.delete('/raw-components/:id', requirePermission('stocks.delete'), async (req, res) => {
  const rowId = parse(id, req.params.id);
  const row = await queryOne(`delete from stk_raw_components where id = $1 returning id`, [rowId]);
  if (!row) throw notFound('Raw component not found');
  await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.raw.deleted', entityType: 'stk_raw_component', entityId: rowId });
  res.json({ data: { id: rowId } });
});

// ---------------------------------------------------------------------------
// Purchase orders
// ---------------------------------------------------------------------------
const PO_SELECT = `
  select po.*, s.supplier_code, s.supplier_name, s.address as supplier_address, s.gstin as supplier_gstin,
         u.branch_code, u.unit_name, u.sub_lease_name, u.address as unit_address, u.phone as unit_phone, u.gstin as unit_gstin
    from stk_purchase_orders po
    join stk_suppliers s on s.id = po.supplier_id
    join stk_units u on u.id = po.unit_id`;

async function loadPurchaseOrders(whereSql = '', params: unknown[] = []) {
  const orders = await query<Record<string, unknown> & { id: string }>(`${PO_SELECT} ${whereSql} order by po.created_at desc, po.po_number desc`, params);
  if (orders.length === 0) return [];
  const items = await query<Record<string, unknown> & { po_id: string }>(
    `select * from stk_purchase_order_items where po_id = any($1::uuid[]) order by description`,
    [orders.map((o) => o.id)],
  );
  const byPo = new Map<string, unknown[]>();
  for (const item of items) byPo.set(item.po_id, [...(byPo.get(item.po_id) ?? []), item]);
  return orders.map((o) => ({ ...o, items: byPo.get(o.id) ?? [] }));
}

router.get('/purchase-orders', requirePermission('stocks.view'), async (req, res) => {
  const { status } = parse(z.object({ status: z.preprocess((v) => (v === '' || v === 'all' ? undefined : v), z.enum(PO_STATUSES).optional()) }), req.query);
  res.json({ data: await loadPurchaseOrders(status ? 'where po.status = $1' : '', status ? [status] : []) });
});

router.get('/purchase-orders/:id', requirePermission('stocks.view'), async (req, res) => {
  const [po] = await loadPurchaseOrders('where po.id = $1', [parse(id, req.params.id)]);
  if (!po) throw notFound('Purchase order not found');
  res.json({ data: po });
});

const poItemSchema = z.object({
  description: text('Description', 500),
  hsn_code: nullableText(30),
  quantity: z.coerce.number().finite().gt(0, 'Quantity must be greater than zero').max(1_000_000_000),
  rate: z.coerce.number().finite().min(0, 'Rate cannot be negative').max(1_000_000),
  packaging_id: nullableId.optional(),
});

const poSchema = z.object({
  supplier_id: id,
  unit_id: id,
  po_date: dateString.optional(),
  subject: z.string().trim().min(1).max(200).default('Supply of Material - Reg'),
  reference_no: nullableText(80),
  transport: z.string().trim().max(80).default('By Road'),
  delivery_schedule: z.string().trim().max(80).default('Immediate'),
  payment_terms: z.string().trim().max(80).default('45days from invoice'),
  freight: z.string().trim().max(60).default('Inclusive'),
  gst_terms: z.string().trim().max(60).default('Extra'),
  delivery_at: z.string().trim().max(80).default('Door Delivery'),
  gst_rate: z.coerce.number().min(0).max(100).default(18),
  status: z.enum(['Draft', 'Issued']).default('Issued'),
  items: z.array(poItemSchema).min(1, 'Add at least one line item').max(200),
});

interface NewPo {
  supplierId: string;
  unitId: string;
  poDate: string;
  subject: string;
  referenceNo: string | null;
  transport: string;
  deliverySchedule: string;
  paymentTerms: string;
  freight: string;
  gstTerms: string;
  deliveryAt: string;
  gstRate: number;
  status: 'Draft' | 'Issued';
  autoGenerated: boolean;
  userId: string | null;
  items: { description: string; hsn_code?: string | null; quantity: number; rate: number; packaging_id?: string | null }[];
}

async function insertPurchaseOrder(client: PoolClient, po: NewPo) {
  const t = purchaseOrderTotals(po.items, po.gstRate);
  const poNumber = await nextPoNumber(client, po.poDate);
  const row = await queryOne<{ id: string }>(
    `insert into stk_purchase_orders (po_number, po_date, supplier_id, unit_id, subject, reference_no, transport, delivery_schedule,
        payment_terms, freight, gst_terms, delivery_at, gst_rate, subtotal, gst_amount, net_amount, status, auto_generated, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) returning id`,
    [poNumber, po.poDate, po.supplierId, po.unitId, po.subject, po.referenceNo, po.transport, po.deliverySchedule, po.paymentTerms,
      po.freight, po.gstTerms, po.deliveryAt, po.gstRate, t.subtotal, t.gst, t.net, po.status, po.autoGenerated, po.userId],
    client,
  );
  const poId = row!.id;
  await insertPoItems(client, poId, po.items, t.lines);
  return { id: poId, poNumber, net: t.net };
}

async function insertPoItems(client: PoolClient, poId: string, items: NewPo['items'], lineTotals: number[]) {
  for (const [index, item] of items.entries()) {
    await query(
      `insert into stk_purchase_order_items (po_id, description, hsn_code, quantity, rate, total_amount, packaging_id) values ($1,$2,$3,$4,$5,$6,$7)`,
      [poId, item.description, item.hsn_code ?? null, item.quantity, item.rate, lineTotals[index], item.packaging_id ?? null],
      client,
    );
  }
}

/** Sequential checks (a transaction client runs one query at a time). */
async function assertActivePoParties(client: PoolClient, supplierId: string, unitId: string) {
  const supplier = await queryOne<{ is_active: boolean }>(`select is_active from stk_suppliers where id = $1`, [supplierId], client);
  const unit = await queryOne<{ is_active: boolean }>(`select is_active from stk_units where id = $1`, [unitId], client);
  if (!supplier?.is_active) throw badRequest('Choose an active supplier', { supplier_id: 'Inactive or unknown supplier' });
  if (!unit?.is_active) throw badRequest('Choose an active delivery unit', { unit_id: 'Inactive or unknown unit' });
}

router.post('/purchase-orders', requirePermission('stocks.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(poSchema, req.body);
  const created = await withTransaction(async (client) => {
    await assertActivePoParties(client, body.supplier_id, body.unit_id);
    const result = await insertPurchaseOrder(client, {
      supplierId: body.supplier_id, unitId: body.unit_id, poDate: body.po_date ?? businessToday(), subject: body.subject,
      referenceNo: body.reference_no ?? null, transport: body.transport, deliverySchedule: body.delivery_schedule,
      paymentTerms: body.payment_terms, freight: body.freight, gstTerms: body.gst_terms, deliveryAt: body.delivery_at,
      gstRate: body.gst_rate, status: body.status, autoGenerated: false, userId: auth.user.id, items: body.items,
    });
    await logActivity(req, { userId: auth.user.id, action: 'stocks.po.created', entityType: 'stk_purchase_order', entityId: result.id, details: { number: result.poNumber, net: result.net } }, client);
    return result;
  });
  const [po] = await loadPurchaseOrders('where po.id = $1', [created.id]);
  res.status(201).json({ data: po });
});

/** Draft purchase orders (e.g. auto-PO drafts with indicative rates) can be corrected before they are issued. */
router.put('/purchase-orders/:id', requirePermission('stocks.update'), async (req, res) => {
  const auth = getAuth(req);
  const poId = parse(id, req.params.id);
  const body = parse(poSchema, req.body);
  await withTransaction(async (client) => {
    const po = await queryOne<{ status: string; po_number: string }>(`select status, po_number from stk_purchase_orders where id = $1 for update`, [poId], client);
    if (!po) throw notFound('Purchase order not found');
    if (po.status !== 'Draft') throw conflict(`Only draft purchase orders can be edited (${po.po_number} is ${po.status}).`);
    await assertActivePoParties(client, body.supplier_id, body.unit_id);
    const t = purchaseOrderTotals(body.items, body.gst_rate);
    await query(
      `update stk_purchase_orders set po_date = coalesce($2::date, po_date), supplier_id = $3, unit_id = $4, subject = $5, reference_no = $6,
              transport = $7, delivery_schedule = $8, payment_terms = $9, freight = $10, gst_terms = $11, delivery_at = $12, gst_rate = $13,
              subtotal = $14, gst_amount = $15, net_amount = $16, status = $17
        where id = $1`,
      [poId, body.po_date ?? null, body.supplier_id, body.unit_id, body.subject, body.reference_no ?? null, body.transport, body.delivery_schedule,
        body.payment_terms, body.freight, body.gst_terms, body.delivery_at, body.gst_rate, t.subtotal, t.gst, t.net, body.status],
      client,
    );
    await query(`delete from stk_purchase_order_items where po_id = $1`, [poId], client);
    await insertPoItems(client, poId, body.items, t.lines);
    await logActivity(req, {
      userId: auth.user.id, action: 'stocks.po.updated', entityType: 'stk_purchase_order', entityId: poId,
      details: { number: po.po_number, net: t.net, status: body.status },
    }, client);
  });
  const [po] = await loadPurchaseOrders('where po.id = $1', [poId]);
  res.json({ data: po });
});

const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  Draft: ['Issued', 'Cancelled'],
  Issued: ['Received', 'Cancelled'],
  Received: [],
  Cancelled: [],
};

/** Receiving a PO books each linked packaging line's quantity into that line's receipts. */
router.patch('/purchase-orders/:id/status', requirePermission('stocks.update'), async (req, res) => {
  const poId = parse(id, req.params.id);
  const { status } = parse(z.object({ status: z.enum(PO_STATUSES) }), req.body);
  const booked = await withTransaction(async (client) => {
    const po = await queryOne<{ status: string; po_number: string }>(`select status, po_number from stk_purchase_orders where id = $1 for update`, [poId], client);
    if (!po) throw notFound('Purchase order not found');
    if (po.status === status) return 0;
    if (!ALLOWED_TRANSITIONS[po.status]?.includes(status)) throw conflict(`A ${po.status} purchase order cannot be changed to ${status}.`);
    let count = 0;
    if (status === 'Received') {
      const items = await query<{ packaging_id: string; quantity: number }>(
        `select packaging_id, quantity from stk_purchase_order_items where po_id = $1 and packaging_id is not null`, [poId], client,
      );
      for (const item of items) {
        await query(`update stk_packaging set receipts = receipts + $2, updated_at = now() where id = $1`, [item.packaging_id, item.quantity], client);
        count += 1;
      }
    }
    await query(`update stk_purchase_orders set status = $2 where id = $1`, [poId, status], client);
    await logActivity(req, { userId: getAuth(req).user.id, action: 'stocks.po.status', entityType: 'stk_purchase_order', entityId: poId, details: { number: po.po_number, status, stock_lines_updated: count } }, client);
    return count;
  });
  const [po] = await loadPurchaseOrders('where po.id = $1', [poId]);
  res.json({ data: po, stock_lines_updated: booked });
});

// ---------------------------------------------------------------------------
// Production (auto-deducts packaging)
// ---------------------------------------------------------------------------
router.get('/production', requirePermission('stocks.view'), async (_req, res) => {
  res.json({
    data: await query(
      `select pl.id, pl.unit_id, u.branch_code, pl.brand_id, b.brand_code, b.name as brand_name, pl.container_type, pl.size_code,
              pl.cases_produced, pl.prod_date, pl.created_at, usr.full_name as recorded_by_name
         from stk_production_logs pl
         join stk_units u on u.id = pl.unit_id
         join stk_brands b on b.id = pl.brand_id
         left join users usr on usr.id = pl.recorded_by
        order by pl.prod_date desc, pl.created_at desc limit 200`,
    ),
  });
});

router.post('/production', requirePermission('stocks.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(
    z.object({
      unit_id: id,
      brand_id: id,
      container_type: z.enum(CONTAINERS),
      size_code: z.enum(SIZE_CODES),
      cases_produced: z.coerce.number().int('Enter a whole number of cases').min(1, 'Enter at least 1 case').max(1_000_000),
      prod_date: pastDate('Production date').optional(),
    }),
    req.body,
  );
  const bottles = body.cases_produced * SIZES[body.size_code].perCase;
  const result = await withTransaction(async (client) => {
    const lines = await query<{ id: string; material_type: string; opening_balance: number; receipts: number; utilised: number; wastage: number }>(
      `select id, material_type, opening_balance, receipts, utilised, wastage from stk_packaging
        where unit_id = $1 and brand_id = $2 and container_type = $3 and size_code = $4 for update`,
      [body.unit_id, body.brand_id, body.container_type, body.size_code],
      client,
    );
    if (lines.length === 0) throw badRequest('No packaging stock lines exist for this unit, brand, container and size. Add them in Packaging first.');
    const short: string[] = [];
    for (const line of lines) {
      const use = consumption(line.material_type, body.size_code, body.cases_produced);
      if (closingBalance(line) - use < 0) short.push(`${line.material_type} (short by ${round2(use - closingBalance(line))})`);
    }
    if (short.length) throw conflict(`Not enough packaging stock for ${body.cases_produced} cases: ${short.join(', ')}.`);
    await query(
      `insert into stk_production_logs (unit_id, brand_id, container_type, size_code, cases_produced, prod_date, recorded_by) values ($1,$2,$3,$4,$5,$6,$7)`,
      [body.unit_id, body.brand_id, body.container_type, body.size_code, body.cases_produced, body.prod_date ?? businessToday(), auth.user.id],
      client,
    );
    for (const line of lines) {
      const use = consumption(line.material_type, body.size_code, body.cases_produced);
      await query(`update stk_packaging set utilised = utilised + $2, updated_at = now() where id = $1`, [line.id, use], client);
    }
    await logActivity(req, { userId: auth.user.id, action: 'stocks.production.recorded', details: { cases: body.cases_produced, bottles, lines: lines.length } }, client);
    return lines.length;
  });
  res.status(201).json({ data: { cases: body.cases_produced, bottles, packaging_lines_updated: result } });
});

// ---------------------------------------------------------------------------
// Summary + auto-PO agent
// ---------------------------------------------------------------------------
router.get('/summary', requirePermission('stocks.view'), async (_req, res) => {
  const [packaging, raw, pos, settings] = await Promise.all([
    query<{ material_type: string; closing_balance: number }>(`${PACKAGING_SELECT}`),
    query<{ closing_balance: number; reorder_level: number }>(`${RAW_SELECT}`),
    query<{ status: string; net_amount: number }>(`select status, net_amount from stk_purchase_orders`),
    getAutoPoSettings(),
  ]);
  const open = pos.filter((p) => p.status === 'Issued' || p.status === 'Draft');
  res.json({
    data: {
      packaging_lines: packaging.length,
      packaging_low: packaging.filter((p) => isLowStock(p.material_type, p.closing_balance, settings)).length,
      raw_components: raw.length,
      raw_low: raw.filter((r) => r.closing_balance <= r.reorder_level).length,
      open_pos: open.length,
      open_po_value: round2(open.reduce((a, p) => a + p.net_amount, 0)),
    },
  });
});

/** Auto-PO agent settings: low-stock thresholds, reorder quantities, indicative rates and GST. */
router.get('/settings', requirePermission('stocks.view'), async (_req, res) => {
  res.json({ data: await getAutoPoSettings(), defaults: DEFAULT_AUTO_PO_SETTINGS });
});

router.put('/settings', requirePermission('stocks.update'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(autoPoSettingsSchema, req.body);
  await withTransaction(async (client) => {
    const before = await getAutoPoSettings(client);
    await saveAutoPoSettings(body, auth.user.id, client);
    await logActivity(req, { userId: auth.user.id, action: 'stocks.settings.updated', details: { from: before, to: body } }, client);
  });
  res.json({ data: body });
});

/**
 * Creates one *draft* purchase order per unit + supplier for every packaging line below its reorder
 * threshold, for a person to review rates and issue. Lines already covered by an open (Draft/Issued)
 * purchase order are skipped, and runs are serialised with a transaction-scoped advisory lock, so
 * running the agent twice (even concurrently) never orders the same material twice.
 */
router.post('/agent/run', requirePermission('stocks.create'), async (req, res) => {
  const auth = getAuth(req);
  const result = await withTransaction(async (client) => {
    await client.query(`select pg_advisory_xact_lock(hashtext('stocks.auto_po_agent'))`);
    const settings = await getAutoPoSettings(client);
    const lines = await query<{ id: string; unit_id: string; branch_code: string; brand_name: string; container_type: string; size_ml: number; material_type: string; closing_balance: number }>(
      `${PACKAGING_SELECT} where u.is_active and b.is_active`, [], client,
    );
    const suppliers = await query<{ id: string; supplier_code: string; hsn_code: string | null; payment_terms: string }>(
      `select id, supplier_code, hsn_code, payment_terms from stk_suppliers where is_active order by supplier_name`, [], client,
    );
    const byCode = new Map(suppliers.map((s) => [s.supplier_code, s]));
    const covered = new Set(
      (await query<{ packaging_id: string }>(
        `select i.packaging_id from stk_purchase_order_items i join stk_purchase_orders p on p.id = i.po_id
          where i.packaging_id is not null and p.status in ('Draft', 'Issued')`, [], client,
      )).map((r) => r.packaging_id),
    );

    // Prefer the rate last ordered for the same packaging line; the built-in rates are only a fallback.
    const lastRates = new Map(
      (await query<{ packaging_id: string; rate: number }>(
        `select distinct on (i.packaging_id) i.packaging_id, i.rate
           from stk_purchase_order_items i join stk_purchase_orders p on p.id = i.po_id
          where i.packaging_id is not null and p.status <> 'Cancelled'
          order by i.packaging_id, p.created_at desc`, [], client,
      )).map((r) => [r.packaging_id, r.rate]),
    );

    const buckets = new Map<string, { unitId: string; branch: string; supplierId: string; hsn: string | null; terms: string; items: NewPo['items'] }>();
    let skippedCovered = 0;
    // Lines whose preferred supplier is missing or inactive are reported, never sent to an arbitrary supplier.
    const noSupplier: string[] = [];
    const indicative = new Set<string>();
    for (const row of lines) {
      if (!isLowStock(row.material_type, row.closing_balance, settings)) continue;
      if (covered.has(row.id)) { skippedCovered += 1; continue; }
      const planned = planLine(row, byCode, undefined, settings);
      const supplier = planned.supplier;
      if (!supplier) { noSupplier.push(`${row.branch_code} ${row.brand_name} ${row.size_ml}ml ${row.material_type}`); continue; }
      const rate = lastRates.get(row.id) ?? planned.rate;
      if (!lastRates.has(row.id)) indicative.add(`${row.unit_id}::${supplier.id}`);
      const key = `${row.unit_id}::${supplier.id}`;
      const bucket = buckets.get(key) ?? { unitId: row.unit_id, branch: row.branch_code, supplierId: supplier.id, hsn: supplier.hsn_code, terms: supplier.payment_terms, items: [] };
      bucket.items.push({
        description: `${row.brand_name} - ${row.size_ml}ml (${row.container_type}) - ${row.material_type}`,
        hsn_code: supplier.hsn_code,
        quantity: reorderQuantity(row.material_type, settings),
        rate,
        packaging_id: row.id,
      });
      buckets.set(key, bucket);
    }

    const created: { po_number: string; branch: string; items: number; net_amount: number }[] = [];
    for (const [key, bucket] of buckets) {
      const po = await insertPurchaseOrder(client, {
        supplierId: bucket.supplierId, unitId: bucket.unitId, poDate: businessToday(),
        subject: indicative.has(key) ? 'Auto-Replenishment Supply of Material - Reg (rates indicative: confirm before issuing)' : 'Auto-Replenishment Supply of Material - Reg',
        referenceNo: null, transport: 'By Road', deliverySchedule: 'Immediate', paymentTerms: bucket.terms, freight: 'Inclusive', gstTerms: 'Extra',
        deliveryAt: 'Door Delivery', gstRate: settings.gst_rate, status: 'Draft', autoGenerated: true, userId: auth.user.id, items: bucket.items,
      });
      created.push({ po_number: po.poNumber, branch: bucket.branch, items: bucket.items.length, net_amount: po.net });
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'stocks.agent.run',
      details: { created: created.length, skipped_already_ordered: skippedCovered, skipped_no_supplier: noSupplier.length },
    }, client);
    return { created, skippedCovered, noSupplier };
  });
  res.json({ data: { created_pos: result.created, skipped_already_ordered: result.skippedCovered, skipped_no_supplier: result.noSupplier } });
});

export default router;
