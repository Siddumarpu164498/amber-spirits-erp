-- =====================================================================
-- Phase 2: sales, catalogue, inventory, purchasing, finance, HR, fleet,
-- commissions and Excel import. Extends the foundation schema in place.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Settings & numbering
-- ---------------------------------------------------------------------

insert into website_settings (setting_key, value) values ('business_rules', '{}'::jsonb)
on conflict (setting_key) do nothing;

-- Per-branch, per-month counters for invoice / PO / receipt numbers.
create table document_sequences (
  branch_id   uuid not null references branches(id) on delete cascade,
  doc_type    text not null,
  period      text not null,
  last_value  integer not null default 0 check (last_value >= 0),
  primary key (branch_id, doc_type, period)
);

-- Files stored in Supabase Storage (or local disk in development).
create table documents (
  id           uuid primary key default gen_random_uuid(),
  branch_id    uuid references branches(id) on delete restrict,
  entity_type  text not null check (entity_type in ('supplier', 'purchase', 'cheque', 'expense', 'vehicle', 'employee', 'receipt', 'payment')),
  entity_id    uuid not null,
  doc_type     text not null default 'other',
  file_name    text not null,
  file_path    text not null,
  mime_type    text,
  size_bytes   integer check (size_bytes >= 0),
  uploaded_by  uuid references users(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index idx_documents_entity on documents(entity_type, entity_id);

-- ---------------------------------------------------------------------
-- Catalogue: variants (one product row per bottle size) and tax config
-- ---------------------------------------------------------------------

alter table products
  add column parent_id     uuid references products(id) on delete set null,
  add column hsn_code      text,
  add column tax_inclusive boolean not null default true,
  add column created_by    uuid references users(id) on delete set null;
alter table products add constraint ck_products_not_own_parent check (parent_id is null or parent_id <> id);
create index idx_products_parent on products(parent_id);

-- A branch_inventory row means the product is in that branch's catalogue.
alter table branch_inventory add column is_active boolean not null default true;

alter table stock_movements drop constraint stock_movements_movement_type_check;
alter table stock_movements add constraint stock_movements_movement_type_check check (movement_type in (
  'opening', 'purchase', 'sale', 'sale_return', 'sale_void', 'purchase_return', 'adjustment',
  'damage', 'expiry', 'transfer_in', 'transfer_out', 'import'
));
alter table stock_movements add column unit_cost numeric(14,2) check (unit_cost >= 0);
create index idx_stock_movements_created on stock_movements(created_at desc);

create table stock_transfers (
  id               uuid primary key default gen_random_uuid(),
  transfer_number  text not null unique,
  from_branch_id   uuid not null references branches(id) on delete restrict,
  to_branch_id     uuid not null references branches(id) on delete restrict,
  status           text not null default 'pending' check (status in ('pending', 'completed', 'cancelled')),
  notes            text,
  requested_by     uuid references users(id) on delete set null,
  confirmed_by     uuid references users(id) on delete set null,
  confirmed_at     timestamptz,
  cancelled_by     uuid references users(id) on delete set null,
  cancelled_at     timestamptz,
  cancel_reason    text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (from_branch_id <> to_branch_id)
);
create index idx_stock_transfers_from on stock_transfers(from_branch_id, created_at desc);
create index idx_stock_transfers_to on stock_transfers(to_branch_id, created_at desc);

create table stock_transfer_items (
  id           uuid primary key default gen_random_uuid(),
  transfer_id  uuid not null references stock_transfers(id) on delete cascade,
  product_id   uuid not null references products(id) on delete restrict,
  quantity     integer not null check (quantity > 0),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (transfer_id, product_id)
);

-- ---------------------------------------------------------------------
-- Suppliers (branch_id null = company-wide supplier)
-- ---------------------------------------------------------------------

alter table suppliers alter column branch_id drop not null;
alter table suppliers
  add column city                text,
  add column state               text,
  add column payment_terms_days  integer check (payment_terms_days >= 0),
  add column notes               text,
  add column created_by          uuid references users(id) on delete set null;
create unique index uq_suppliers_branch_name
  on suppliers (coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

create table supplier_products (
  supplier_id  uuid not null references suppliers(id) on delete cascade,
  product_id   uuid not null references products(id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (supplier_id, product_id)
);
create index idx_supplier_products_product on supplier_products(product_id);

-- ---------------------------------------------------------------------
-- Excel imports (defined early because other tables reference it)
-- ---------------------------------------------------------------------

alter table excel_imports drop constraint excel_imports_import_type_check;
alter table excel_imports add constraint excel_imports_import_type_check
  check (import_type in ('sales', 'stock', 'purchases', 'expenses', 'attendance', 'payments', 'suppliers'));
alter table excel_imports drop constraint excel_imports_status_check;
update excel_imports set status = 'failed' where status in ('pending', 'processing');
alter table excel_imports alter column status set default 'previewed';
alter table excel_imports add constraint excel_imports_status_check
  check (status in ('previewed', 'validated', 'completed', 'partially_completed', 'failed', 'cancelled'));
alter table excel_imports
  add column sheet_name      text,
  add column file_hash       text,
  add column column_mapping  jsonb not null default '{}'::jsonb,
  add column options         jsonb not null default '{}'::jsonb,
  add column valid_rows      integer not null default 0 check (valid_rows >= 0),
  add column duplicate_rows  integer not null default 0 check (duplicate_rows >= 0),
  add column skipped_rows    integer not null default 0 check (skipped_rows >= 0),
  add column completed_at    timestamptz;
create index idx_excel_imports_hash on excel_imports(branch_id, import_type, file_hash);

create table excel_import_rows (
  id          bigint generated always as identity primary key,
  import_id   uuid not null references excel_imports(id) on delete cascade,
  row_number  integer not null,
  data        jsonb not null,
  status      text not null default 'pending'
              check (status in ('pending', 'valid', 'invalid', 'duplicate', 'imported', 'updated', 'failed', 'skipped')),
  errors      jsonb not null default '[]'::jsonb,
  entity_id   text,
  created_at  timestamptz not null default now(),
  unique (import_id, row_number)
);

-- ---------------------------------------------------------------------
-- Purchasing: partial deliveries recorded as goods receipts that must be
-- verified before stock is added.
-- ---------------------------------------------------------------------

alter table purchases drop constraint purchases_status_check;
alter table purchases add constraint purchases_status_check
  check (status in ('draft', 'ordered', 'partially_received', 'received', 'cancelled'));
alter table purchases
  add column expected_date  date,
  add column cancelled_reason text,
  add column import_id      uuid references excel_imports(id) on delete set null;

alter table purchase_items
  add column tax_rate           numeric(5,2) not null default 0 check (tax_rate between 0 and 100),
  add column received_quantity  integer not null default 0 check (received_quantity >= 0);
alter table purchase_items add constraint ck_purchase_items_received check (received_quantity <= quantity);

create table purchase_receipts (
  id                uuid primary key default gen_random_uuid(),
  purchase_id       uuid not null references purchases(id) on delete restrict,
  branch_id         uuid not null references branches(id) on delete restrict,
  receipt_number    text not null,
  received_date     date not null default current_date,
  status            text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  notes             text,
  received_by       uuid references users(id) on delete set null,
  verified_by       uuid references users(id) on delete set null,
  verified_at       timestamptz,
  rejection_reason  text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (branch_id, receipt_number)
);
create index idx_purchase_receipts_purchase on purchase_receipts(purchase_id);

create table purchase_receipt_items (
  id                uuid primary key default gen_random_uuid(),
  receipt_id        uuid not null references purchase_receipts(id) on delete cascade,
  purchase_item_id  uuid not null references purchase_items(id) on delete restrict,
  quantity          integer not null check (quantity > 0),
  created_at        timestamptz not null default now()
);
create index idx_purchase_receipt_items_receipt on purchase_receipt_items(receipt_id);

-- ---------------------------------------------------------------------
-- Sales: returns, voids, cost tracking
-- ---------------------------------------------------------------------

alter table sales drop constraint sales_status_check;
alter table sales add constraint sales_status_check
  check (status in ('completed', 'partially_returned', 'returned', 'void'));
alter table sales
  add column cost_amount      numeric(14,2) not null default 0 check (cost_amount >= 0),
  add column refunded_amount  numeric(14,2) not null default 0 check (refunded_amount >= 0),
  add column refunded_tax     numeric(14,2) not null default 0 check (refunded_tax >= 0),
  add column void_reason      text,
  add column voided_by        uuid references users(id) on delete set null,
  add column voided_at        timestamptz,
  add column source           text not null default 'pos' check (source in ('pos', 'excel')),
  add column import_id        uuid references excel_imports(id) on delete set null;
alter table sales add constraint ck_sales_refund check (refunded_amount <= total_amount);
create index idx_sales_status on sales(status);

alter table sale_items
  add column tax_rate           numeric(5,2) not null default 0 check (tax_rate between 0 and 100),
  add column returned_quantity  integer not null default 0 check (returned_quantity >= 0);
alter table sale_items add constraint ck_sale_items_returned check (returned_quantity <= quantity);

create table sale_returns (
  id             uuid primary key default gen_random_uuid(),
  branch_id      uuid not null references branches(id) on delete restrict,
  sale_id        uuid not null references sales(id) on delete restrict,
  return_number  text not null,
  return_value   numeric(14,2) not null check (return_value >= 0),
  refund_amount  numeric(14,2) not null default 0 check (refund_amount >= 0),
  refund_method  text check (refund_method in ('cash', 'card', 'upi', 'bank_transfer', 'other')),
  reason         text not null,
  restock        boolean not null default true,
  created_by     uuid references users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (branch_id, return_number)
);
create index idx_sale_returns_sale on sale_returns(sale_id);

create table sale_return_items (
  id            uuid primary key default gen_random_uuid(),
  return_id     uuid not null references sale_returns(id) on delete cascade,
  sale_item_id  uuid not null references sale_items(id) on delete restrict,
  quantity      integer not null check (quantity > 0),
  amount        numeric(14,2) not null check (amount >= 0),
  tax_amount    numeric(14,2) not null default 0 check (tax_amount >= 0),
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Finance
-- ---------------------------------------------------------------------

alter table payments
  add column status              text not null default 'completed' check (status in ('completed', 'void')),
  add column void_reason         text,
  add column voided_by           uuid references users(id) on delete set null,
  add column voided_at           timestamptz,
  add column external_reference  text,
  add column import_id           uuid references excel_imports(id) on delete set null;
create unique index uq_payments_external on payments(branch_id, external_reference) where external_reference is not null;

alter table cheques drop constraint cheques_status_check;
update cheques set status = 'received' where status = 'pending';
alter table cheques alter column status set default 'received';
alter table cheques add constraint cheques_status_check
  check (status in ('received', 'deposited', 'cleared', 'bounced', 'cancelled'));
alter table cheques
  add column account_holder  text,
  add column account_last4   text check (account_last4 ~ '^[0-9]{4}$'),
  add column ifsc_code       text check (ifsc_code ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  add column deposited_date  date,
  add column bounce_reason   text,
  add column sale_id         uuid references sales(id) on delete set null,
  add column purchase_id     uuid references purchases(id) on delete set null,
  add column payment_id      uuid references payments(id) on delete set null;

alter table receipts
  add column payment_method  text check (payment_method in ('cash', 'card', 'upi', 'bank_transfer', 'cheque', 'other')),
  add column reference       text,
  add column sale_id         uuid references sales(id) on delete set null;
create unique index uq_receipts_payment on receipts(payment_id) where payment_id is not null;

create table other_income (
  id              uuid primary key default gen_random_uuid(),
  branch_id       uuid not null references branches(id) on delete restrict,
  category        text not null check (length(trim(category)) > 0),
  description     text,
  amount          numeric(14,2) not null check (amount > 0),
  income_date     date not null default current_date,
  payment_method  text check (payment_method in ('cash', 'card', 'upi', 'bank_transfer', 'cheque', 'other')),
  reference       text,
  status          text not null default 'recorded' check (status in ('recorded', 'void')),
  void_reason     text,
  created_by      uuid references users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index idx_other_income_branch_date on other_income(branch_id, income_date desc);

alter table expenses add constraint ck_expenses_category
  check (category in ('rent', 'electricity', 'salaries', 'transportation', 'maintenance', 'other'));
alter table expenses
  add column vendor              text,
  add column reference           text,
  add column approved_at         timestamptz,
  add column rejection_reason    text,
  add column external_reference  text,
  add column import_id           uuid references excel_imports(id) on delete set null;
create unique index uq_expenses_external on expenses(branch_id, external_reference) where external_reference is not null;

-- ---------------------------------------------------------------------
-- HR: shifts, leave decisions
-- ---------------------------------------------------------------------

create table shifts (
  id          uuid primary key default gen_random_uuid(),
  branch_id   uuid references branches(id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  shift_type  text not null default 'custom' check (shift_type in ('morning', 'evening', 'night', 'custom')),
  start_time  time not null,
  end_time    time not null,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index uq_shifts_branch_name
  on shifts (coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

alter table employees add column shift_id uuid references shifts(id) on delete set null;
alter table attendance
  add column shift_id   uuid references shifts(id) on delete set null,
  add column import_id  uuid references excel_imports(id) on delete set null;

alter table employee_leaves
  add column decision_note  text,
  add column decided_at     timestamptz,
  add column requested_by   uuid references users(id) on delete set null;

-- ---------------------------------------------------------------------
-- Commissions & competitions (all rates configured by administrators)
-- ---------------------------------------------------------------------

create table commission_rules (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  applies_to  text not null check (applies_to in ('employee', 'branch')),
  branch_id   uuid references branches(id) on delete cascade,
  rate_type   text not null check (rate_type in ('percentage', 'fixed')),
  rate        numeric(14,2) not null check (rate >= 0),
  min_sales   numeric(14,2) not null default 0 check (min_sales >= 0),
  requires_target boolean not null default false,
  is_active   boolean not null default true,
  created_by  uuid references users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (rate_type <> 'percentage' or rate <= 100)
);

create table sales_targets (
  id             uuid primary key default gen_random_uuid(),
  target_type    text not null check (target_type in ('employee', 'branch')),
  branch_id      uuid not null references branches(id) on delete cascade,
  employee_id    uuid references employees(id) on delete cascade,
  period_start   date not null,
  period_end     date not null,
  target_amount  numeric(14,2) not null check (target_amount > 0),
  created_by     uuid references users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (period_end >= period_start),
  check ((target_type = 'employee') = (employee_id is not null))
);
create unique index uq_sales_targets on sales_targets
  (target_type, branch_id, coalesce(employee_id, '00000000-0000-0000-0000-000000000000'::uuid), period_start);

alter table commission_records alter column employee_id drop not null;
alter table commission_records
  add column record_type          text not null default 'employee' check (record_type in ('employee', 'branch')),
  add column rule_id              uuid references commission_rules(id) on delete set null,
  add column target_amount        numeric(14,2) check (target_amount >= 0),
  add column achievement_percent  numeric(8,2),
  add column approved_by          uuid references users(id) on delete set null,
  add column paid_at              timestamptz,
  add column notes                text;
alter table commission_records add constraint ck_commission_subject
  check ((record_type = 'employee') = (employee_id is not null));
create unique index uq_commission_period on commission_records
  (rule_id, branch_id, coalesce(employee_id, '00000000-0000-0000-0000-000000000000'::uuid), period_start, period_end)
  where status <> 'cancelled';

-- ---------------------------------------------------------------------
-- Fleet
-- ---------------------------------------------------------------------

alter table vehicles
  add column fuel_type           text check (fuel_type in ('petrol', 'diesel', 'cng', 'electric', 'hybrid', 'other')),
  add column odometer_km         numeric(10,1) check (odometer_km >= 0),
  add column last_service_date   date,
  add column next_service_due    date,
  add column gps_provider        text,
  add column gps_device_id       text,
  add column notes               text;
create unique index uq_vehicles_gps_device on vehicles(gps_device_id) where gps_device_id is not null;

create table vehicle_trips (
  id              uuid primary key default gen_random_uuid(),
  vehicle_id      uuid not null references vehicles(id) on delete restrict,
  branch_id       uuid not null references branches(id) on delete restrict,
  driver_user_id  uuid references users(id) on delete set null,
  trip_number     text not null,
  purpose         text,
  start_location  text not null,
  destination     text not null,
  start_time      timestamptz,
  end_time        timestamptz,
  start_odometer  numeric(10,1) check (start_odometer >= 0),
  end_odometer    numeric(10,1) check (end_odometer >= 0),
  distance_km     numeric(10,1) check (distance_km >= 0),
  status          text not null default 'planned' check (status in ('planned', 'in_progress', 'completed', 'cancelled')),
  notes           text,
  created_by      uuid references users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (branch_id, trip_number),
  check (end_time is null or start_time is null or end_time >= start_time),
  check (end_odometer is null or start_odometer is null or end_odometer >= start_odometer)
);
create index idx_vehicle_trips_vehicle on vehicle_trips(vehicle_id, created_at desc);
create unique index uq_vehicle_active_trip on vehicle_trips(vehicle_id) where status = 'in_progress';

create table vehicle_fuel_logs (
  id           uuid primary key default gen_random_uuid(),
  vehicle_id   uuid not null references vehicles(id) on delete restrict,
  branch_id    uuid not null references branches(id) on delete restrict,
  trip_id      uuid references vehicle_trips(id) on delete set null,
  fill_date    date not null default current_date,
  litres       numeric(8,2) not null check (litres > 0),
  amount       numeric(14,2) not null check (amount > 0),
  odometer_km  numeric(10,1) check (odometer_km >= 0),
  station      text,
  expense_id   uuid references expenses(id) on delete set null,
  created_by   uuid references users(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index idx_vehicle_fuel_vehicle on vehicle_fuel_logs(vehicle_id, fill_date desc);

create table vehicle_maintenance (
  id             uuid primary key default gen_random_uuid(),
  vehicle_id     uuid not null references vehicles(id) on delete restrict,
  branch_id      uuid not null references branches(id) on delete restrict,
  service_date   date not null,
  service_type   text not null check (length(trim(service_type)) > 0),
  description    text,
  cost           numeric(14,2) not null default 0 check (cost >= 0),
  odometer_km    numeric(10,1) check (odometer_km >= 0),
  vendor         text,
  next_due_date  date,
  status         text not null default 'scheduled' check (status in ('scheduled', 'completed', 'cancelled')),
  expense_id     uuid references expenses(id) on delete set null,
  created_by     uuid references users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index idx_vehicle_maintenance_vehicle on vehicle_maintenance(vehicle_id, service_date desc);

alter table vehicle_locations
  add column trip_id     uuid references vehicle_trips(id) on delete set null,
  add column source      text not null default 'device' check (source in ('device', 'driver_app')),
  add column accuracy_m  numeric(8,2) check (accuracy_m >= 0),
  add column heading     numeric(5,1) check (heading between 0 and 360);

-- ---------------------------------------------------------------------
-- Notifications: de-duplicate recurring alerts (low stock, due cheques, ...)
-- ---------------------------------------------------------------------

alter table notifications add column dedupe_key text;
create unique index uq_notifications_dedupe on notifications(user_id, dedupe_key) where dedupe_key is not null;

-- Excel-imported attendance/sales lookups
create index idx_attendance_employee_date on attendance(employee_id, attendance_date desc);

-- ---------------------------------------------------------------------
-- Triggers + RLS for every table created in this migration
-- ---------------------------------------------------------------------

do $$
declare
  t record;
begin
  for t in
    select c.table_name
    from information_schema.columns c
    join information_schema.tables tb on tb.table_name = c.table_name and tb.table_schema = c.table_schema
    where c.table_schema = 'public' and c.column_name = 'updated_at' and tb.table_type = 'BASE TABLE'
      and not exists (
        select 1 from pg_trigger tr join pg_class cl on cl.oid = tr.tgrelid
        where cl.relname = c.table_name and tr.tgname = 'trg_' || c.table_name || '_updated_at'
      )
  loop
    execute format('create trigger trg_%1$s_updated_at before update on %1$I for each row execute function set_updated_at()', t.table_name);
  end loop;

  for t in
    select tablename as table_name from pg_tables
    where schemaname = 'public' and tablename <> 'schema_migrations' and not rowsecurity
  loop
    execute format('alter table %I enable row level security', t.table_name);
  end loop;
end;
$$;
