import { query, queryOne } from '../../../db/pool.js';
import { conflict, forbidden } from '../../../lib/errors.js';
import { BOTTLE_SIZES_ML, PRODUCT_BRANDS } from '../../../lib/productCatalog.js';
import { hasPermission } from '../../../services/access.service.js';
import { fail, markDuplicate, num, str, usable, type Importer, type WorkRow } from '../excel.importer-kit.js';

/**
 * Product catalogue (company-level master data). Mirrors POST /products: same columns and rules
 * (SKU/barcode format, cost price ≤ selling price ≤ MRP, catalogue brand needs one of the standard bottle sizes and
 * one product per brand + size). When a branch is chosen the product is added to that branch's
 * catalogue (no stock — use the stock importer). Existing SKUs are only updated with confirmation.
 */

const SKU = /^[A-Z0-9._-]{2,40}$/;
const BARCODE = /^[0-9A-Za-z-]{4,40}$/;

const PRODUCT_TYPE_OPTIONS: Record<string, string> = {
  spirits: 'spirits', spirit: 'spirits', whisky: 'spirits', whiskey: 'spirits', brandy: 'spirits', rum: 'spirits', vodka: 'spirits',
  gin: 'spirits', liquor: 'spirits', imfl: 'spirits', wine: 'wine', beer: 'beer', liqueur: 'liqueur', ready_to_drink: 'ready_to_drink',
  rtd: 'ready_to_drink', non_alcoholic: 'non_alcoholic', soft_drink: 'non_alcoholic', accessory: 'accessory', accessories: 'accessory', other: 'other',
};

/** Catalogue brands are compared case-insensitively and stored in their canonical spelling. */
const catalogueBrand = (brand: string | null) => (brand ? PRODUCT_BRANDS.find((b) => b === brand.trim().toUpperCase()) ?? null : null);

interface ExistingProduct {
  id: string; sku: string; barcode: string | null; brand: string | null; volume_ml: number | null; mrp: number | null; outside: number;
}

export const productsImporter: Importer = {
  type: 'products',
  label: 'Product catalogue',
  description: 'Products by SKU (company-wide catalogue). Choosing a branch also adds new products to that branch\'s catalogue; no stock is created. Existing SKUs are only updated with confirmation.',
  branchRequired: false,
  supportsUpdate: true,
  fields: [
    { key: 'sku', label: 'SKU', type: 'text', required: true, aliases: ['item code', 'product code', 'code'], maxLength: 40, help: '2-40 letters, digits, dots, dashes or underscores' },
    { key: 'barcode', label: 'Barcode', type: 'text', aliases: ['ean', 'upc'], maxLength: 40 },
    { key: 'name', label: 'Product name', type: 'text', required: true, aliases: ['product', 'item', 'item name', 'description name'], maxLength: 200 },
    { key: 'brand', label: 'Brand', type: 'text', aliases: ['make'], maxLength: 120 },
    { key: 'category', label: 'Category', type: 'text', aliases: ['category name', 'group'], maxLength: 120, help: 'Must match an existing product category' },
    { key: 'product_type', label: 'Product type', type: 'enum', aliases: ['type', 'liquor type'], options: PRODUCT_TYPE_OPTIONS, help: 'spirits (default), wine, beer, liqueur, ready_to_drink, non_alcoholic, accessory or other' },
    { key: 'unit', label: 'Unit', type: 'text', aliases: ['uom', 'unit of measure'], maxLength: 20, help: 'Defaults to bottle' },
    { key: 'volume_ml', label: 'Bottle size (ml)', type: 'integer', min: 1, max: 100_000, aliases: ['volume', 'size', 'ml', 'volume ml', 'bottle size'] },
    { key: 'alcohol_percentage', label: 'Alcohol %', type: 'number', min: 0, max: 100, aliases: ['abv', 'alcohol', 'strength'] },
    { key: 'cost_price', label: 'Cost price', type: 'number', required: true, min: 0, max: 99_999_999, aliases: ['cost', 'purchase price'] },
    { key: 'selling_price', label: 'Selling price', type: 'number', required: true, min: 0, max: 99_999_999, aliases: ['price', 'rate', 'sale price'] },
    { key: 'mrp', label: 'MRP', type: 'number', min: 0, max: 99_999_999, aliases: ['max retail price'] },
    { key: 'tax_rate', label: 'Tax rate %', type: 'number', min: 0, max: 100, aliases: ['tax', 'gst', 'gst %', 'tax %'], help: 'Defaults to 0' },
    { key: 'tax_inclusive', label: 'Tax inclusive', type: 'boolean', aliases: ['inclusive', 'price includes tax'], help: 'Yes (default) or No' },
    { key: 'hsn_code', label: 'HSN code', type: 'text', aliases: ['hsn', 'hsn/sac'], maxLength: 20 },
    { key: 'country_of_origin', label: 'Country of origin', type: 'text', aliases: ['country', 'origin'], maxLength: 80 },
    { key: 'vintage_year', label: 'Vintage year', type: 'integer', min: 1800, max: 2200, aliases: ['vintage'] },
    { key: 'reorder_level', label: 'Reorder level', type: 'integer', min: 0, max: 1_000_000, aliases: ['reorder', 'min stock'], help: 'Used for the selected branch catalogue (new products only)' },
    { key: 'is_active', label: 'Active', type: 'boolean', aliases: ['status', 'enabled'], help: 'Yes (default) or No' },
    { key: 'description', label: 'Description', type: 'text', aliases: ['details', 'notes'], maxLength: 2000 },
  ],
  async check(ctx, rows) {
    const skuSeen = new Map<string, number>();
    const barcodeSeen = new Map<string, number>();
    for (const row of rows) {
      const sku = str(row, 'sku')?.toUpperCase() ?? null;
      const barcode = str(row, 'barcode');
      const name = str(row, 'name');
      if (sku && !SKU.test(sku)) fail(row, `SKU "${sku}" may only contain 2-40 letters, digits, dots, dashes or underscores`);
      if (barcode && !BARCODE.test(barcode)) fail(row, `Barcode "${barcode}" may only contain 4-40 letters, digits or hyphens`);
      if (name && name.length < 2) fail(row, 'Product name must be at least 2 characters');
      if (name && !/\p{L}/u.test(name)) fail(row, 'Product name must contain letters');
      if (sku) {
        if (skuSeen.has(sku)) fail(row, `Same SKU as row ${skuSeen.get(sku)}`);
        else skuSeen.set(sku, row.rowNumber);
      }
      if (barcode) {
        if (barcodeSeen.has(barcode)) fail(row, `Same barcode as row ${barcodeSeen.get(barcode)}`);
        else barcodeSeen.set(barcode, row.rowNumber);
      }
      const brand = catalogueBrand(str(row, 'brand'));
      if (brand) row.values.brand = brand;
    }

    const categoryNames = [...new Set(rows.map((r) => str(r, 'category')?.toLowerCase()).filter(Boolean))] as string[];
    const [categories, existing] = await Promise.all([
      categoryNames.length
        ? query<{ id: string; name: string; is_active: boolean }>(`select id, lower(name) as name, is_active from product_categories where lower(name) = any($1)`, [categoryNames])
        : Promise.resolve([]),
      skuSeen.size || barcodeSeen.size
        ? query<ExistingProduct>(
          `select p.id, upper(p.sku) as sku, p.barcode, p.brand, p.volume_ml, p.mrp,
                  (select count(*)::int from branch_inventory bi where bi.product_id = p.id and not (bi.branch_id = any($3::uuid[]))) as outside
             from products p where upper(p.sku) = any($1) or p.barcode = any($2)`,
          [[...skuSeen.keys()], [...barcodeSeen.keys()], ctx.auth.branches.map((b) => b.id)],
        )
        : Promise.resolve([]),
    ]);

    // Brand + bottle size must stay unique for the predefined catalogue brands (file and database).
    const effective = (r: WorkRow) => {
      const current = existing.find((p) => p.sku === str(r, 'sku')?.toUpperCase());
      return { brand: catalogueBrand(str(r, 'brand') ?? current?.brand ?? null), volume: num(r, 'volume_ml') ?? current?.volume_ml ?? null };
    };
    const brandSizes = rows.filter(usable).map(effective).filter((e) => e.brand && e.volume != null).map((e) => `${e.brand}|${e.volume}`);
    const takenBrandSizes = brandSizes.length
      ? await query<{ id: string; sku: string; key: string }>(
        `select id, sku, upper(brand) || '|' || volume_ml as key from products
          where brand is not null and volume_ml is not null and upper(brand) || '|' || volume_ml = any($1)`,
        [[...new Set(brandSizes)]],
      )
      : [];
    const brandSizeSeen = new Map<string, number>();

    for (const row of rows) {
      const sku = str(row, 'sku')?.toUpperCase();
      const barcode = str(row, 'barcode');
      const categoryName = str(row, 'category');
      if (categoryName) {
        const category = categories.find((c) => c.name === categoryName.toLowerCase());
        if (!category) fail(row, `Category "${categoryName}" does not exist (create it under Products first)`);
        else if (!category.is_active) fail(row, `Category "${categoryName}" is inactive`);
        else row.meta.categoryId = category.id;
      }

      const bySku = sku ? existing.find((p) => p.sku === sku) : undefined;
      const byBarcode = barcode ? existing.find((p) => p.barcode === barcode) : undefined;
      if (byBarcode && byBarcode.id !== bySku?.id) {
        fail(row, `Barcode "${barcode}" already belongs to product ${byBarcode.sku}`);
        continue;
      }

      // Effective values after an update (empty optional cells keep the stored value).
      const brand = str(row, 'brand') ?? bySku?.brand ?? null;
      const volume = num(row, 'volume_ml') ?? bySku?.volume_ml ?? null;
      const mrp = num(row, 'mrp') ?? bySku?.mrp ?? null;
      const selling = num(row, 'selling_price');
      const cost = num(row, 'cost_price');
      if (selling != null && mrp != null && selling > mrp) fail(row, `Selling price ${selling} cannot exceed the MRP ${mrp}`);
      if (selling != null && cost != null && cost > selling) fail(row, `Cost price ${cost} cannot exceed the selling price ${selling}`);
      const canonical = catalogueBrand(brand);
      if (canonical) {
        if (volume == null) fail(row, `Bottle size is required for brand ${canonical}`);
        else if (!(BOTTLE_SIZES_ML as readonly number[]).includes(volume)) fail(row, `Bottle size for ${canonical} must be one of ${BOTTLE_SIZES_ML.join(', ')} ml`);
        else {
          const key = `${canonical}|${volume}`;
          const clash = takenBrandSizes.find((t) => t.key === key && t.id !== bySku?.id);
          if (clash) fail(row, `A product for ${canonical} – ${volume} ml already exists (${clash.sku})`);
          else if (brandSizeSeen.has(key)) fail(row, `Same brand and bottle size as row ${brandSizeSeen.get(key)}`);
          else brandSizeSeen.set(key, row.rowNumber);
        }
      }

      if (bySku) {
        row.meta.existingId = bySku.id;
        if (!ctx.auth.isCompanyWide && bySku.outside > 0) {
          row.meta.locked = true;
          markDuplicate(row, `Product ${bySku.sku} already exists and is shared with other branches; ask a company administrator to change it`);
        } else {
          markDuplicate(row, `Product ${bySku.sku} already exists; updating will replace its name, prices and the details given`);
        }
      }
    }
  },
  async run(client, ctx, rows, mode) {
    const row = rows[0]!;
    const existingId = row.meta.existingId as string | undefined;
    try {
      if (mode === 'update' && existingId) {
        if (!hasPermission(ctx.auth, 'products.update')) throw forbidden('Updating existing products needs the products.update permission');
        if (row.meta.locked) throw forbidden('This product is shared with other branches. Ask a company administrator to change it.');
        const updated = await queryOne<{ id: string }>(
          `update products set name = $2, brand = coalesce($3, brand), category_id = coalesce($4, category_id), product_type = coalesce($5, product_type),
                  description = coalesce($6, description), volume_ml = coalesce($7, volume_ml), barcode = coalesce($8, barcode),
                  cost_price = $9, selling_price = $10, mrp = coalesce($11, mrp), tax_rate = coalesce($12, tax_rate),
                  tax_inclusive = coalesce($13, tax_inclusive), hsn_code = coalesce($14, hsn_code), alcohol_percentage = coalesce($15, alcohol_percentage),
                  country_of_origin = coalesce($16, country_of_origin), vintage_year = coalesce($17, vintage_year), unit = coalesce($18, unit),
                  is_active = coalesce($19, is_active)
            where id = $1 returning id`,
          [existingId, str(row, 'name'), str(row, 'brand'), row.meta.categoryId ?? null, str(row, 'product_type'), str(row, 'description'),
            num(row, 'volume_ml'), str(row, 'barcode'), num(row, 'cost_price'), num(row, 'selling_price'), num(row, 'mrp'), num(row, 'tax_rate'),
            row.values.tax_inclusive ?? null, str(row, 'hsn_code'), num(row, 'alcohol_percentage'), str(row, 'country_of_origin'),
            num(row, 'vintage_year'), str(row, 'unit'), row.values.is_active ?? null],
          client,
        );
        if (!updated) throw conflict('The product was deleted after validation; re-validate the file');
        if (ctx.branchId) {
          await client.query(
            `insert into branch_inventory (branch_id, product_id, reorder_level, is_active) values ($1, $2, $3, true)
             on conflict (branch_id, product_id) do update set is_active = true`,
            [ctx.branchId, existingId, num(row, 'reorder_level') ?? 0],
          );
        }
        return { entityId: existingId, status: 'updated' };
      }

      const inserted = await queryOne<{ id: string }>(
        `insert into products (name, brand, category_id, product_type, description, volume_ml, barcode, sku, cost_price,
                               selling_price, mrp, tax_rate, tax_inclusive, hsn_code, alcohol_percentage, country_of_origin,
                               vintage_year, unit, is_active, parent_id, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,null,$20) returning id`,
        [str(row, 'name'), str(row, 'brand'), row.meta.categoryId ?? null, str(row, 'product_type') ?? 'spirits', str(row, 'description'),
          num(row, 'volume_ml'), str(row, 'barcode'), str(row, 'sku')!.toUpperCase(), num(row, 'cost_price'), num(row, 'selling_price'),
          num(row, 'mrp'), num(row, 'tax_rate') ?? 0, row.values.tax_inclusive ?? true, str(row, 'hsn_code'), num(row, 'alcohol_percentage'),
          str(row, 'country_of_origin'), num(row, 'vintage_year'), str(row, 'unit') ?? 'bottle', row.values.is_active ?? true, ctx.userId],
        client,
      );
      if (ctx.branchId) {
        await client.query(
          `insert into branch_inventory (branch_id, product_id, reorder_level, is_active) values ($1, $2, $3, true)
           on conflict (branch_id, product_id) do update set is_active = true`,
          [ctx.branchId, inserted!.id, num(row, 'reorder_level') ?? 0],
        );
      }
      return { entityId: inserted!.id, status: 'imported' };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw conflict('A product with this SKU, barcode, or brand + bottle size already exists; re-validate the file');
      throw error;
    }
  },
};
