-- Monthly packing material workbooks (Conti / PM multi-sheet Excel), one row per month key.
create table if not exists finance_packing_workbooks (
  workbook_key     text primary key,
  title            text,
  source_filename  text,
  sheets           jsonb not null,
  saved_at         timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists idx_finance_packing_workbooks_updated
  on finance_packing_workbooks (updated_at desc);

drop trigger if exists trg_finance_packing_workbooks_updated_at on finance_packing_workbooks;
create trigger trg_finance_packing_workbooks_updated_at
  before update on finance_packing_workbooks
  for each row execute function set_updated_at();