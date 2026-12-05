-- Columns previously added ad hoc by the embedded-database setup script.
-- Idempotent so it is safe on databases that already have them.
alter table depot_outlet_rows add column if not exists brand_name text;
alter table depot_outlet_rows add column if not exists category text;
alter table depot_outlet_import_jobs add column if not exists file_format text;
alter table depot_outlet_import_jobs add column if not exists batch_size int not null default 5000;
alter table depot_outlet_import_jobs add column if not exists resume_from_row int not null default 0;
alter table depot_outlet_import_jobs add column if not exists mrp_near_pct numeric(5, 2);
