-- Packing Materials (Conti): stock in cases, remarks, production/dispatch, original workbook.

alter table finance_packing_import_batches
  add column if not exists source_workbook bytea;

alter table finance_packing_conti_lines
  add column if not exists stock_in_cases numeric(18, 4);

alter table finance_packing_conti_lines
  add column if not exists remarks text;

alter table finance_packing_conti_lines
  add column if not exists excel_row_number int;

create table if not exists finance_packing_production_entries (
  id                uuid primary key default gen_random_uuid(),
  batch_id          uuid not null references finance_packing_import_batches(id) on delete restrict,
  reporting_year    int not null,
  reporting_month   int not null,
  sheet_name        text not null,
  brand_name        text not null,
  opening_balance   numeric(18, 4),
  production_qty    numeric(18, 4),
  despatch_qty      numeric(18, 4),
  closing_balance   numeric(18, 4),
  excel_row_number  int,
  excel_formulas    jsonb not null default '{}'::jsonb,
  validation_issues jsonb not null default '[]'::jsonb,
  is_current        boolean not null default true,
  updated_by        uuid references users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists idx_packing_production_period
  on finance_packing_production_entries (reporting_year, reporting_month, is_current);

drop trigger if exists trg_finance_packing_production_entries_updated_at on finance_packing_production_entries;
create trigger trg_finance_packing_production_entries_updated_at
  before update on finance_packing_production_entries
  for each row execute function set_updated_at();