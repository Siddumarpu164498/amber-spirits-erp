-- 013_government_depots_and_spreadsheet.sql
-- Completes Government Reports (period_day, category, is_active) and Spreadsheet Workbench Engine.

-- 1. Ensure government_regions has is_active
alter table government_regions add column if not exists is_active boolean not null default true;

-- 2. Ensure government_reports has period_day and proper uniqueness
alter table government_reports add column if not exists period_day int not null default 1 check (period_day between 1 and 31);

-- Drop older (period_year, period_month) unique constraint if present
alter table government_reports drop constraint if exists government_reports_period_year_period_month_key;

-- Add (period_year, period_month, period_day) unique constraint
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'uq_gov_reports_ymd'
  ) then
    alter table government_reports add constraint uq_gov_reports_ymd unique (period_year, period_month, period_day);
  end if;
end $$;

-- 3. Ensure government_brands has category
alter table government_brands add column if not exists category text not null default 'Y';

-- Update categories for original sheet brands
update government_brands set category = 'Y'
 where code in (
   'black_gold',
   'mc_brandy_vsop',
   'mc_brandy',
   'florence'
 );

update government_brands set category = 'W'
 where code in ('mhb', 'french_quarters');

-- Seed additional brandy lineup
insert into government_brands (name, code, category, sort_order, is_active) values
  ('Celebrity Brandy', 'celebrity_brandy', 'Y', 7, true),
  ('Brandy 99', 'brandy_99', 'Y', 8, true),
  ('Bangalore Brandy', 'bangalore_brandy', 'Y', 9, true),
  ('Kyron Rare Brandy', 'kyron_rare_brandy', 'Y', 10, true),
  ('Old Club VSOP Brandy', 'old_club_vsop_brandy', 'Y', 11, true),
  ('Original Choice Classic VSOP Brandy', 'original_choice_classic_vsop_brandy', 'Y', 12, true)
on conflict (code) do update set
  category = excluded.category,
  name = excluded.name,
  sort_order = excluded.sort_order,
  is_active = true;

-- Ensure seeded regions are active
update government_regions set is_active = true;

-- 4. Depot Outlet Rows table
create table if not exists depot_outlet_rows (
  id uuid primary key default gen_random_uuid(),
  depot_code text not null,
  retailer_type text,
  outlet_code text not null,
  icdc_date date,
  product_code text,
  product_name text,
  brand_name text,
  category text,
  unit_per_case numeric(14, 2),
  size text,
  cases numeric(14, 2) not null default 0,
  bottles numeric(14, 2) not null default 0,
  mrp numeric(14, 2),
  value numeric(14, 2),
  row_fingerprint text,
  imported_at timestamptz not null default now(),
  imported_by uuid references users(id) on delete set null
);

alter table depot_outlet_rows add column if not exists brand_name text;
alter table depot_outlet_rows add column if not exists category text;

create index if not exists idx_depot_outlet_depot on depot_outlet_rows(depot_code);
create index if not exists idx_depot_outlet_outlet on depot_outlet_rows(outlet_code);
create index if not exists idx_depot_outlet_product on depot_outlet_rows(product_code);
create index if not exists idx_depot_outlet_icdc on depot_outlet_rows(icdc_date);
create index if not exists idx_depot_outlet_name on depot_outlet_rows(product_name);
create index if not exists idx_depot_outlet_imported on depot_outlet_rows(imported_at);
create index if not exists idx_depot_outlet_fp on depot_outlet_rows(row_fingerprint);

-- 5. Spreadsheets tables
create table if not exists spreadsheets (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'custom',
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references users(id) on delete set null
);

create index if not exists idx_spreadsheets_sort on spreadsheets(sort_order, name);

create table if not exists spreadsheet_columns (
  id uuid primary key default gen_random_uuid(),
  spreadsheet_id uuid not null references spreadsheets(id) on delete cascade,
  col_key text not null,
  label text not null,
  data_type text not null default 'text',
  position int not null default 0,
  width_px int not null default 140,
  indexed boolean not null default false,
  native_field text,
  role text,
  required boolean not null default false,
  created_at timestamptz not null default now(),
  unique (spreadsheet_id, col_key)
);

create index if not exists idx_spreadsheet_col_pos on spreadsheet_columns(spreadsheet_id, position);

create table if not exists spreadsheet_rows (
  id uuid primary key default gen_random_uuid(),
  spreadsheet_id uuid not null references spreadsheets(id) on delete cascade,
  row_ord bigint not null,
  cells jsonb not null default '{}'::jsonb,
  row_fingerprint text,
  updated_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (spreadsheet_id, row_ord),
  unique (spreadsheet_id, row_fingerprint)
);

create index if not exists idx_spreadsheet_rows_sheet on spreadsheet_rows(spreadsheet_id, created_at);

create table if not exists spreadsheet_index_values (
  row_id uuid not null references spreadsheet_rows(id) on delete cascade,
  column_id uuid not null references spreadsheet_columns(id) on delete cascade,
  v_text text,
  v_num numeric(18, 4),
  v_date date,
  primary key (row_id, column_id)
);

create index if not exists idx_siv_col_text on spreadsheet_index_values(column_id, v_text);
create index if not exists idx_siv_col_num on spreadsheet_index_values(column_id, v_num);
create index if not exists idx_siv_col_date on spreadsheet_index_values(column_id, v_date);

-- 6. Depot Outlet Import Jobs
create table if not exists depot_outlet_import_jobs (
  id uuid primary key default gen_random_uuid(),
  spreadsheet_id uuid references spreadsheets(id) on delete set null,
  file_name text not null,
  file_format text,
  file_path text not null,
  file_hash text not null,
  file_size bigint not null default 0,
  sheet_name text,
  status text not null default 'uploaded',
  column_mapping jsonb,
  duplicate_policy text not null default 'skip',
  batch_size int not null default 5000,
  sync_products boolean not null default true,
  force_reimport boolean not null default false,
  total_rows int not null default 0,
  processed_rows int not null default 0,
  resume_from_row int not null default 0,
  success_rows int not null default 0,
  duplicate_rows int not null default 0,
  failed_rows int not null default 0,
  products_created int not null default 0,
  products_skipped int not null default 0,
  mrp_near_pct numeric(5, 2),
  preview_headers jsonb,
  preview_rows jsonb,
  error_message text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);

alter table depot_outlet_import_jobs add column if not exists file_format text;
alter table depot_outlet_import_jobs add column if not exists batch_size int not null default 5000;
alter table depot_outlet_import_jobs add column if not exists resume_from_row int not null default 0;
alter table depot_outlet_import_jobs add column if not exists mrp_near_pct numeric(5, 2);

create index if not exists idx_doi_jobs_status on depot_outlet_import_jobs(status, created_at);
create index if not exists idx_doi_jobs_hash on depot_outlet_import_jobs(file_hash, status);

create table if not exists depot_outlet_import_errors (
  id bigserial primary key,
  job_id uuid not null references depot_outlet_import_jobs(id) on delete cascade,
  excel_row int not null,
  error_reason text not null,
  raw_json jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_doi_err_job on depot_outlet_import_errors(job_id, excel_row);

-- 7. Permissions for Depot Outlet & Spreadsheets
insert into permissions (id, code, module, action, description) values
  ('22222222-2222-2222-2222-000000000201', 'depot_outlet.view', 'depot_outlet', 'view', 'View depot wise outlet sheet'),
  ('22222222-2222-2222-2222-000000000202', 'depot_outlet.create', 'depot_outlet', 'create', 'Upload depot wise outlet Excel'),
  ('22222222-2222-2222-2222-000000000203', 'depot_outlet.update', 'depot_outlet', 'update', 'Update depot wise outlet rows'),
  ('22222222-2222-2222-2222-000000000204', 'depot_outlet.delete', 'depot_outlet', 'delete', 'Clear depot wise outlet rows')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  join permissions p on p.module = 'depot_outlet'
 where r.code in ('super_admin', 'admin', 'cashier', 'branch_manager', 'accountant')
on conflict do nothing;

-- 8. Seed Fixed Competitors Offtake Sheet and Columns
insert into spreadsheets (id, name, kind, sort_order)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'Competitors Offtake', 'competitors', 0)
on conflict (id) do update set name = excluded.name;

insert into spreadsheet_columns (id, spreadsheet_id, col_key, label, data_type, position, width_px, indexed, native_field, role, required)
values
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb0001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'depot_code', 'Depot Code', 'text', 0, 110, true, 'depot_code', null, true),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb0002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'retailer_type', 'Retailer Type', 'text', 1, 120, false, 'retailer_type', null, false),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb0003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'outlet_code', 'Outlet Code', 'text', 2, 120, true, 'outlet_code', null, true),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb0004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'icdc_date', 'ICDC Date', 'date', 3, 110, false, 'icdc_date', null, false),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb0005', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'product_code', 'Product Code', 'text', 4, 130, true, 'product_code', null, false),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb0006', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'product_name', 'Product Name', 'text', 5, 220, true, 'product_name', null, false),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb0009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'unit_per_case', 'Unit Per Case', 'number', 6, 110, false, 'unit_per_case', null, false),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb0010', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'size', 'Size', 'text', 7, 80, false, 'size', null, false),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb0011', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'cases', 'Cases', 'number', 8, 90, false, 'cases', null, false),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb0012', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'bottles', 'Bottle', 'number', 9, 90, false, 'bottles', null, false),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb0013', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'mrp', 'MRP', 'number', 10, 100, true, 'mrp', 'mrp', false),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbb0014', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001', 'value', 'Value', 'number', 11, 110, false, 'value', null, false)
on conflict (id) do update set
  label = excluded.label,
  position = excluded.position,
  width_px = excluded.width_px,
  indexed = excluded.indexed;
