-- Sales portal "Units" production sheets (Ongole / Chebrole / Vijayawada).

insert into permissions (code, module, action, description)
select m.module || '.' || a.action, m.module, a.action, initcap(a.action) || ' ' || m.label
from (values ('units', 'units production')) as m(module, label)
cross join (values ('view'), ('create'), ('update'), ('delete')) as a(action)
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code in ('super_admin', 'admin')
   and p.module = 'units'
on conflict do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code in ('cashier', 'branch_manager', 'stock_manager')
   and p.code in ('units.view', 'units.create', 'units.update')
on conflict do nothing;

create table if not exists units_branches (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  code        text not null unique,
  sort_order  int not null default 0,
  is_active   boolean not null default true
);

create table if not exists units_brands (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  short_code    text not null unique,
  sort_order    int not null default 0,
  is_active     boolean not null default true
);

create table if not exists units_sizes (
  code         text primary key,
  name         text not null,
  volume_ml    int not null,
  sort_order   int not null default 0
);

create table if not exists units_reports (
  id             uuid primary key default gen_random_uuid(),
  branch_id      uuid not null references units_branches(id) on delete restrict,
  report_date    date not null,
  notes          text,
  created_by     uuid references users(id) on delete set null,
  updated_by     uuid references users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (branch_id, report_date)
);

create table if not exists units_report_entries (
  report_id        uuid not null references units_reports(id) on delete cascade,
  brand_id         uuid not null references units_brands(id) on delete restrict,
  size_code        text not null references units_sizes(code) on delete restrict,
  ob_cases         numeric(14, 2) not null default 0 check (ob_cases >= 0),
  day_production   numeric(14, 2) not null default 0 check (day_production >= 0),
  day_dispatches   numeric(14, 2) not null default 0 check (day_dispatches >= 0),
  updated_at       timestamptz not null default now(),
  primary key (report_id, brand_id, size_code)
);

insert into units_branches (name, code, sort_order) values
  ('Ongole', 'ongole', 1),
  ('Chebrole', 'chebrole', 2),
  ('Vijayawada', 'vijayawada', 3)
on conflict (code) do nothing;

insert into units_brands (name, short_code, sort_order) values
  ('Hyderabad Blue Superior', 'HBSW', 1),
  ('Ocean Blue', 'AHW', 2),
  ('Golden Harvest', 'GHB', 3),
  ('Heritage Reserve', 'HHB', 4),
  ('Old Barrel Premium', 'OBPW', 5),
  ('Black & Gold', 'BANDG', 6)
on conflict (short_code) do nothing;

insert into units_sizes (code, name, volume_ml, sort_order) values
  ('Q', 'Quart', 750, 1),
  ('P', 'Pint', 375, 2),
  ('N', 'Nip', 180, 3),
  ('D', 'Dram', 90, 4)
on conflict (code) do nothing;
