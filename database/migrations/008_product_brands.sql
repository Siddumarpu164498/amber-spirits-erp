-- Amber Spirits predefined brands × bottle sizes, catalogue filters, stock portal delete grant.

-- Helpful indexes for Product Management filters.
create index if not exists idx_products_brand_lower on products (lower(brand));
create index if not exists idx_products_volume_ml on products (volume_ml);

-- One SKU per brand + bottle size for the predefined catalogue brands.
create unique index if not exists uq_products_brand_volume
  on products (upper(brand), volume_ml)
  where brand is not null
    and volume_ml is not null
    and upper(brand) in ('HBSW', 'AHW', 'GHB', 'HHB', 'OBPW', 'B AND G');

-- Stock portal users can delete unused catalogue products (history still blocks delete).
insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code = 'stock_manager'
   and p.code = 'products.delete'
on conflict do nothing;

-- Ensure a stable Spirits category for seeded bottles.
insert into product_categories (name, description, is_active)
select 'Spirits', 'Amber Spirits brand bottles', true
 where not exists (
   select 1 from product_categories where lower(name) = 'spirits'
 );

-- Seed 6 brands × 5 bottle sizes (idempotent on SKU).
with brands(brand) as (
  values ('HBSW'), ('AHW'), ('GHB'), ('HHB'), ('OBPW'), ('B AND G')
),
sizes(volume_ml) as (
  values (1000), (750), (375), (180), (90)
),
spirits_cat as (
  select id from product_categories where lower(name) = 'spirits' order by created_at limit 1
),
catalogue as (
  select
    b.brand,
    s.volume_ml,
    b.brand || ' – ' || s.volume_ml || ' ML' as name,
    upper(regexp_replace(b.brand, '[^A-Za-z0-9]+', '-', 'g')) || '-' || s.volume_ml as sku
  from brands b
  cross join sizes s
)
insert into products (
  name, brand, category_id, product_type, volume_ml, sku,
  cost_price, selling_price, tax_rate, tax_inclusive, unit, is_active
)
select
  c.name,
  c.brand,
  sc.id,
  'spirits',
  c.volume_ml,
  c.sku,
  0,
  0,
  18,
  true,
  'bottle',
  true
from catalogue c
cross join spirits_cat sc
where not exists (
  select 1 from products p where upper(p.sku) = upper(c.sku)
);

-- Stock every Amber Spirits brand bottle at all active branches (qty stays 0 until opening/purchase).
insert into branch_inventory (branch_id, product_id, reorder_level, is_active, quantity)
select b.id, p.id, 5, true, 0
  from products p
  cross join branches b
 where upper(p.brand) in ('HBSW', 'AHW', 'GHB', 'HHB', 'OBPW', 'B AND G')
   and p.volume_ml is not null
   and b.status = 'active'
on conflict (branch_id, product_id) do update set is_active = true;
