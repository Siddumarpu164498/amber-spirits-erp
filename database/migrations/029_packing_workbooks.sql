-- Packing material workbooks (Finance → Packing material statements). The API and screen shipped in
-- PR #16 without the table, so saving a workbook failed in production. One row per workbook key
-- (e.g. finance-packing-2026-12-empty); sheets holds the edited grid as JSON.
create table if not exists finance_packing_workbooks (
  workbook_key     text primary key check (workbook_key ~ '^[A-Za-z0-9_-]+$'),
  title            text,
  source_filename  text,
  sheets           jsonb not null,
  saved_at         timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
