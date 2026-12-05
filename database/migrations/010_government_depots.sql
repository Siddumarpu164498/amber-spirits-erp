-- Government depot market-share sheets for the Sales portal.

insert into permissions (code, module, action, description)
select m.module || '.' || a.action, m.module, a.action, initcap(a.action) || ' ' || m.label
from (values ('government', 'government depots')) as m(module, label)
cross join (values ('view'), ('create'), ('update'), ('delete')) as a(action)
on conflict (code) do nothing;

-- Super Admin / Admin already have all permissions via earlier grant; re-assert for safety.
insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code in ('super_admin', 'admin')
   and p.module = 'government'
on conflict do nothing;

-- Sales portal (cashier) + company ops that touch sales.
insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code in ('cashier', 'branch_manager')
   and p.code in ('government.view', 'government.create', 'government.update')
on conflict do nothing;

create table if not exists government_regions (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  sort_order  int not null default 0
);

create table if not exists government_depots (
  id          uuid primary key default gen_random_uuid(),
  region_id   uuid not null references government_regions(id) on delete restrict,
  name        text not null,
  code        text not null unique,
  sort_order  int not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
create index if not exists idx_government_depots_region on government_depots(region_id, sort_order);

create table if not exists government_brands (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  code        text not null unique,
  sort_order  int not null default 0,
  is_active   boolean not null default true
);

create table if not exists government_reports (
  id             uuid primary key default gen_random_uuid(),
  period_year    int not null check (period_year between 2000 and 2100),
  period_month   int not null check (period_month between 1 and 12),
  period_label   text not null,
  notes          text,
  created_by     uuid references users(id) on delete set null,
  updated_by     uuid references users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (period_year, period_month)
);

create table if not exists government_report_entries (
  report_id          uuid not null references government_reports(id) on delete cascade,
  depot_id           uuid not null references government_depots(id) on delete restrict,
  brand_id           uuid not null references government_brands(id) on delete restrict,
  quantity           numeric(14, 2) not null default 0 check (quantity >= 0),
  market_share_pct   numeric(8, 2) not null default 0 check (market_share_pct >= 0 and market_share_pct <= 100),
  updated_at         timestamptz not null default now(),
  primary key (report_id, depot_id, brand_id)
);
create index if not exists idx_government_entries_depot on government_report_entries(depot_id);

-- Regions
insert into government_regions (code, name, sort_order) values
  ('rayalaseema', 'Rayalaseema', 1),
  ('coastal', 'Coastal', 2)
on conflict (code) do nothing;

-- Brands (from government sheet)
insert into government_brands (name, code, sort_order) values
  ('Black & Gold', 'black_gold', 1),
  ('MHB', 'mhb', 2),
  ('French Quarters', 'french_quarters', 3),
  ('MC Brandy VSOP', 'mc_brandy_vsop', 4),
  ('MC Brandy', 'mc_brandy', 5),
  ('Florence', 'florence', 6)
on conflict (code) do nothing;

-- Depots
with r as (select id, code from government_regions)
insert into government_depots (region_id, name, code, sort_order)
select r.id, d.name, d.code, d.sort_order
from r
join (values
  ('rayalaseema', 'Anantapur', 'anantapur', 1),
  ('rayalaseema', 'Sri Satya Sai', 'sri_satya_sai', 2),
  ('rayalaseema', 'Chittoor-I', 'chittoor_1', 3),
  ('rayalaseema', 'Chittoor-II', 'chittoor_2', 4),
  ('rayalaseema', 'Chittoor-III', 'chittoor_3', 5),
  ('rayalaseema', 'Kadapa', 'kadapa', 6),
  ('rayalaseema', 'Proddatur', 'proddatur', 7),
  ('rayalaseema', 'Kurnool', 'kurnool', 8),
  ('rayalaseema', 'Nandyal', 'nandyal', 9),
  ('rayalaseema', 'Nellore', 'nellore', 10),
  ('rayalaseema', 'Nellore-II', 'nellore_2', 11),
  ('rayalaseema', 'Prakasam-I', 'prakasam_1', 12),
  ('rayalaseema', 'Prakasam-II', 'prakasam_2', 13),
  ('coastal', 'Guntur-I', 'guntur_1', 1),
  ('coastal', 'Guntur-II', 'guntur_2', 2),
  ('coastal', 'Guntur-III', 'guntur_3', 3),
  ('coastal', 'Vijayawada-I', 'vijayawada_1', 4),
  ('coastal', 'Vijayawada-II', 'vijayawada_2', 5),
  ('coastal', 'Vijayawada-III', 'vijayawada_3', 6),
  ('coastal', 'West Godavari-I', 'west_godavari_1', 7),
  ('coastal', 'West Godavari-II', 'west_godavari_2', 8),
  ('coastal', 'Bhimavaram', 'bhimavaram', 9),
  ('coastal', 'East Godavari-I', 'east_godavari_1', 10),
  ('coastal', 'East Godavari-II', 'east_godavari_2', 11),
  ('coastal', 'East Godavari-III', 'east_godavari_3', 12),
  ('coastal', 'Vizag-I', 'vizag_1', 13),
  ('coastal', 'Vizag-II', 'vizag_2', 14),
  ('coastal', 'Vizag-III', 'vizag_3', 15),
  ('coastal', 'Vizianagaram', 'vizianagaram', 16),
  ('coastal', 'Srikakulam', 'srikakulam', 17),
  ('coastal', 'Tekkali', 'tekkali', 18)
) as d(region_code, name, code, sort_order) on d.region_code = r.code
on conflict (code) do nothing;
