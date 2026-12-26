-- Conti Raw & Packing Material Report: relational imports (PostgreSQL; production uses DATABASE_URL).
-- Backup: pg_dump your database before applying in production.

-- Finance portal users may import and maintain Conti packing lines.
insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r
 join permissions p on p.code in ('materials.import', 'materials.update')
 where r.code = 'accountant'
   and not exists (
     select 1 from role_permissions rp where rp.role_id = r.id and rp.permission_id = p.id
   );

create table if not exists finance_packing_import_batches (
  id                   uuid primary key default gen_random_uuid(),
  original_filename    text not null,
  file_size_bytes      bigint,
  uploaded_by          uuid references users(id) on delete set null,
  uploaded_at          timestamptz not null default now(),
  status               text not null default 'preview'
    check (status in ('preview', 'committed', 'failed', 'cancelled')),
  duplicate_policy     text
    check (duplicate_policy is null or duplicate_policy in ('skip', 'update', 'new_version')),
  replaces_batch_id    uuid references finance_packing_import_batches(id) on delete set null,
  worksheet_count      int not null default 0,
  valid_sheet_count    int not null default 0,
  record_count         int not null default 0,
  brand_count          int not null default 0,
  item_count           int not null default 0,
  validation_summary   jsonb not null default '{}'::jsonb,
  preview_payload      jsonb,
  error_message        text,
  committed_at         timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists idx_packing_import_batches_status on finance_packing_import_batches (status, uploaded_at desc);
create index if not exists idx_packing_import_batches_user on finance_packing_import_batches (uploaded_by, uploaded_at desc);

create table if not exists finance_packing_conti_lines (
  id                   uuid primary key default gen_random_uuid(),
  batch_id             uuid not null references finance_packing_import_batches(id) on delete restrict,
  reporting_year       int not null check (reporting_year between 2000 and 2100),
  reporting_month      int not null check (reporting_month between 1 and 12),
  sheet_name           text not null,
  brand_name           text not null default '',
  item_name            text not null,
  opening_balance      numeric(18, 4),
  receipts             numeric(18, 4),
  production_cases     numeric(18, 4),
  consumption          numeric(18, 4),
  wastage              numeric(18, 4),
  wastage_pct          numeric(12, 6),
  other_unit           numeric(18, 4),
  total_utilized       numeric(18, 4),
  closing_balance      numeric(18, 4),
  excel_formulas       jsonb not null default '{}'::jsonb,
  value_sources        jsonb not null default '{}'::jsonb,
  validation_issues    jsonb not null default '[]'::jsonb,
  row_ord              int not null default 0,
  is_current           boolean not null default true,
  superseded_at        timestamptz,
  updated_by           uuid references users(id) on delete set null,
  deleted_at           timestamptz,
  deleted_by           uuid references users(id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists idx_packing_conti_lines_period on finance_packing_conti_lines (reporting_year, reporting_month, is_current);
create index if not exists idx_packing_conti_lines_brand on finance_packing_conti_lines (lower(brand_name)) where is_current and deleted_at is null;
create index if not exists idx_packing_conti_lines_item on finance_packing_conti_lines (lower(item_name)) where is_current and deleted_at is null;
create index if not exists idx_packing_conti_lines_batch on finance_packing_conti_lines (batch_id);

create unique index if not exists uq_packing_conti_line_current
  on finance_packing_conti_lines (reporting_year, reporting_month, lower(brand_name), lower(item_name))
  where is_current = true and deleted_at is null;

drop trigger if exists trg_finance_packing_import_batches_updated_at on finance_packing_import_batches;
create trigger trg_finance_packing_import_batches_updated_at
  before update on finance_packing_import_batches
  for each row execute function set_updated_at();

drop trigger if exists trg_finance_packing_conti_lines_updated_at on finance_packing_conti_lines;
create trigger trg_finance_packing_conti_lines_updated_at
  before update on finance_packing_conti_lines
  for each row execute function set_updated_at();