-- =====================================================================
-- Wine Shop Management System - Foundation Schema
-- Target: Supabase PostgreSQL (PostgreSQL 15+)
-- All money columns use numeric(14,2). All branch-specific transactional
-- tables carry a NOT NULL branch_id foreign key.
-- =====================================================================

create extension if not exists pgcrypto;

create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Access control
-- ---------------------------------------------------------------------

create table roles (
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique check (code ~ '^[a-z_]+$'),
  name         text not null,
  description  text,
  scope        text not null check (scope in ('company', 'branch')),
  level        smallint not null check (level between 1 and 100),
  is_system    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table permissions (
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique,
  module       text not null,
  action       text not null check (action in ('view', 'create', 'update', 'delete')),
  description  text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (module, action)
);

create table role_permissions (
  role_id        uuid not null references roles(id) on delete cascade,
  permission_id  uuid not null references permissions(id) on delete cascade,
  created_at     timestamptz not null default now(),
  primary key (role_id, permission_id)
);
create index idx_role_permissions_permission on role_permissions(permission_id);

create table users (
  id                     uuid primary key default gen_random_uuid(),
  role_id                uuid not null references roles(id) on delete restrict,
  full_name              text not null check (length(trim(full_name)) > 0),
  email                  text not null,
  username               text not null check (username ~ '^[a-zA-Z0-9._-]{3,40}$'),
  phone                  text,
  password_hash          text not null,
  avatar_url             text,
  is_active              boolean not null default true,
  must_change_password   boolean not null default false,
  failed_login_attempts  integer not null default 0 check (failed_login_attempts >= 0),
  locked_until           timestamptz,
  last_login_at          timestamptz,
  password_changed_at    timestamptz not null default now(),
  created_by             uuid references users(id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create unique index uq_users_email on users (lower(email));
create unique index uq_users_username on users (lower(username));
create index idx_users_role on users(role_id);

create table user_permission_overrides (
  user_id        uuid not null references users(id) on delete cascade,
  permission_id  uuid not null references permissions(id) on delete cascade,
  granted        boolean not null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  primary key (user_id, permission_id)
);

create table sessions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  token_hash    text not null unique,
  ip_address    text,
  user_agent    text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  expires_at    timestamptz not null,
  revoked_at    timestamptz
);
create index idx_sessions_user on sessions(user_id);
create index idx_sessions_active on sessions(user_id) where revoked_at is null;

create table password_reset_tokens (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id) on delete cascade,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index idx_password_reset_user on password_reset_tokens(user_id);

create table login_history (
  id              bigint generated always as identity primary key,
  user_id         uuid references users(id) on delete set null,
  identifier      text not null,
  portal          text,
  success         boolean not null,
  failure_reason  text,
  ip_address      text,
  user_agent      text,
  created_at      timestamptz not null default now()
);
create index idx_login_history_user on login_history(user_id, created_at desc);
create index idx_login_history_created on login_history(created_at desc);

-- ---------------------------------------------------------------------
-- Branches
-- ---------------------------------------------------------------------

create table branches (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (length(trim(name)) > 0),
  code             text not null check (code ~ '^[A-Z0-9-]{2,20}$'),
  address_line     text not null,
  city             text,
  state            text,
  postal_code      text,
  phone            text not null,
  email            text,
  license_number   text,
  manager_user_id  uuid references users(id) on delete set null,
  opening_date     date,
  operating_hours  jsonb not null default '{}'::jsonb,
  status           text not null default 'active' check (status in ('active', 'inactive', 'closed')),
  created_by       uuid references users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index uq_branches_code on branches (upper(code));
create index idx_branches_status on branches(status);
create index idx_branches_manager on branches(manager_user_id);

create table user_branches (
  user_id     uuid not null references users(id) on delete cascade,
  branch_id   uuid not null references branches(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, branch_id)
);
create index idx_user_branches_branch on user_branches(branch_id);

-- ---------------------------------------------------------------------
-- Catalogue
-- ---------------------------------------------------------------------

create table product_categories (
  id           uuid primary key default gen_random_uuid(),
  parent_id    uuid references product_categories(id) on delete set null,
  name         text not null check (length(trim(name)) > 0),
  description  text,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index uq_product_categories_name on product_categories (lower(name));
create index idx_product_categories_parent on product_categories(parent_id);

create table products (
  id                  uuid primary key default gen_random_uuid(),
  category_id         uuid references product_categories(id) on delete set null,
  sku                 text not null,
  barcode             text,
  name                text not null check (length(trim(name)) > 0),
  brand               text,
  product_type        text not null default 'wine'
                      check (product_type in ('wine', 'beer', 'spirits', 'liqueur', 'ready_to_drink', 'non_alcoholic', 'accessory', 'other')),
  volume_ml           integer check (volume_ml > 0),
  alcohol_percentage  numeric(5,2) check (alcohol_percentage between 0 and 100),
  country_of_origin   text,
  vintage_year        smallint check (vintage_year between 1800 and 2200),
  unit                text not null default 'bottle',
  cost_price          numeric(14,2) not null default 0 check (cost_price >= 0),
  selling_price       numeric(14,2) not null default 0 check (selling_price >= 0),
  mrp                 numeric(14,2) check (mrp >= 0),
  tax_rate            numeric(5,2) not null default 0 check (tax_rate between 0 and 100),
  image_url           text,
  description         text,
  is_active           boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create unique index uq_products_sku on products (upper(sku));
create unique index uq_products_barcode on products (barcode) where barcode is not null;
create index idx_products_category on products(category_id);
create index idx_products_name on products (lower(name));

create table branch_inventory (
  id             uuid primary key default gen_random_uuid(),
  branch_id      uuid not null references branches(id) on delete restrict,
  product_id     uuid not null references products(id) on delete restrict,
  quantity       integer not null default 0 check (quantity >= 0),
  reorder_level  integer not null default 0 check (reorder_level >= 0),
  shelf_location text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (branch_id, product_id)
);
create index idx_branch_inventory_product on branch_inventory(product_id);
create index idx_branch_inventory_low_stock on branch_inventory(branch_id) where quantity <= reorder_level;

-- Immutable stock ledger; every change to branch_inventory.quantity must write a row here
-- inside the same database transaction.
create table stock_movements (
  id               bigint generated always as identity primary key,
  branch_id        uuid not null references branches(id) on delete restrict,
  product_id       uuid not null references products(id) on delete restrict,
  movement_type    text not null check (movement_type in ('purchase', 'sale', 'sale_return', 'purchase_return', 'adjustment', 'transfer_in', 'transfer_out', 'opening')),
  quantity_change  integer not null check (quantity_change <> 0),
  balance_after    integer not null check (balance_after >= 0),
  reference_type   text,
  reference_id     uuid,
  notes            text,
  created_by       uuid references users(id) on delete set null,
  created_at       timestamptz not null default now()
);
create index idx_stock_movements_branch_product on stock_movements(branch_id, product_id, created_at desc);
create index idx_stock_movements_reference on stock_movements(reference_type, reference_id);

-- ---------------------------------------------------------------------
-- Parties
-- ---------------------------------------------------------------------

create table suppliers (
  id               uuid primary key default gen_random_uuid(),
  branch_id        uuid not null references branches(id) on delete restrict,
  name             text not null check (length(trim(name)) > 0),
  contact_person   text,
  phone            text,
  email            text,
  address          text,
  tax_number       text,
  license_number   text,
  opening_balance  numeric(14,2) not null default 0,
  status           text not null default 'active' check (status in ('active', 'inactive')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index idx_suppliers_branch on suppliers(branch_id);
create index idx_suppliers_name on suppliers (lower(name));

create table customers (
  id              uuid primary key default gen_random_uuid(),
  branch_id       uuid not null references branches(id) on delete restrict,
  full_name       text not null check (length(trim(full_name)) > 0),
  phone           text,
  email           text,
  address         text,
  date_of_birth   date,
  loyalty_points  integer not null default 0 check (loyalty_points >= 0),
  credit_limit    numeric(14,2) not null default 0 check (credit_limit >= 0),
  notes           text,
  status          text not null default 'active' check (status in ('active', 'inactive', 'blocked')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index idx_customers_branch on customers(branch_id);
create unique index uq_customers_branch_phone on customers(branch_id, phone) where phone is not null;

create table employees (
  id                 uuid primary key default gen_random_uuid(),
  branch_id          uuid not null references branches(id) on delete restrict,
  user_id            uuid unique references users(id) on delete set null,
  employee_code      text not null,
  full_name          text not null check (length(trim(full_name)) > 0),
  phone              text,
  email              text,
  designation        text,
  department         text,
  date_of_joining    date,
  date_of_leaving    date,
  monthly_salary     numeric(14,2) not null default 0 check (monthly_salary >= 0),
  address            text,
  emergency_contact  text,
  status             text not null default 'active' check (status in ('active', 'on_leave', 'resigned', 'terminated')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (date_of_leaving is null or date_of_joining is null or date_of_leaving >= date_of_joining)
);
create unique index uq_employees_code on employees (upper(employee_code));
create index idx_employees_branch on employees(branch_id);

-- ---------------------------------------------------------------------
-- Sales & purchases
-- ---------------------------------------------------------------------

create table sales (
  id               uuid primary key default gen_random_uuid(),
  branch_id        uuid not null references branches(id) on delete restrict,
  invoice_number   text not null,
  customer_id      uuid references customers(id) on delete set null,
  cashier_user_id  uuid references users(id) on delete set null,
  sale_date        timestamptz not null default now(),
  subtotal         numeric(14,2) not null default 0 check (subtotal >= 0),
  discount_amount  numeric(14,2) not null default 0 check (discount_amount >= 0),
  tax_amount       numeric(14,2) not null default 0 check (tax_amount >= 0),
  total_amount     numeric(14,2) not null default 0 check (total_amount >= 0),
  paid_amount      numeric(14,2) not null default 0 check (paid_amount >= 0),
  payment_status   text not null default 'paid' check (payment_status in ('paid', 'partial', 'unpaid', 'refunded')),
  payment_method   text check (payment_method in ('cash', 'card', 'upi', 'bank_transfer', 'cheque', 'credit', 'mixed')),
  status           text not null default 'completed' check (status in ('completed', 'void', 'returned')),
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (branch_id, invoice_number)
);
create index idx_sales_branch_date on sales(branch_id, sale_date desc);
create index idx_sales_customer on sales(customer_id);
create index idx_sales_cashier on sales(cashier_user_id);

create table sale_items (
  id               uuid primary key default gen_random_uuid(),
  sale_id          uuid not null references sales(id) on delete cascade,
  product_id       uuid not null references products(id) on delete restrict,
  quantity         integer not null check (quantity > 0),
  unit_price       numeric(14,2) not null check (unit_price >= 0),
  unit_cost        numeric(14,2) not null default 0 check (unit_cost >= 0),
  discount_amount  numeric(14,2) not null default 0 check (discount_amount >= 0),
  tax_amount       numeric(14,2) not null default 0 check (tax_amount >= 0),
  line_total       numeric(14,2) not null check (line_total >= 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index idx_sale_items_sale on sale_items(sale_id);
create index idx_sale_items_product on sale_items(product_id);

create table purchases (
  id                uuid primary key default gen_random_uuid(),
  branch_id         uuid not null references branches(id) on delete restrict,
  supplier_id       uuid not null references suppliers(id) on delete restrict,
  purchase_number   text not null,
  supplier_invoice  text,
  purchase_date     date not null default current_date,
  subtotal          numeric(14,2) not null default 0 check (subtotal >= 0),
  discount_amount   numeric(14,2) not null default 0 check (discount_amount >= 0),
  tax_amount        numeric(14,2) not null default 0 check (tax_amount >= 0),
  total_amount      numeric(14,2) not null default 0 check (total_amount >= 0),
  paid_amount       numeric(14,2) not null default 0 check (paid_amount >= 0),
  payment_status    text not null default 'unpaid' check (payment_status in ('paid', 'partial', 'unpaid')),
  status            text not null default 'draft' check (status in ('draft', 'ordered', 'received', 'cancelled')),
  notes             text,
  created_by        uuid references users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (branch_id, purchase_number)
);
create index idx_purchases_branch_date on purchases(branch_id, purchase_date desc);
create index idx_purchases_supplier on purchases(supplier_id);

create table purchase_items (
  id               uuid primary key default gen_random_uuid(),
  purchase_id      uuid not null references purchases(id) on delete cascade,
  product_id       uuid not null references products(id) on delete restrict,
  quantity         integer not null check (quantity > 0),
  unit_cost        numeric(14,2) not null check (unit_cost >= 0),
  discount_amount  numeric(14,2) not null default 0 check (discount_amount >= 0),
  tax_amount       numeric(14,2) not null default 0 check (tax_amount >= 0),
  line_total       numeric(14,2) not null check (line_total >= 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index idx_purchase_items_purchase on purchase_items(purchase_id);
create index idx_purchase_items_product on purchase_items(product_id);

-- ---------------------------------------------------------------------
-- Finance
-- ---------------------------------------------------------------------

create table cheques (
  id              uuid primary key default gen_random_uuid(),
  branch_id       uuid not null references branches(id) on delete restrict,
  direction       text not null check (direction in ('received', 'issued')),
  cheque_number   text not null,
  bank_name       text not null,
  amount          numeric(14,2) not null check (amount > 0),
  cheque_date     date not null,
  party_name      text not null,
  customer_id     uuid references customers(id) on delete set null,
  supplier_id     uuid references suppliers(id) on delete set null,
  status          text not null default 'pending' check (status in ('pending', 'deposited', 'cleared', 'bounced', 'cancelled')),
  cleared_date    date,
  image_url       text,
  notes           text,
  created_by      uuid references users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (branch_id, bank_name, cheque_number)
);
create index idx_cheques_branch_date on cheques(branch_id, cheque_date desc);
create index idx_cheques_status on cheques(status);

create table payments (
  id              uuid primary key default gen_random_uuid(),
  branch_id       uuid not null references branches(id) on delete restrict,
  direction       text not null check (direction in ('in', 'out')),
  party_type      text not null check (party_type in ('customer', 'supplier', 'employee', 'other')),
  customer_id     uuid references customers(id) on delete set null,
  supplier_id     uuid references suppliers(id) on delete set null,
  employee_id     uuid references employees(id) on delete set null,
  sale_id         uuid references sales(id) on delete restrict,
  purchase_id     uuid references purchases(id) on delete restrict,
  cheque_id       uuid references cheques(id) on delete set null,
  amount          numeric(14,2) not null check (amount > 0),
  method          text not null check (method in ('cash', 'card', 'upi', 'bank_transfer', 'cheque', 'other')),
  reference       text,
  payment_date    timestamptz not null default now(),
  notes           text,
  created_by      uuid references users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index idx_payments_branch_date on payments(branch_id, payment_date desc);
create index idx_payments_sale on payments(sale_id);
create index idx_payments_purchase on payments(purchase_id);
create index idx_payments_supplier on payments(supplier_id);
create index idx_payments_customer on payments(customer_id);

create table receipts (
  id              uuid primary key default gen_random_uuid(),
  branch_id       uuid not null references branches(id) on delete restrict,
  receipt_number  text not null,
  payment_id      uuid references payments(id) on delete set null,
  amount          numeric(14,2) not null check (amount > 0),
  issued_to       text not null,
  issued_date     date not null default current_date,
  image_url       text,
  notes           text,
  created_by      uuid references users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (branch_id, receipt_number)
);
create index idx_receipts_branch_date on receipts(branch_id, issued_date desc);
create index idx_receipts_payment on receipts(payment_id);

create table expenses (
  id              uuid primary key default gen_random_uuid(),
  branch_id       uuid not null references branches(id) on delete restrict,
  category        text not null,
  description     text,
  amount          numeric(14,2) not null check (amount > 0),
  expense_date    date not null default current_date,
  payment_method  text check (payment_method in ('cash', 'card', 'upi', 'bank_transfer', 'cheque', 'other')),
  receipt_url     text,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'paid')),
  approved_by     uuid references users(id) on delete set null,
  created_by      uuid references users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index idx_expenses_branch_date on expenses(branch_id, expense_date desc);
create index idx_expenses_category on expenses(category);

-- ---------------------------------------------------------------------
-- Fleet
-- ---------------------------------------------------------------------

create table vehicles (
  id                   uuid primary key default gen_random_uuid(),
  branch_id            uuid not null references branches(id) on delete restrict,
  registration_number  text not null,
  vehicle_type         text not null default 'van' check (vehicle_type in ('van', 'truck', 'bike', 'car', 'other')),
  model                text,
  capacity             text,
  driver_user_id       uuid references users(id) on delete set null,
  insurance_expiry     date,
  status               text not null default 'available' check (status in ('available', 'on_trip', 'maintenance', 'inactive')),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create unique index uq_vehicles_registration on vehicles (upper(registration_number));
create index idx_vehicles_branch on vehicles(branch_id);
create index idx_vehicles_driver on vehicles(driver_user_id);

create table vehicle_locations (
  id           bigint generated always as identity primary key,
  vehicle_id   uuid not null references vehicles(id) on delete cascade,
  branch_id    uuid not null references branches(id) on delete restrict,
  latitude     numeric(9,6) not null check (latitude between -90 and 90),
  longitude    numeric(9,6) not null check (longitude between -180 and 180),
  speed_kmh    numeric(6,2) check (speed_kmh >= 0),
  recorded_at  timestamptz not null default now(),
  created_at   timestamptz not null default now()
);
create index idx_vehicle_locations_vehicle_time on vehicle_locations(vehicle_id, recorded_at desc);
create index idx_vehicle_locations_branch on vehicle_locations(branch_id);

-- ---------------------------------------------------------------------
-- HR
-- ---------------------------------------------------------------------

create table attendance (
  id               uuid primary key default gen_random_uuid(),
  branch_id        uuid not null references branches(id) on delete restrict,
  employee_id      uuid not null references employees(id) on delete cascade,
  attendance_date  date not null,
  check_in         timestamptz,
  check_out        timestamptz,
  status           text not null default 'present' check (status in ('present', 'absent', 'half_day', 'leave', 'holiday')),
  notes            text,
  recorded_by      uuid references users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (employee_id, attendance_date),
  check (check_out is null or check_in is null or check_out >= check_in)
);
create index idx_attendance_branch_date on attendance(branch_id, attendance_date desc);

create table employee_leaves (
  id           uuid primary key default gen_random_uuid(),
  branch_id    uuid not null references branches(id) on delete restrict,
  employee_id  uuid not null references employees(id) on delete cascade,
  leave_type   text not null check (leave_type in ('casual', 'sick', 'earned', 'unpaid', 'other')),
  start_date   date not null,
  end_date     date not null,
  reason       text,
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  approved_by  uuid references users(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (end_date >= start_date)
);
create index idx_employee_leaves_employee on employee_leaves(employee_id, start_date desc);
create index idx_employee_leaves_branch on employee_leaves(branch_id);

create table commission_records (
  id                 uuid primary key default gen_random_uuid(),
  branch_id          uuid not null references branches(id) on delete restrict,
  employee_id        uuid not null references employees(id) on delete restrict,
  sale_id            uuid references sales(id) on delete set null,
  competition_name   text,
  period_start       date not null,
  period_end         date not null,
  sales_amount       numeric(14,2) not null default 0 check (sales_amount >= 0),
  commission_rate    numeric(5,2) not null default 0 check (commission_rate between 0 and 100),
  commission_amount  numeric(14,2) not null default 0 check (commission_amount >= 0),
  rank_position      integer check (rank_position > 0),
  status             text not null default 'pending' check (status in ('pending', 'approved', 'paid', 'cancelled')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (period_end >= period_start)
);
create index idx_commission_branch_period on commission_records(branch_id, period_start desc);
create index idx_commission_employee on commission_records(employee_id);

-- ---------------------------------------------------------------------
-- System
-- ---------------------------------------------------------------------

create table excel_imports (
  id            uuid primary key default gen_random_uuid(),
  branch_id     uuid references branches(id) on delete restrict,
  import_type   text not null check (import_type in ('products', 'inventory', 'customers', 'suppliers', 'employees', 'sales', 'purchases', 'expenses')),
  file_name     text not null,
  file_url      text,
  total_rows    integer not null default 0 check (total_rows >= 0),
  success_rows  integer not null default 0 check (success_rows >= 0),
  failed_rows   integer not null default 0 check (failed_rows >= 0),
  status        text not null default 'pending' check (status in ('pending', 'processing', 'completed', 'failed')),
  errors        jsonb not null default '[]'::jsonb,
  imported_by   uuid references users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index idx_excel_imports_branch on excel_imports(branch_id, created_at desc);

create table activity_logs (
  id           bigint generated always as identity primary key,
  user_id      uuid references users(id) on delete set null,
  branch_id    uuid references branches(id) on delete set null,
  action       text not null,
  entity_type  text,
  entity_id    text,
  details      jsonb not null default '{}'::jsonb,
  ip_address   text,
  created_at   timestamptz not null default now()
);
create index idx_activity_logs_user on activity_logs(user_id, created_at desc);
create index idx_activity_logs_branch on activity_logs(branch_id, created_at desc);
create index idx_activity_logs_created on activity_logs(created_at desc);

create table notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id) on delete cascade,
  branch_id   uuid references branches(id) on delete set null,
  type        text not null default 'info' check (type in ('info', 'success', 'warning', 'error')),
  title       text not null,
  message     text not null,
  link        text,
  is_read     boolean not null default false,
  read_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index idx_notifications_user on notifications(user_id, created_at desc);
create index idx_notifications_unread on notifications(user_id) where is_read = false;

create table website_settings (
  id          uuid primary key default gen_random_uuid(),
  setting_key text not null unique,
  value       jsonb not null default '{}'::jsonb,
  updated_by  uuid references users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- updated_at triggers + Row Level Security
-- The Express API connects with a privileged Postgres role, so RLS is
-- enabled with no policies: this blocks Supabase's public anon/authenticated
-- REST access to every table while the server keeps full access.
-- ---------------------------------------------------------------------

do $$
declare
  t record;
begin
  for t in
    select c.table_name
    from information_schema.columns c
    join information_schema.tables tb
      on tb.table_name = c.table_name and tb.table_schema = c.table_schema
    where c.table_schema = 'public' and c.column_name = 'updated_at' and tb.table_type = 'BASE TABLE'
  loop
    execute format('create trigger trg_%1$s_updated_at before update on %1$I for each row execute function set_updated_at()', t.table_name);
  end loop;

  for t in
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> 'schema_migrations'
  loop
    execute format('alter table %I enable row level security', t.table_name);
  end loop;
end;
$$;
