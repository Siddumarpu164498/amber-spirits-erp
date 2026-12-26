-- Finance → Stock Working: three independent Excel-backed registers.
--   finance_rpm_conti_records          Raw & Packing Material Report (Conti)
--   finance_rpm_sspl_records           Raw & Packing Material Report (SSPL)
--   finance_ap_stock_working_records   AP STOCK WORKING
-- Every upload is logged in finance_stock_working_imports (original file kept in stored_files).

insert into permissions (code, module, action, description)
select m.module || '.' || a.action, m.module, a.action, initcap(a.action) || ' ' || m.label
from (values ('stock_working', 'stock working registers')) as m(module, label)
cross join (values ('view'), ('create'), ('update'), ('delete')) as a(action)
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r cross join permissions p
 where r.code in ('super_admin', 'admin', 'accountant') and p.module = 'stock_working'
on conflict do nothing;

create table if not exists finance_stock_working_imports (
  id                 uuid primary key default gen_random_uuid(),
  report_key         text not null check (report_key in ('conti', 'sspl', 'ap')),
  original_filename  text not null,
  file_size_bytes    bigint not null default 0,
  file_sha256        text not null,
  file_object_path   text,
  status             text not null default 'preview' check (status in ('preview', 'committed', 'cancelled')),
  import_mode        text check (import_mode is null or import_mode in ('append', 'update', 'replace')),
  sheet_summary      jsonb not null default '[]'::jsonb,
  column_mapping     jsonb,
  inserted_count     int not null default 0,
  updated_count      int not null default 0,
  duplicate_count    int not null default 0,
  invalid_count      int not null default 0,
  replaced_count     int not null default 0,
  uploaded_by        uuid references users(id) on delete set null,
  uploaded_at        timestamptz not null default now(),
  committed_at       timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists idx_sw_imports_report on finance_stock_working_imports (report_key, uploaded_at desc);
create index if not exists idx_sw_imports_hash on finance_stock_working_imports (report_key, file_sha256) where status = 'committed';

-- ---------------------------------------------------------------------------
-- Raw & Packing Material Report (Conti)
-- ---------------------------------------------------------------------------
create table if not exists finance_rpm_conti_records (
  id               uuid primary key default gen_random_uuid(),
  row_order        bigint not null default 0,
  s_no             int,
  entry_date       date,
  invoice_no       text,
  party_name       text,
  brand            text,
  qty              numeric(18, 3),
  rate             numeric(18, 4),
  value            numeric(18, 2),
  transporter      text,
  extra            jsonb not null default '{}'::jsonb,
  source           text not null default 'manual' check (source in ('upload', 'manual')),
  import_id        uuid references finance_stock_working_imports(id) on delete set null,
  source_filename  text,
  source_sheet     text,
  source_row       int,
  fingerprint      text not null,
  created_by       uuid references users(id) on delete set null,
  updated_by       uuid references users(id) on delete set null,
  deleted_by       uuid references users(id) on delete set null,
  deleted_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists idx_rpm_conti_order on finance_rpm_conti_records (row_order) where deleted_at is null;
create index if not exists idx_rpm_conti_date on finance_rpm_conti_records (entry_date) where deleted_at is null;
create index if not exists idx_rpm_conti_party on finance_rpm_conti_records (lower(party_name)) where deleted_at is null;
create index if not exists idx_rpm_conti_brand on finance_rpm_conti_records (lower(brand)) where deleted_at is null;
create index if not exists idx_rpm_conti_fingerprint on finance_rpm_conti_records (fingerprint) where deleted_at is null;
create index if not exists idx_rpm_conti_import on finance_rpm_conti_records (import_id);

-- ---------------------------------------------------------------------------
-- Raw & Packing Material Report (SSPL)
-- ---------------------------------------------------------------------------
create table if not exists finance_rpm_sspl_records (
  id               uuid primary key default gen_random_uuid(),
  row_order        bigint not null default 0,
  s_no             int,
  entry_date       date,
  invoice_no       text,
  party_name       text,
  brand            text,
  qty              numeric(18, 3),
  rate             numeric(18, 4),
  value            numeric(18, 2),
  transporter      text,
  extra            jsonb not null default '{}'::jsonb,
  source           text not null default 'manual' check (source in ('upload', 'manual')),
  import_id        uuid references finance_stock_working_imports(id) on delete set null,
  source_filename  text,
  source_sheet     text,
  source_row       int,
  fingerprint      text not null,
  created_by       uuid references users(id) on delete set null,
  updated_by       uuid references users(id) on delete set null,
  deleted_by       uuid references users(id) on delete set null,
  deleted_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists idx_rpm_sspl_order on finance_rpm_sspl_records (row_order) where deleted_at is null;
create index if not exists idx_rpm_sspl_date on finance_rpm_sspl_records (entry_date) where deleted_at is null;
create index if not exists idx_rpm_sspl_party on finance_rpm_sspl_records (lower(party_name)) where deleted_at is null;
create index if not exists idx_rpm_sspl_brand on finance_rpm_sspl_records (lower(brand)) where deleted_at is null;
create index if not exists idx_rpm_sspl_fingerprint on finance_rpm_sspl_records (fingerprint) where deleted_at is null;
create index if not exists idx_rpm_sspl_import on finance_rpm_sspl_records (import_id);

-- ---------------------------------------------------------------------------
-- AP STOCK WORKING (monthly stock statements per unit: SSPL, VSK, TS, Conti …)
-- ---------------------------------------------------------------------------
create table if not exists finance_ap_stock_working_records (
  id                uuid primary key default gen_random_uuid(),
  row_order         bigint not null default 0,
  s_no              int,
  sheet_name        text,
  statement_date    date,
  brand             text,
  size              text,
  item_description  text,
  uom               text,
  opening_balance   numeric(18, 3),
  receipts          numeric(18, 3),
  total_qty         numeric(18, 3),
  production_cases  numeric(18, 3),
  consumption       numeric(18, 3),
  b_transfer        numeric(18, 3),
  wastage           numeric(18, 3),
  wastage_pct       numeric(12, 4),
  closing_stock     numeric(18, 3),
  rate              numeric(18, 4),
  stock_value       numeric(18, 2),
  basic_rate        numeric(18, 4),
  gst_rate          numeric(18, 4),
  freight_rate      numeric(18, 4),
  gross_rate        numeric(18, 4),
  extra             jsonb not null default '{}'::jsonb,
  source            text not null default 'manual' check (source in ('upload', 'manual')),
  import_id         uuid references finance_stock_working_imports(id) on delete set null,
  source_filename   text,
  source_sheet      text,
  source_row        int,
  fingerprint       text not null,
  created_by        uuid references users(id) on delete set null,
  updated_by        uuid references users(id) on delete set null,
  deleted_by        uuid references users(id) on delete set null,
  deleted_at        timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists idx_ap_sw_order on finance_ap_stock_working_records (row_order) where deleted_at is null;
create index if not exists idx_ap_sw_date on finance_ap_stock_working_records (statement_date) where deleted_at is null;
create index if not exists idx_ap_sw_sheet on finance_ap_stock_working_records (lower(sheet_name)) where deleted_at is null;
create index if not exists idx_ap_sw_brand on finance_ap_stock_working_records (lower(brand)) where deleted_at is null;
create index if not exists idx_ap_sw_fingerprint on finance_ap_stock_working_records (fingerprint) where deleted_at is null;
create index if not exists idx_ap_sw_import on finance_ap_stock_working_records (import_id);

drop trigger if exists trg_finance_stock_working_imports_updated_at on finance_stock_working_imports;
create trigger trg_finance_stock_working_imports_updated_at
  before update on finance_stock_working_imports
  for each row execute function set_updated_at();

drop trigger if exists trg_finance_rpm_conti_records_updated_at on finance_rpm_conti_records;
create trigger trg_finance_rpm_conti_records_updated_at
  before update on finance_rpm_conti_records
  for each row execute function set_updated_at();

drop trigger if exists trg_finance_rpm_sspl_records_updated_at on finance_rpm_sspl_records;
create trigger trg_finance_rpm_sspl_records_updated_at
  before update on finance_rpm_sspl_records
  for each row execute function set_updated_at();

drop trigger if exists trg_finance_ap_stock_working_records_updated_at on finance_ap_stock_working_records;
create trigger trg_finance_ap_stock_working_records_updated_at
  before update on finance_ap_stock_working_records
  for each row execute function set_updated_at();
