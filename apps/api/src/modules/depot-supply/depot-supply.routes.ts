import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, withTransaction, type PoolClient } from '../../db/pool.js';
import { env } from '../../config/env.js';
import { assertBranchAccess, canAccessBranch, resolveBranchFilter } from '../../lib/branchScope.js';
import { addDays, businessToday, resolveDateRange } from '../../lib/dates.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import type { AuthContext } from '../../types/auth.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, optionalPersonName, optionalPhone, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import { nextDocumentNumber, type DocumentType } from '../../services/sequence.service.js';
import { getCompanyProfile } from '../../services/settings.service.js';

const router = Router();

export const DISPATCH_STATUSES = ['draft', 'dispatched', 'delivered', 'rejected', 'cancelled'] as const;
type DispatchStatus = (typeof DISPATCH_STATUSES)[number];

/** Document prefix for depot dispatches, e.g. `HYD01-DSP-2612-0001`. */
const DISPATCH_DOC_TYPE: DocumentType = 'DSP';

/** Standard Indian excise case packs by bottle volume; used when a line gives no bottles-per-case. */
export function defaultBottlesPerCase(volumeMl: number): number {
  if (volumeMl >= 1500) return 6;
  if (volumeMl >= 900) return 9;
  if (volumeMl >= 600) return 12;
  if (volumeMl >= 300) return 24;
  if (volumeMl >= 150) return 48;
  return 96;
}

const optionalDate = (message = 'Use YYYY-MM-DD') =>
  z.preprocess((v) => (v === '' || v === undefined ? null : v), z.iso.date(message).nullable().optional());
const optionalGuid = (message = 'Invalid selection') =>
  z.preprocess((v) => (v === '' || v === undefined ? null : v), z.guid(message).nullable().optional());
/** Document numbers (indent, permit, vehicle registration): letters, digits and / - . space. */
const docNumber = (label: string, max = 60) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(max).regex(/^[A-Za-z0-9/.\- ]+$/, `${label} can only contain letters, digits, spaces, / - or .`).nullable().optional(),
  );

const itemSchema = z.object({
  brand_id: z.guid('Select a brand'),
  pack_size_ml: z.coerce.number().int('Pack size must be a whole number').positive('Select a pack size').max(5000),
  cases: z.coerce.number().int('Cases must be a whole number').positive('Cases must be at least 1').max(100_000),
  bottles_per_case: z.preprocess(
    (v) => (v === '' || v === null ? undefined : v),
    z.coerce.number().int('Bottles per case must be a whole number').positive('Bottles per case must be at least 1').max(500).optional(),
  ),
  batch_number: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(60).nullable().optional(),
  ),
});

const headerFields = {
  depot_id: z.guid('Select a depot'),
  indent_number: docNumber('Indent number'),
  indent_date: optionalDate(),
  transport_permit_number: docNumber('Permit number'),
  permit_valid_until: optionalDate(),
  vehicle_id: optionalGuid('Select a vehicle'),
  vehicle_number: docNumber('Vehicle number', 20),
  driver_name: optionalPersonName('Driver name', 120),
  driver_phone: optionalPhone(),
  dispatch_date: optionalDate(),
  expected_delivery_date: optionalDate(),
  notes: nullableText(1000),
};

const createSchema = z.object({
  branch_id: z.guid('Select the dispatching unit'),
  ...headerFields,
  items: z.array(itemSchema).min(1, 'Add at least one line').max(200, 'At most 200 lines per dispatch'),
});

const patchSchema = z.object({
  ...headerFields,
  depot_id: z.guid('Select a depot').optional(),
  items: z.array(itemSchema).min(1, 'Add at least one line').max(200, 'At most 200 lines per dispatch').optional(),
});

type ItemInput = z.infer<typeof itemSchema>;
type HeaderInput = Partial<z.infer<typeof patchSchema>>;

const SELECT = `
  d.*, b.name as branch_name, b.code as branch_code,
  gd.name as depot_name, gd.code as depot_code, gr.id as region_id, gr.name as region_name,
  v.registration_number as fleet_vehicle_number,
  cu.full_name as created_by_name, du.full_name as dispatched_by_name,
  (select count(*)::int from depot_dispatch_items i where i.dispatch_id = d.id) as item_count`;
const FROM = `
  from depot_dispatches d
  join branches b on b.id = d.branch_id
  join government_depots gd on gd.id = d.depot_id
  join government_regions gr on gr.id = gd.region_id
  left join vehicles v on v.id = d.vehicle_id
  left join users cu on cu.id = d.created_by
  left join users du on du.id = d.dispatched_by`;

interface DispatchRow {
  id: string;
  dispatch_number: string;
  branch_id: string;
  depot_id: string;
  status: DispatchStatus;
  transport_permit_number: string | null;
  permit_valid_until: string | null;
  vehicle_id: string | null;
  vehicle_number: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  dispatch_date: string | null;
  expected_delivery_date: string | null;
  indent_number: string | null;
  indent_date: string | null;
  total_cases: number;
}

// ---------------------------------------------------------------------------
// Reference data
// ---------------------------------------------------------------------------

router.get('/meta', requirePermission('depot_supply.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = auth.isCompanyWide ? null : auth.branches.map((branch) => branch.id);
  const [depots, brands, sizes, branches, vehicles] = await Promise.all([
    query<{ region_id: string; region_name: string; region_code: string; id: string; name: string; code: string }>(
      `select r.id as region_id, r.name as region_name, r.code as region_code, d.id, d.name, d.code
         from government_depots d join government_regions r on r.id = d.region_id
        where d.is_active and r.is_active
        order by r.sort_order, r.name, d.sort_order, d.name`,
    ),
    query(`select id, name, code, category from government_brands where is_active order by sort_order, name`),
    query<{ code: string; name: string; volume_ml: number }>(
      `select code, name, volume_ml from units_sizes order by sort_order, volume_ml desc`,
    ),
    query(
      `select id, name, code from branches
        where status = 'active' and ($1::uuid[] is null or id = any($1)) order by name`,
      [branchIds],
    ),
    query(
      `select id, registration_number, vehicle_type, branch_id, status from vehicles
        where status <> 'inactive' and ($1::uuid[] is null or branch_id = any($1)) order by registration_number`,
      [branchIds],
    ),
  ]);

  const regions: { id: string; name: string; code: string; depots: { id: string; name: string; code: string }[] }[] = [];
  for (const row of depots) {
    let region = regions.find((r) => r.id === row.region_id);
    if (!region) {
      region = { id: row.region_id, name: row.region_name, code: row.region_code, depots: [] };
      regions.push(region);
    }
    region.depots.push({ id: row.id, name: row.name, code: row.code });
  }

  res.json({
    data: {
      regions,
      brands,
      sizes: sizes.map((size) => ({ ...size, bottles_per_case: defaultBottlesPerCase(size.volume_ml) })),
      branches,
      vehicles,
      today: businessToday(),
    },
  });
});

// ---------------------------------------------------------------------------
// List + summary
// ---------------------------------------------------------------------------

router.get('/', requirePermission('depot_supply.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
    status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(DISPATCH_STATUSES).optional()),
    depot_id: z.preprocess((v) => (v === '' ? undefined : v), z.guid('Invalid depot').optional()),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const q = req.query as Record<string, unknown>;
  // The date window is optional: without one every dispatch is listed (drafts often have no dispatch date yet).
  const range = q.range || q.from || q.to ? resolveDateRange(req.query) : null;

  const where = `
    where ($1::uuid[] is null or d.branch_id = any($1))
      and ($2::text is null or d.dispatch_number ilike '%' || $2 || '%' or d.indent_number ilike '%' || $2 || '%'
           or d.transport_permit_number ilike '%' || $2 || '%' or d.vehicle_number ilike '%' || $2 || '%')
      and ($3::text is null or d.status = $3)
      and ($4::uuid is null or d.depot_id = $4)
      and ($5::date is null or coalesce(d.dispatch_date, (d.created_at at time zone $7)::date) >= $5)
      and ($6::date is null or coalesce(d.dispatch_date, (d.created_at at time zone $7)::date) <= $6)`;
  const params = [
    branchIds, filters.search || null, filters.status ?? null, filters.depot_id ?? null,
    range?.from ?? null, range?.to ?? null, env.BUSINESS_TIMEZONE,
  ];
  const result = await pagedQuery({
    select: SELECT,
    from: `${FROM} ${where}`,
    orderBy: 'coalesce(d.dispatch_date, (d.created_at at time zone $7)::date) desc, d.created_at desc',
    params,
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json({ ...result, range });
});

router.get('/summary', requirePermission('depot_supply.view'), async (req, res) => {
  const auth = getAuth(req);
  const { branch_id } = parse(z.object({ branch_id: z.string().optional() }), req.query);
  const branchIds = resolveBranchFilter(auth, branch_id);
  const today = businessToday();
  const month = { from: `${today.slice(0, 7)}-01`, to: today };
  // Consignments that actually left a unit this month (rejected loads did leave, so they count as dispatched).
  const shipped = `d.status in ('dispatched', 'delivered', 'rejected') and d.dispatch_date between $2 and $3`;
  const params = [branchIds, month.from, month.to];
  const scope = `($1::uuid[] is null or d.branch_id = any($1))`;

  const [totals, statusRows, byDepot, byBrand] = await Promise.all([
    queryOne(
      `select coalesce(sum(d.total_cases) filter (where ${shipped}), 0)::int as dispatched_cases,
              count(*) filter (where ${shipped})::int as dispatched_count,
              coalesce(sum(d.total_cases) filter (where d.status = 'dispatched'), 0)::int as in_transit_cases,
              count(*) filter (where d.status = 'dispatched')::int as in_transit_count,
              coalesce(sum(d.total_cases) filter (where d.status = 'delivered' and d.delivered_on between $2 and $3), 0)::int as delivered_cases,
              count(*) filter (where d.status = 'delivered' and d.delivered_on between $2 and $3)::int as delivered_count,
              coalesce(sum(d.total_cases) filter (where d.status = 'rejected' and d.dispatch_date between $2 and $3), 0)::int as rejected_cases,
              count(*) filter (where d.status = 'rejected' and d.dispatch_date between $2 and $3)::int as rejected_count,
              count(*) filter (where d.status = 'dispatched' and d.expected_delivery_date < $3)::int as overdue_count
         from depot_dispatches d where ${scope}`,
      params,
    ),
    query<{ status: DispatchStatus; count: number }>(
      `select d.status, count(*)::int as count from depot_dispatches d where ${scope} group by d.status`,
      [branchIds],
    ),
    query(
      `select gd.id as depot_id, gd.name as depot_name, gr.name as region_name,
              coalesce(sum(d.total_cases), 0)::int as cases, count(*)::int as dispatches
         from depot_dispatches d
         join government_depots gd on gd.id = d.depot_id
         join government_regions gr on gr.id = gd.region_id
        where ${scope} and ${shipped}
        group by gd.id, gd.name, gr.name order by cases desc, gd.name`,
      params,
    ),
    query(
      `select gb.id as brand_id, gb.name as brand_name, gb.category,
              coalesce(sum(i.cases), 0)::int as cases,
              coalesce(sum(i.cases * i.bottles_per_case), 0)::int as bottles
         from depot_dispatch_items i
         join depot_dispatches d on d.id = i.dispatch_id
         join government_brands gb on gb.id = i.brand_id
        where ${scope} and ${shipped}
        group by gb.id, gb.name, gb.category order by cases desc, gb.name`,
      params,
    ),
  ]);

  const status_counts = Object.fromEntries(DISPATCH_STATUSES.map((status) => [status, 0])) as Record<DispatchStatus, number>;
  for (const row of statusRows) status_counts[row.status] = row.count;
  res.json({ data: { month, ...totals, status_counts, by_depot: byDepot, by_brand: byBrand } });
});

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

async function loadDispatch(id: string, client?: PoolClient) {
  const dispatch = await queryOne<DispatchRow & Record<string, unknown>>(
    `select ${SELECT}, b.address_line as branch_address, b.city as branch_city, b.state as branch_state,
            b.phone as branch_phone, b.license_number as branch_license
       ${FROM} where d.id = $1`,
    [id],
    client,
  );
  if (!dispatch) throw notFound('Dispatch not found');
  const items = await query(
    `select i.id, i.brand_id, gb.name as brand_name, gb.code as brand_code, gb.category, i.pack_size_ml, i.cases,
            i.bottles_per_case, (i.cases * i.bottles_per_case)::int as bottles, i.batch_number
       from depot_dispatch_items i join government_brands gb on gb.id = i.brand_id
      where i.dispatch_id = $1 order by gb.sort_order, gb.name, i.pack_size_ml desc, i.batch_number nulls first`,
    [id],
    client,
  );
  return { ...dispatch, items };
}

router.get('/:id', requirePermission('depot_supply.view'), async (req, res) => {
  const auth = getAuth(req);
  const dispatch = await loadDispatch(parse(uuidParam, req.params.id));
  assertBranchAccess(auth, dispatch.branch_id);
  res.json({ data: { ...dispatch, company: await getCompanyProfile() } });
});

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function normalizeItems(items: ItemInput[]) {
  const seen = new Set<string>();
  return items.map((item, index) => {
    const batch = item.batch_number ? item.batch_number.toUpperCase() : null;
    const key = `${item.brand_id}|${item.pack_size_ml}|${batch ?? ''}`;
    if (seen.has(key)) {
      throw badRequest('The same brand, size and batch appears twice — combine those lines', {
        [`items.${index}.batch_number`]: 'Duplicate line',
      });
    }
    seen.add(key);
    return {
      brand_id: item.brand_id,
      pack_size_ml: item.pack_size_ml,
      cases: item.cases,
      bottles_per_case: item.bottles_per_case ?? defaultBottlesPerCase(item.pack_size_ml),
      batch_number: batch,
    };
  });
}

async function assertReferences(client: PoolClient, auth: AuthContext, header: HeaderInput, items?: ReturnType<typeof normalizeItems>) {
  if (header.depot_id) {
    const depot = await queryOne<{ is_active: boolean }>(`select is_active from government_depots where id = $1`, [header.depot_id], client);
    if (!depot) throw badRequest('Depot not found', { depot_id: 'Select a depot' });
    if (!depot.is_active) throw badRequest('This depot is no longer active', { depot_id: 'Inactive depot' });
  }
  if (header.vehicle_id) {
    const vehicle = await queryOne<{ status: string; branch_id: string | null }>(`select status, branch_id from vehicles where id = $1`, [header.vehicle_id], client);
    // Branch staff may only use their own branches' fleet (the same list GET /meta offers them).
    if (!vehicle || (vehicle.branch_id && !canAccessBranch(auth, vehicle.branch_id))) throw badRequest('Vehicle not found', { vehicle_id: 'Select a vehicle' });
    if (vehicle.status === 'inactive') throw badRequest('This vehicle is inactive', { vehicle_id: 'Inactive vehicle' });
  }
  if (items) {
    const brandIds = [...new Set(items.map((item) => item.brand_id))];
    const brands = await query<{ id: string; is_active: boolean }>(
      `select id, is_active from government_brands where id = any($1)`, [brandIds], client,
    );
    items.forEach((item, index) => {
      const brand = brands.find((b) => b.id === item.brand_id);
      if (!brand) throw badRequest('One of the brands no longer exists', { [`items.${index}.brand_id`]: 'Unknown brand' });
      if (!brand.is_active) throw badRequest('One of the brands is inactive', { [`items.${index}.brand_id`]: 'Inactive brand' });
    });
  }
}

function assertHeaderDates(h: {
  indent_date?: string | null; dispatch_date?: string | null; permit_valid_until?: string | null;
  expected_delivery_date?: string | null;
}) {
  const today = businessToday();
  if (h.indent_date && h.indent_date > today) throw badRequest('Indent date cannot be in the future', { indent_date: 'Future date' });
  if (h.dispatch_date && h.dispatch_date > addDays(today, 30)) {
    throw badRequest('Dispatch date is too far ahead', { dispatch_date: 'Within 30 days' });
  }
  if (h.indent_date && h.dispatch_date && h.dispatch_date < h.indent_date) {
    throw badRequest('Dispatch date cannot be before the indent date', { dispatch_date: 'Before indent date' });
  }
  if (h.permit_valid_until && h.dispatch_date && h.permit_valid_until < h.dispatch_date) {
    throw badRequest('The transport permit expires before the dispatch date', { permit_valid_until: 'Expires before dispatch' });
  }
  if (h.expected_delivery_date && h.dispatch_date && h.expected_delivery_date < h.dispatch_date) {
    throw badRequest('Expected delivery cannot be before the dispatch date', { expected_delivery_date: 'Before dispatch date' });
  }
}

async function resolveVehicleNumber(client: PoolClient, vehicleId: string | null | undefined, typed: string | null | undefined) {
  if (vehicleId) {
    const vehicle = await queryOne<{ registration_number: string }>(`select registration_number from vehicles where id = $1`, [vehicleId], client);
    return vehicle?.registration_number ?? typed ?? null;
  }
  return typed ? typed.toUpperCase() : null;
}

async function replaceItems(client: PoolClient, dispatchId: string, items: ReturnType<typeof normalizeItems>) {
  await client.query(`delete from depot_dispatch_items where dispatch_id = $1`, [dispatchId]);
  for (const item of items) {
    await client.query(
      `insert into depot_dispatch_items (dispatch_id, brand_id, pack_size_ml, cases, bottles_per_case, batch_number)
       values ($1, $2, $3, $4, $5, $6)`,
      [dispatchId, item.brand_id, item.pack_size_ml, item.cases, item.bottles_per_case, item.batch_number],
    );
  }
  return items.reduce((sum, item) => sum + item.cases, 0);
}

async function lockDispatch(client: PoolClient, id: string) {
  const row = await queryOne<DispatchRow>(`select * from depot_dispatches where id = $1 for update`, [id], client);
  if (!row) throw notFound('Dispatch not found');
  return row;
}

// ---------------------------------------------------------------------------
// Create / edit / delete drafts
// ---------------------------------------------------------------------------

router.post('/', requirePermission('depot_supply.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(createSchema, req.body);
  assertBranchAccess(auth, body.branch_id);
  assertHeaderDates(body);
  const items = normalizeItems(body.items);

  const id = await withTransaction(async (client) => {
    const branch = await queryOne<{ status: string }>(`select status from branches where id = $1`, [body.branch_id], client);
    if (!branch || branch.status !== 'active') throw badRequest('The dispatching unit is not active', { branch_id: 'Inactive unit' });
    await assertReferences(client, auth, body, items);
    const number = await nextDocumentNumber(client, body.branch_id, DISPATCH_DOC_TYPE);
    const vehicleNumber = await resolveVehicleNumber(client, body.vehicle_id, body.vehicle_number);
    const row = await queryOne<{ id: string }>(
      `insert into depot_dispatches (dispatch_number, branch_id, depot_id, indent_number, indent_date, transport_permit_number,
         permit_valid_until, vehicle_id, vehicle_number, driver_name, driver_phone, dispatch_date, expected_delivery_date,
         notes, status, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'draft',$15) returning id`,
      [number, body.branch_id, body.depot_id, body.indent_number?.toUpperCase() ?? null, body.indent_date ?? null,
        body.transport_permit_number?.toUpperCase() ?? null, body.permit_valid_until ?? null, body.vehicle_id ?? null, vehicleNumber,
        body.driver_name ?? null, body.driver_phone ?? null, body.dispatch_date ?? null, body.expected_delivery_date ?? null,
        body.notes ?? null, auth.user.id],
      client,
    );
    if (!row) throw new Error('Dispatch insert failed');
    const totalCases = await replaceItems(client, row.id, items);
    await client.query(`update depot_dispatches set total_cases = $2 where id = $1`, [row.id, totalCases]);
    await logActivity(req, {
      userId: auth.user.id, action: 'depot_dispatch.created', entityType: 'depot_dispatch', entityId: row.id,
      branchId: body.branch_id, details: { number, depot_id: body.depot_id, lines: items.length, cases: totalCases },
    }, client);
    return row.id;
  });
  res.status(201).json({ data: await loadDispatch(id) });
});

router.patch('/:id', requirePermission('depot_supply.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  if (req.body && typeof req.body === 'object' && 'branch_id' in req.body) {
    const existingBranch = await queryOne<{ branch_id: string }>(`select branch_id from depot_dispatches where id = $1`, [id]);
    if (existingBranch && req.body.branch_id && req.body.branch_id !== existingBranch.branch_id) {
      throw badRequest('The dispatching unit cannot be changed — delete this draft and create it under the right unit', {
        branch_id: 'Cannot change',
      });
    }
  }
  const body = parse(patchSchema, req.body ?? {});
  const items = body.items ? normalizeItems(body.items) : undefined;

  await withTransaction(async (client) => {
    const existing = await lockDispatch(client, id);
    assertBranchAccess(auth, existing.branch_id);
    if (existing.status !== 'draft') throw conflict(`Only draft dispatches can be edited (current: ${existing.status})`);

    const merged = { ...existing };
    const columns = [
      'depot_id', 'indent_number', 'indent_date', 'transport_permit_number', 'permit_valid_until', 'vehicle_id',
      'vehicle_number', 'driver_name', 'driver_phone', 'dispatch_date', 'expected_delivery_date', 'notes',
    ] as const;
    const changes: Record<string, unknown> = {};
    for (const column of columns) {
      const value = (body as Record<string, unknown>)[column];
      if (value !== undefined) changes[column] = value;
    }
    for (const column of ['indent_number', 'transport_permit_number'] as const) {
      if (typeof changes[column] === 'string') changes[column] = (changes[column] as string).toUpperCase();
    }
    if ('vehicle_id' in changes || 'vehicle_number' in changes) {
      const vehicleId = ('vehicle_id' in changes ? changes.vehicle_id : existing.vehicle_id) as string | null;
      const typed = ('vehicle_number' in changes ? changes.vehicle_number : vehicleId ? null : existing.vehicle_number) as string | null;
      changes.vehicle_id = vehicleId;
      changes.vehicle_number = await resolveVehicleNumber(client, vehicleId, typed);
    }
    Object.assign(merged, changes);
    assertHeaderDates(merged);
    await assertReferences(client, auth, changes as HeaderInput, items);

    const keys = Object.keys(changes);
    if (keys.length) {
      await client.query(
        `update depot_dispatches set ${keys.map((key, index) => `${key} = $${index + 2}`).join(', ')} where id = $1`,
        [id, ...keys.map((key) => changes[key])],
      );
    }
    let totalCases = existing.total_cases;
    if (items) {
      totalCases = await replaceItems(client, id, items);
      await client.query(`update depot_dispatches set total_cases = $2 where id = $1`, [id, totalCases]);
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'depot_dispatch.updated', entityType: 'depot_dispatch', entityId: id,
      branchId: existing.branch_id,
      details: { number: existing.dispatch_number, fields: keys, cases: { from: existing.total_cases, to: totalCases } },
    }, client);
  });
  res.json({ data: await loadDispatch(id) });
});

router.delete('/:id', requirePermission('depot_supply.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  await withTransaction(async (client) => {
    const existing = await lockDispatch(client, id);
    assertBranchAccess(auth, existing.branch_id);
    if (existing.status !== 'draft') throw conflict('Only draft dispatches can be deleted — cancel it instead');
    await client.query(`delete from depot_dispatches where id = $1`, [id]);
    await logActivity(req, {
      userId: auth.user.id, action: 'depot_dispatch.deleted', entityType: 'depot_dispatch', entityId: id,
      branchId: existing.branch_id, details: { number: existing.dispatch_number, cases: existing.total_cases },
    }, client);
  });
  res.json({ data: { id } });
});

// ---------------------------------------------------------------------------
// Status transitions
// ---------------------------------------------------------------------------

const dispatchSchema = z.object({
  transport_permit_number: docNumber('Permit number'),
  permit_valid_until: optionalDate(),
  vehicle_id: optionalGuid('Select a vehicle'),
  vehicle_number: docNumber('Vehicle number', 20),
  driver_name: optionalPersonName('Driver name', 120),
  driver_phone: optionalPhone(),
  dispatch_date: optionalDate(),
  expected_delivery_date: optionalDate(),
});

router.post('/:id/dispatch', requirePermission('depot_supply.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(dispatchSchema, req.body ?? {});
  await withTransaction(async (client) => {
    const existing = await lockDispatch(client, id);
    assertBranchAccess(auth, existing.branch_id);
    if (existing.status !== 'draft') throw conflict(`Only draft dispatches can be dispatched (current: ${existing.status})`);

    // Values given now override what was saved on the draft.
    const pick = <K extends keyof typeof body & keyof DispatchRow>(key: K) =>
      (body[key] !== undefined ? body[key] : existing[key]) as string | null;
    const vehicleId = pick('vehicle_id');
    // A newly chosen fleet vehicle replaces the old free-text number; resolveVehicleNumber prefers the fleet registration.
    const typedVehicle = body.vehicle_number !== undefined ? body.vehicle_number : body.vehicle_id !== undefined ? null : existing.vehicle_number;
    const next = {
      transport_permit_number: pick('transport_permit_number')?.toUpperCase() ?? null,
      permit_valid_until: pick('permit_valid_until'),
      vehicle_id: vehicleId,
      vehicle_number: await resolveVehicleNumber(client, vehicleId, typedVehicle),
      driver_name: pick('driver_name'),
      driver_phone: pick('driver_phone'),
      dispatch_date: pick('dispatch_date') ?? businessToday(),
      expected_delivery_date: pick('expected_delivery_date'),
    };

    const missing: Record<string, string> = {};
    if (!next.transport_permit_number) missing.transport_permit_number = 'Transport permit number is required';
    if (!next.permit_valid_until) missing.permit_valid_until = 'Permit validity date is required';
    if (!next.vehicle_id && !next.vehicle_number) missing.vehicle_number = 'Select a fleet vehicle or enter the vehicle number';
    if (Object.keys(missing).length) throw badRequest('Complete the transport details before dispatching', missing);
    if (next.dispatch_date > businessToday()) throw badRequest('Dispatch date cannot be in the future', { dispatch_date: 'Future date' });
    assertHeaderDates({ ...next, indent_date: existing.indent_date });
    if (next.permit_valid_until! < next.dispatch_date) {
      throw badRequest('The transport permit has expired for this dispatch date', { permit_valid_until: 'Permit expired' });
    }
    await assertReferences(client, auth, { vehicle_id: next.vehicle_id });
    const items = await queryOne<{ count: number; cases: number }>(
      `select count(*)::int as count, coalesce(sum(cases), 0)::int as cases from depot_dispatch_items where dispatch_id = $1`, [id], client,
    );
    if (!items?.count) throw badRequest('Add at least one line before dispatching');
    const depot = await queryOne<{ is_active: boolean }>(`select is_active from government_depots where id = $1`, [existing.depot_id], client);
    if (!depot?.is_active) throw badRequest('The destination depot is no longer active');

    await client.query(
      `update depot_dispatches set status = 'dispatched', transport_permit_number = $2, permit_valid_until = $3, vehicle_id = $4,
              vehicle_number = $5, driver_name = $6, driver_phone = $7, dispatch_date = $8, expected_delivery_date = $9,
              total_cases = $10, dispatched_by = $11, dispatched_at = now()
        where id = $1`,
      [id, next.transport_permit_number, next.permit_valid_until, next.vehicle_id, next.vehicle_number, next.driver_name,
        next.driver_phone, next.dispatch_date, next.expected_delivery_date, items.cases, auth.user.id],
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'depot_dispatch.dispatched', entityType: 'depot_dispatch', entityId: id,
      branchId: existing.branch_id,
      details: {
        number: existing.dispatch_number, permit: next.transport_permit_number, vehicle: next.vehicle_number,
        dispatch_date: next.dispatch_date, cases: items.cases,
      },
    }, client);
  });
  res.json({ data: await loadDispatch(id) });
});

const deliverSchema = z.object({
  delivered_on: optionalDate('Enter the delivery date'),
  received_by: z.string().trim().min(2, 'Enter who received the consignment at the depot').max(150),
  notes: nullableText(1000),
});

router.post('/:id/deliver', requirePermission('depot_supply.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(deliverSchema, req.body ?? {});
  await withTransaction(async (client) => {
    const existing = await lockDispatch(client, id);
    assertBranchAccess(auth, existing.branch_id);
    if (existing.status !== 'dispatched') throw conflict(`Only dispatched consignments can be marked delivered (current: ${existing.status})`);
    const deliveredOn = body.delivered_on ?? businessToday();
    if (deliveredOn > businessToday()) throw badRequest('Delivery date cannot be in the future', { delivered_on: 'Future date' });
    if (existing.dispatch_date && deliveredOn < existing.dispatch_date) {
      throw badRequest('Delivery date cannot be before the dispatch date', { delivered_on: 'Before dispatch date' });
    }
    await client.query(
      `update depot_dispatches set status = 'delivered', delivered_on = $2, received_by = $3,
              notes = case when $4::text is null then notes else concat_ws(E'\n', notes, $4::text) end
        where id = $1`,
      [id, deliveredOn, body.received_by, body.notes ?? null],
    );
    await logActivity(req, {
      userId: auth.user.id, action: 'depot_dispatch.delivered', entityType: 'depot_dispatch', entityId: id,
      branchId: existing.branch_id,
      details: { number: existing.dispatch_number, delivered_on: deliveredOn, received_by: body.received_by, cases: existing.total_cases },
    }, client);
  });
  res.json({ data: await loadDispatch(id) });
});

const reasonSchema = z.object({ reason: z.string().trim().min(3, 'Give a reason (at least 3 characters)').max(500) });

router.post('/:id/reject', requirePermission('depot_supply.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { reason } = parse(reasonSchema, req.body ?? {});
  await withTransaction(async (client) => {
    const existing = await lockDispatch(client, id);
    assertBranchAccess(auth, existing.branch_id);
    if (existing.status !== 'dispatched') throw conflict(`Only dispatched consignments can be rejected (current: ${existing.status})`);
    await client.query(`update depot_dispatches set status = 'rejected', rejection_reason = $2 where id = $1`, [id, reason]);
    await logActivity(req, {
      userId: auth.user.id, action: 'depot_dispatch.rejected', entityType: 'depot_dispatch', entityId: id,
      branchId: existing.branch_id, details: { number: existing.dispatch_number, reason, cases: existing.total_cases },
    }, client);
  });
  res.json({ data: await loadDispatch(id) });
});

router.post('/:id/cancel', requirePermission('depot_supply.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { reason } = parse(reasonSchema, req.body ?? {});
  await withTransaction(async (client) => {
    const existing = await lockDispatch(client, id);
    assertBranchAccess(auth, existing.branch_id);
    if (existing.status !== 'draft' && existing.status !== 'dispatched') {
      throw conflict(`Only draft or dispatched consignments can be cancelled (current: ${existing.status})`);
    }
    await client.query(`update depot_dispatches set status = 'cancelled', cancel_reason = $2 where id = $1`, [id, reason]);
    await logActivity(req, {
      userId: auth.user.id, action: 'depot_dispatch.cancelled', entityType: 'depot_dispatch', entityId: id,
      branchId: existing.branch_id, details: { number: existing.dispatch_number, from: existing.status, reason },
    }, client);
  });
  res.json({ data: await loadDispatch(id) });
});

export default router;
