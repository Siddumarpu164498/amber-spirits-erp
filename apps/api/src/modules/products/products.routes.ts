import { Router, type Request } from 'express';
import type { PoolClient } from '../../db/pool.js'
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { BOTTLE_SIZES_ML, isProductBrand, PRODUCT_BRANDS } from '../../lib/productCatalog.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { imageUpload } from '../../middleware/upload.js';
import { canSeeCost, redactCost } from '../../services/access.service.js';
import { logActivity } from '../../services/activity.service.js';
import { removeImageByUrl, uploadImage } from '../../services/storage.service.js';
import { applyStockChanges } from '../../services/stock.service.js';
import type { AuthContext } from '../../types/auth.js';

const router = Router();

const PRODUCT_TYPES = ['wine', 'beer', 'spirits', 'liqueur', 'ready_to_drink', 'non_alcoholic', 'accessory', 'other'] as const;
const money = z.coerce.number().min(0, 'Must be zero or more').max(99_999_999);
const optionalNumber = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' || v === undefined ? null : v), schema.nullable().optional());

const productFields = {
  name: z.string().trim().min(2, 'Product name is required').max(200).regex(/\p{L}/u, 'Product name must contain letters'),
  brand: nullableText(120),
  category_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  product_type: z.enum(PRODUCT_TYPES).default('wine'),
  description: nullableText(2000),
  volume_ml: optionalNumber(z.coerce.number().int().positive('Bottle size must be positive').max(100_000)),
  barcode: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().regex(/^[0-9A-Za-z-]{4,40}$/, 'Barcode may contain 4-40 letters, digits or hyphens').nullable().optional()),
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9._-]{2,40}$/, 'SKU may contain 2-40 letters, digits, dots, dashes or underscores'),
  cost_price: money,
  selling_price: money,
  mrp: optionalNumber(money),
  tax_rate: z.coerce.number().min(0).max(100).default(0),
  tax_inclusive: z.boolean().default(true),
  hsn_code: nullableText(20),
  alcohol_percentage: optionalNumber(z.coerce.number().min(0).max(100)),
  country_of_origin: nullableText(80),
  vintage_year: optionalNumber(z.coerce.number().int().min(1800).max(2200)),
  unit: z.string().trim().min(1).max(20).default('bottle'),
  is_active: z.boolean().default(true),
};

const brandSizeRules = <T extends { brand?: string | null; volume_ml?: number | null }>(value: T, ctx: z.RefinementCtx) => {
  if (isProductBrand(value.brand ?? null) && value.volume_ml != null && !(BOTTLE_SIZES_ML as readonly number[]).includes(value.volume_ml)) {
    ctx.addIssue({
      code: 'custom',
      path: ['volume_ml'],
      message: `Bottle size for ${value.brand} must be one of ${BOTTLE_SIZES_ML.join(', ')} ML`,
    });
  }
  if (isProductBrand(value.brand ?? null) && value.volume_ml == null) {
    ctx.addIssue({ code: 'custom', path: ['volume_ml'], message: 'Select a bottle size for this brand' });
  }
};

/** Cost price ≤ selling price ≤ MRP (same rule as the Excel product import). */
const priceRules = <T extends { cost_price: number; selling_price: number; mrp?: number | null }>(value: T, ctx: z.RefinementCtx) => {
  if (value.mrp != null && value.selling_price > value.mrp) {
    ctx.addIssue({ code: 'custom', path: ['selling_price'], message: 'Selling price cannot exceed the MRP' });
  }
  if (value.cost_price > value.selling_price) {
    ctx.addIssue({ code: 'custom', path: ['cost_price'], message: 'Cost price cannot exceed the selling price' });
  }
};

const createSchema = z
  .object({
    ...productFields,
    parent_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
    branch_ids: z.array(z.guid()).max(500).default([]),
    reorder_level: z.coerce.number().int('Enter a whole number').min(0).max(1_000_000).default(0),
    opening_stock: z.coerce.number().int('Enter a whole number of units').min(0).max(1_000_000).default(0),
  })
  .superRefine(priceRules)
  .superRefine(brandSizeRules);
const updateSchema = z.object(productFields).superRefine(priceRules).superRefine(brandSizeRules);

const SORT_COLUMNS: Record<string, string> = {
  name: 'p.name',
  brand: 'p.brand nulls last, p.name',
  volume_ml: 'p.volume_ml nulls last, p.name',
  stock: 'coalesce(inv.quantity, 0), p.name',
  selling_price: 'p.selling_price, p.name',
  mrp: 'p.mrp nulls last, p.name',
  sku: 'p.sku',
  created_at: 'p.created_at',
  stock_status: `case coalesce(inv.stock_status, 'out') when 'out' then 0 when 'low' then 1 else 2 end, p.name`,
};

const listSchema = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  category_id: z.guid().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  product_type: z.enum(PRODUCT_TYPES).optional(),
  branch_id: z.string().optional(),
  parents_only: z.enum(['true', 'false']).optional(),
  brand: z.string().trim().max(120).optional(),
  volume_ml: z.coerce.number().int().positive().optional(),
  stock_status: z.enum(['in_stock', 'low', 'out']).optional(),
  mrp_min: z.coerce.number().min(0).optional(),
  mrp_max: z.coerce.number().min(0).optional(),
  sort: z.enum(['name', 'brand', 'volume_ml', 'stock', 'selling_price', 'sku', 'created_at', 'stock_status', 'mrp']).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});

const PRODUCT_SELECT = `
  p.*, c.name as category_name, pp.name as parent_name,
  (select count(*)::int from products v where v.parent_id = p.id) as variant_count,
  coalesce(inv.quantity, 0)::int as stock_quantity,
  coalesce(inv.branch_count, 0)::int as branch_count,
  coalesce(inv.min_reorder_level, 0)::int as reorder_level,
  coalesce(inv.stock_status, 'out') as stock_status,
  coalesce(mov.opening, 0)::int as opening_stock,
  coalesce(mov.received, 0)::int as received_stock,
  coalesce(mov.sold, 0)::int as sold_stock,
  coalesce(mov.damaged, 0)::int as damaged_stock`;

const PRODUCT_FROM = (branchParam: string) => `
  from products p
  left join product_categories c on c.id = p.category_id
  left join products pp on pp.id = p.parent_id
  left join lateral (
    select sum(bi.quantity) as quantity,
           count(*) filter (where bi.is_active) as branch_count,
           min(bi.reorder_level) as min_reorder_level,
           case
             when coalesce(sum(bi.quantity), 0) = 0 then 'out'
             when bool_or(bi.quantity > 0 and bi.quantity <= bi.reorder_level) then 'low'
             else 'in_stock'
           end as stock_status
      from branch_inventory bi
     where bi.product_id = p.id and (${branchParam}::uuid[] is null or bi.branch_id = any(${branchParam}))
  ) inv on true
  left join lateral (
    select
      coalesce(sum(sm.quantity_change) filter (where sm.movement_type = 'opening'), 0)::int as opening,
      coalesce(sum(sm.quantity_change) filter (where sm.movement_type in ('purchase', 'purchase_return')), 0)::int as received,
      coalesce(-sum(sm.quantity_change) filter (where sm.movement_type in ('sale', 'sale_return', 'sale_void')), 0)::int as sold,
      coalesce(-sum(sm.quantity_change) filter (where sm.movement_type = 'damage'), 0)::int as damaged
      from stock_movements sm
     where sm.product_id = p.id and (${branchParam}::uuid[] is null or sm.branch_id = any(${branchParam}))
  ) mov on true`;

/** Purchase-price fields hidden from users without cost access (see canSeeCost). */
const COST_FIELDS = ['cost_price'] as const;

async function assertUniqueBrandSize(
  client: PoolClient,
  brand: string | null | undefined,
  volumeMl: number | null | undefined,
  excludeId?: string,
) {
  if (!brand || volumeMl == null || !isProductBrand(brand)) return;
  const existing = await queryOne<{ id: string; name: string; sku: string }>(
    `select id, name, sku from products
      where upper(brand) = upper($1) and volume_ml = $2 and ($3::uuid is null or id <> $3)
      limit 1`,
    [brand, volumeMl, excludeId ?? null],
    client,
  );
  if (existing) {
    throw badRequest(
      `A product for ${brand} – ${volumeMl} ML already exists (${existing.sku}). Edit that product or choose another size.`,
      { brand: 'Duplicate brand and bottle size', volume_ml: 'Duplicate brand and bottle size' },
    );
  }
}

router.get('/', requireAnyPermission('products.view', 'inventory.view', 'sales.create', 'purchases.create'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(listSchema, req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const params = [
    branchIds, filters.search || null, filters.category_id ?? null,
    filters.status ? filters.status === 'active' : null, filters.product_type ?? null, filters.parents_only === 'true',
    filters.brand || null, filters.volume_ml ?? null, filters.stock_status ?? null,
    filters.mrp_min ?? null, filters.mrp_max ?? null,
  ];
  const sortExpr = SORT_COLUMNS[filters.sort ?? 'name'] ?? SORT_COLUMNS.name;
  const dir = filters.dir === 'desc' ? 'desc' : 'asc';
  const result = await pagedQuery({
    select: PRODUCT_SELECT,
    from: `${PRODUCT_FROM('$1')}
      where ($1::uuid[] is null or exists (select 1 from branch_inventory bi where bi.product_id = p.id and bi.branch_id = any($1)) or not exists (select 1 from branch_inventory bi2 where bi2.product_id = p.id))
        and ($2::text is null or p.name ilike '%' || $2 || '%' or p.sku ilike '%' || $2 || '%' or p.barcode = $2 or p.brand ilike '%' || $2 || '%')
        and ($3::uuid is null or p.category_id = $3)
        and ($4::boolean is null or p.is_active = $4)
        and ($5::text is null or p.product_type = $5)
        and (not $6::boolean or p.parent_id is null)
        and ($7::text is null or upper(p.brand) = upper($7))
        and ($8::int is null or p.volume_ml = $8)
        and ($9::text is null or coalesce(inv.stock_status, 'out') = $9)
        and ($10::decimal is null or p.mrp >= $10)
        and ($11::decimal is null or p.mrp <= $11)`,
    orderBy: `${sortExpr} ${dir}`,
    params,
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json({ ...result, data: redactCost(auth, result.data, COST_FIELDS) });
});

router.get('/brands', requireAnyPermission('products.view', 'inventory.view', 'sales.create', 'purchases.create'), async (_req, res) => {
  res.json({
    data: {
      brands: PRODUCT_BRANDS,
      bottle_sizes_ml: BOTTLE_SIZES_ML,
    },
  });
});

router.get('/summary', requireAnyPermission('products.view', 'inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, typeof req.query.branch_id === 'string' ? req.query.branch_id : undefined);
  const brandFilter = typeof req.query.brand === 'string' && req.query.brand.trim() ? req.query.brand.trim() : null;
  const totals = await queryOne(
    `select
        count(*)::int as total_products,
        count(distinct nullif(trim(p.brand), ''))::int as total_brands,
        coalesce(sum(inv.quantity), 0)::int as total_stock,
        count(*) filter (where coalesce(inv.stock_status, 'out') = 'low')::int as low_stock_products,
        count(*) filter (where coalesce(inv.stock_status, 'out') = 'out')::int as out_of_stock_products
       from products p
       left join lateral (
         select sum(bi.quantity) as quantity,
                case
                  when coalesce(sum(bi.quantity), 0) = 0 then 'out'
                  when bool_or(bi.quantity > 0 and bi.quantity <= bi.reorder_level) then 'low'
                  else 'in_stock'
                end as stock_status
           from branch_inventory bi
          where bi.product_id = p.id and ($1::uuid[] is null or bi.branch_id = any($1))
       ) inv on true
      where p.is_active
        and ($2::text is null or upper(p.brand) = upper($2))
        and ($1::uuid[] is null or exists (
              select 1 from branch_inventory bi where bi.product_id = p.id and bi.branch_id = any($1)))`,
    [branchIds, brandFilter],
  );
  res.json({
    data: {
      ...totals,
      catalogue_brands: PRODUCT_BRANDS,
      bottle_sizes_ml: BOTTLE_SIZES_ML,
    },
  });
});

/**
 * Point-of-sale lookup: active products in a branch catalogue with on-hand stock.
 * Matches barcode/SKU exactly or name/brand partially; includes sibling bottle sizes.
 */
router.get('/lookup', requireAnyPermission('sales.create', 'products.view', 'purchases.create', 'inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(z.object({
    branch_id: uuidParam,
    q: z.string().trim().max(100).default(''),
    include_unassigned: z.enum(['true', 'false']).optional(),
  }), req.query);
  assertBranchAccess(auth, filters.branch_id);
  const includeUnassigned = filters.include_unassigned === 'true';
  const rows = await query(
    `select p.id, p.name, p.brand, p.sku, p.barcode, p.volume_ml, p.unit, p.selling_price, p.mrp, p.cost_price,
            p.tax_rate, p.tax_inclusive, p.image_url, p.parent_id, coalesce(p.parent_id, p.id) as family_id,
            coalesce(bi.quantity, 0)::int as stock_quantity, coalesce(bi.reorder_level, 0)::int as reorder_level,
            (bi.id is not null and bi.is_active) as in_catalogue
       from products p
       left join branch_inventory bi on bi.product_id = p.id and bi.branch_id = $1
      where p.is_active
        and ($3::boolean or (bi.id is not null and bi.is_active))
        and ($2 = '' or p.barcode = $2 or upper(p.sku) = upper($2) or p.name ilike '%' || $2 || '%' or p.brand ilike '%' || $2 || '%')
      order by (p.barcode = $2 or upper(p.sku) = upper($2)) desc, p.name, p.volume_ml nulls first
      limit 30`,
    [filters.branch_id, filters.q, includeUnassigned],
  );
  res.json({ data: redactCost(auth, rows, COST_FIELDS) });
});

async function loadProduct(id: string, auth: AuthContext) {
  const branchIds = resolveBranchFilter(auth, undefined);
  const product = await queryOne(`select ${PRODUCT_SELECT} ${PRODUCT_FROM('$2')} where p.id = $1`, [id, branchIds]);
  if (!product) throw notFound('Product not found');
  const [variants, branches] = await Promise.all([
    query(
      `select id, name, sku, barcode, volume_ml, selling_price, mrp, cost_price, is_active
         from products
        where id <> $1 and coalesce(parent_id, id) = (select coalesce(parent_id, id) from products where id = $1)
        order by volume_ml nulls first, name`,
      [id],
    ),
    query(
      `select b.id as branch_id, b.name as branch_name, b.code as branch_code, bi.id as inventory_id,
              coalesce(bi.quantity, 0)::int as quantity, coalesce(bi.reorder_level, 0)::int as reorder_level,
              coalesce(bi.is_active, false) as is_active, bi.id is not null as assigned
         from branches b
         left join branch_inventory bi on bi.branch_id = b.id and bi.product_id = $1
        where ($2::uuid[] is null or b.id = any($2)) and (b.status = 'active' or bi.id is not null)
        order by b.name`,
      [id, branchIds],
    ),
  ]);
  const [visible] = redactCost(auth, [product as Record<string, unknown>], COST_FIELDS);
  return { ...visible, variants: redactCost(auth, variants as Array<Record<string, unknown>>, COST_FIELDS), branches };
}

router.get('/:id', requireAnyPermission('products.view', 'inventory.view'), async (req, res) => {
  const auth = getAuth(req);
  res.json({ data: await loadProduct(parse(uuidParam, req.params.id), auth) });
});

/** Branch-scoped staff may only edit products that are stocked exclusively in their branches. */
async function assertCanEditProduct(client: PoolClient, auth: AuthContext, productId: string) {
  if (auth.isCompanyWide) return;
  const outside = await queryOne<{ count: number }>(
    `select count(*)::int as count from branch_inventory where product_id = $1 and not (branch_id = any($2))`,
    [productId, auth.branches.map((b) => b.id)],
    client,
  );
  if (outside && outside.count > 0) {
    throw forbidden('This product is shared with other branches. Ask a company administrator to change it.');
  }
}

async function assignBranches(client: PoolClient, auth: AuthContext, productId: string, branchIds: string[], reorderLevel: number) {
  for (const branchId of branchIds) {
    assertBranchAccess(auth, branchId);
    await client.query(
      `insert into branch_inventory (branch_id, product_id, reorder_level, is_active) values ($1, $2, $3, true)
       on conflict (branch_id, product_id) do update set is_active = true`,
      [branchId, productId, reorderLevel],
    );
  }
}

async function insertProduct(client: PoolClient, req: Request, body: z.infer<typeof createSchema>) {
  const auth = getAuth(req);
  const row = await queryOne<{ id: string }>(
    `insert into products (name, brand, category_id, product_type, description, volume_ml, barcode, sku, cost_price,
                           selling_price, mrp, tax_rate, tax_inclusive, hsn_code, alcohol_percentage, country_of_origin,
                           vintage_year, unit, is_active, parent_id, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) returning id`,
    [
      body.name, body.brand ?? null, body.category_id ?? null, body.product_type, body.description ?? null,
      body.volume_ml ?? null, body.barcode ?? null, body.sku, body.cost_price, body.selling_price, body.mrp ?? null,
      body.tax_rate, body.tax_inclusive, body.hsn_code ?? null, body.alcohol_percentage ?? null,
      body.country_of_origin ?? null, body.vintage_year ?? null, body.unit, body.is_active, body.parent_id ?? null, auth.user.id,
    ],
    client,
  );
  if (!row) throw new Error('Product insert returned no row');
  return row.id;
}

router.post('/', requirePermission('products.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(createSchema, req.body);
  if (!auth.isCompanyWide && body.branch_ids.length === 0) {
    throw badRequest('Select at least one of your branches to stock this product', { branch_ids: 'Select at least one branch' });
  }
  let id: string;
  try {
    id = await withTransaction(async (client) => {
      if (body.parent_id) {
        const parent = await queryOne<{ parent_id: string | null }>(`select parent_id from products where id = $1`, [body.parent_id], client);
        if (!parent) throw badRequest('Parent product not found');
        if (parent.parent_id) body.parent_id = parent.parent_id;
      }
      await assertUniqueBrandSize(client, body.brand, body.volume_ml);
      const productId = await insertProduct(client, req, body);
      await assignBranches(client, auth, productId, body.branch_ids, body.reorder_level);
      if (body.opening_stock > 0 && body.branch_ids.length > 0) {
        await applyStockChanges(
          client,
          body.branch_ids.map((branchId) => ({
            branchId,
            productId,
            change: body.opening_stock,
            type: 'opening' as const,
            userId: auth.user.id,
            referenceType: 'product',
            referenceId: productId,
            notes: 'Opening stock on product create',
            unitCost: body.cost_price,
          })),
        );
      }
      await logActivity(req, {
        userId: auth.user.id, action: body.parent_id ? 'product.variant_created' : 'product.created', entityType: 'product',
        entityId: productId, details: { name: body.name, sku: body.sku, branches: body.branch_ids.length, opening_stock: body.opening_stock },
      }, client);
      return productId;
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      throw conflict('A product with this SKU, barcode, or brand + bottle size already exists.');
    }
    throw error;
  }
  res.status(201).json({ data: await loadProduct(id, auth) });
});

router.put('/:id', requirePermission('products.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(updateSchema, req.body);
  try {
    await withTransaction(async (client) => {
      const existing = await queryOne<{ selling_price: number; cost_price: number }>(
        `select selling_price, cost_price from products where id = $1 for update`, [id], client,
      );
      if (!existing) throw notFound('Product not found');
      // Users who cannot see cost never receive it, so they cannot change it either: keep the stored value.
      if (!canSeeCost(auth)) body.cost_price = existing.cost_price;
      await assertCanEditProduct(client, auth, id);
      await assertUniqueBrandSize(client, body.brand, body.volume_ml, id);
      await client.query(
        `update products set name=$2, brand=$3, category_id=$4, product_type=$5, description=$6, volume_ml=$7, barcode=$8,
                sku=$9, cost_price=$10, selling_price=$11, mrp=$12, tax_rate=$13, tax_inclusive=$14, hsn_code=$15,
                alcohol_percentage=$16, country_of_origin=$17, vintage_year=$18, unit=$19, is_active=$20
          where id = $1`,
        [
          id, body.name, body.brand ?? null, body.category_id ?? null, body.product_type, body.description ?? null,
          body.volume_ml ?? null, body.barcode ?? null, body.sku, body.cost_price, body.selling_price, body.mrp ?? null,
          body.tax_rate, body.tax_inclusive, body.hsn_code ?? null, body.alcohol_percentage ?? null,
          body.country_of_origin ?? null, body.vintage_year ?? null, body.unit, body.is_active,
        ],
      );
      await logActivity(req, {
        userId: auth.user.id, action: 'product.updated', entityType: 'product', entityId: id,
        details: {
          name: body.name,
          price_change: existing.selling_price !== body.selling_price ? { from: existing.selling_price, to: body.selling_price } : undefined,
          cost_change: existing.cost_price !== body.cost_price ? { from: existing.cost_price, to: body.cost_price } : undefined,
        },
      }, client);
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      throw conflict('A product with this SKU, barcode, or brand + bottle size already exists.');
    }
    throw error;
  }
  res.json({ data: await loadProduct(id, auth) });
});

router.patch('/:id/status', requirePermission('products.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { is_active } = parse(z.object({ is_active: z.boolean() }), req.body);
  await withTransaction(async (client) => {
    await assertCanEditProduct(client, auth, id);
    const row = await queryOne<{ name: string }>(`update products set is_active = $2 where id = $1 returning name`, [id, is_active], client);
    if (!row) throw notFound('Product not found');
    await logActivity(req, {
      userId: auth.user.id, action: is_active ? 'product.activated' : 'product.deactivated', entityType: 'product', entityId: id, details: row,
    }, client);
  });
  res.json({ data: { id, is_active } });
});

const assignmentSchema = z.object({
  assignments: z.array(z.object({
    branch_id: z.guid(),
    is_active: z.boolean(),
    reorder_level: z.coerce.number().int().min(0).max(1_000_000),
  })).max(500),
});

/** Adds the product to (or removes it from) branch catalogues. Stock history is never deleted. */
router.put('/:id/branches', requireAnyPermission('products.update', 'inventory.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { assignments } = parse(assignmentSchema, req.body);
  await withTransaction(async (client) => {
    const product = await queryOne<{ name: string }>(`select name from products where id = $1`, [id], client);
    if (!product) throw notFound('Product not found');
    for (const item of assignments) {
      assertBranchAccess(auth, item.branch_id);
      if (item.is_active) {
        await client.query(
          `insert into branch_inventory (branch_id, product_id, reorder_level, is_active) values ($1, $2, $3, true)
           on conflict (branch_id, product_id) do update set is_active = true, reorder_level = excluded.reorder_level`,
          [item.branch_id, id, item.reorder_level],
        );
      } else {
        await client.query(
          `update branch_inventory set is_active = false, reorder_level = $3 where branch_id = $1 and product_id = $2`,
          [item.branch_id, id, item.reorder_level],
        );
      }
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'product.branches_updated', entityType: 'product', entityId: id,
      details: { name: product.name, assignments },
    }, client);
  });
  res.json({ data: await loadProduct(id, auth) });
});

router.delete('/:id', requirePermission('products.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  try {
    await withTransaction(async (client) => {
      await assertCanEditProduct(client, auth, id);
      const history = await queryOne<{ count: number }>(
        `select (select count(*) from stock_movements where product_id = $1)
              + (select count(*) from sale_items where product_id = $1)
              + (select count(*) from purchase_items where product_id = $1) as count`,
        [id],
        client,
      );
      if (history && history.count > 0) {
        throw conflict('This product has sales, purchase or stock history. Deactivate it instead to keep those records.');
      }
      await client.query(`update products set parent_id = null where parent_id = $1`, [id]);
      await client.query(`delete from branch_inventory where product_id = $1`, [id]);
      const row = await queryOne<{ name: string; image_url: string | null }>(
        `delete from products where id = $1 returning name, image_url`, [id], client,
      );
      if (!row) throw notFound('Product not found');
      await logActivity(req, { userId: auth.user.id, action: 'product.deleted', entityType: 'product', entityId: id, details: { name: row.name } }, client);
      await removeImageByUrl(row.image_url).catch(() => undefined);
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23503') {
      throw conflict('This product is referenced by other records. Deactivate it instead.');
    }
    throw error;
  }
  res.json({ data: { id } });
});

router.post('/:id/image', requirePermission('products.update'), imageUpload.single('image'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  if (!req.file) throw badRequest('Choose an image to upload');
  const existing = await queryOne<{ image_url: string | null }>(`select image_url from products where id = $1`, [id]);
  if (!existing) throw notFound('Product not found');
  await withTransaction((client) => assertCanEditProduct(client, auth, id));
  const { url } = await uploadImage(`products/${id}`, req.file);
  await query(`update products set image_url = $2 where id = $1`, [id, url]);
  await removeImageByUrl(existing.image_url).catch(() => undefined);
  await logActivity(req, { userId: auth.user.id, action: 'product.image_updated', entityType: 'product', entityId: id });
  res.json({ data: { image_url: url } });
});

router.delete('/:id/image', requirePermission('products.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  await withTransaction((client) => assertCanEditProduct(client, auth, id));
  const existing = await queryOne<{ image_url: string | null }>(`update products p set image_url = null from products old
     where p.id = $1 and old.id = p.id returning old.image_url`, [id]);
  if (!existing) throw notFound('Product not found');
  await removeImageByUrl(existing.image_url).catch(() => undefined);
  await logActivity(req, { userId: auth.user.id, action: 'product.image_removed', entityType: 'product', entityId: id });
  res.json({ data: { image_url: null } });
});

export default router;
