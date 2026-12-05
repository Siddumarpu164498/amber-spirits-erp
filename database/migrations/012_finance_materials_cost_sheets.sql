-- =====================================================================
-- Migration 012: Finance Groundwork - Materials, Cost Sheets, Business Rules & Cheque Audit Trail
-- Target: PostgreSQL 15+ / Supabase
-- =====================================================================

-- ---------------------------------------------------------------------------
-- 1. Configurable business rules
-- ---------------------------------------------------------------------------
create table if not exists finance_business_rules (
  rule_key      text primary key,
  label         text not null,
  value_json    jsonb not null,
  description   text,
  confirmed_at  timestamptz,
  confirmed_by  uuid references users(id) on delete set null,
  updated_at    timestamptz not null default now()
);

insert into finance_business_rules (rule_key, label, value_json, description) values
('closing_stock_formula', 'Closing stock formula', '{"mode": "unconfirmed", "enabled": false, "warning": "Closing stock is stored as entered or imported. Automatic closing stock is disabled until you confirm the Excel formula."}'::jsonb, 'Awaiting confirmation: Total - Consumption - Transfer - Wastage vs production rules.'),
('wastage_percent_denominator', 'Wastage % denominator', '{"mode": "unconfirmed", "enabled": false, "candidates": ["consumption", "production"], "warning": "Wastage % is not auto-calculated until the denominator is confirmed."}'::jsonb, 'Excel typically uses Consumption as denominator.'),
('b_transfer_semantics', 'B Transfer meaning', '{"mode": "unconfirmed", "enabled": false, "warning": "Transfer quantity is stored only. Interpretation of B Transfer is not applied to closing stock yet."}'::jsonb, 'Branch vs inter-unit transfer semantics.'),
('wens_roadlines_import', 'Wens Roadlines sheet import', '{"mode": "unconfirmed", "enabled": false, "warning": "Freight ledger import from Wens Roadlines is not active."}'::jsonb, 'Whether to import Wens Roadlines as freight master data.'),
('cost_sheet_approval_policy', 'Cost sheet approval', '{"mode": "unconfirmed", "enabled": false, "warning": "Approved cost sheets cannot be edited. Approval workflow uses draft status only until policy is confirmed."}'::jsonb, 'Who may approve and whether rates auto-propagate.')
on conflict (rule_key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Material categories
-- ---------------------------------------------------------------------------
create table if not exists finance_material_categories (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  sort_order  int not null default 0
);

insert into finance_material_categories (id, code, name, sort_order) values
('22222222-2222-2222-2222-000000000601', 'bottles', 'Bottles', 10),
('22222222-2222-2222-2222-000000000602', 'caps', 'Caps', 20),
('22222222-2222-2222-2222-000000000603', 'labels', 'Labels', 30),
('22222222-2222-2222-2222-000000000604', 'mono_cartoon', 'Mono Cartoon', 40),
('22222222-2222-2222-2222-000000000605', 'cc_box', 'CC Box', 50),
('22222222-2222-2222-2222-000000000606', 'eals', 'EALS', 60),
('22222222-2222-2222-2222-000000000607', 'raw_materials', 'Raw Materials', 70),
('22222222-2222-2222-2222-000000000608', 'other', 'Other', 99)
on conflict (code) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Material catalog
-- ---------------------------------------------------------------------------
create table if not exists finance_materials (
  id             uuid primary key default gen_random_uuid(),
  material_code  text,
  material_name  text not null,
  category_id    uuid references finance_material_categories(id) on delete set null,
  brand          text,
  default_uom    text not null default 'Nos',
  notes          text,
  is_active      boolean not null default true,
  created_by     uuid references users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists idx_fm_cat on finance_materials(category_id, material_name);

-- ---------------------------------------------------------------------------
-- 4. Monthly / period stock statements
-- ---------------------------------------------------------------------------
create table if not exists finance_material_stock_periods (
  id               uuid primary key default gen_random_uuid(),
  unit_id          uuid references units_branches(id) on delete set null,
  branch_id        uuid references branches(id) on delete set null,
  brand_section    text,
  period_start     date,
  period_end       date not null,
  statement_label  text,
  status           text not null default 'draft' check (status in ('draft', 'reviewed', 'approved', 'locked')),
  excel_import_id  uuid references excel_imports(id) on delete set null,
  locked_at        timestamptz,
  locked_by        uuid references users(id) on delete set null,
  created_by       uuid references users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists idx_fmsp_unit_period on finance_material_stock_periods(unit_id, period_end, status);
create index if not exists idx_fmsp_branch on finance_material_stock_periods(branch_id, period_end);

-- ---------------------------------------------------------------------------
-- 5. Material stock lines
-- ---------------------------------------------------------------------------
create table if not exists finance_material_stock_lines (
  id               uuid primary key default gen_random_uuid(),
  period_id        uuid not null references finance_material_stock_periods(id) on delete cascade,
  material_id      uuid references finance_materials(id) on delete set null,
  material_name    text not null,
  category_id      uuid references finance_material_categories(id) on delete set null,
  brand            text,
  bottle_size_ml   int,
  uom              text not null default 'Nos',
  opening_stock    numeric(18,4),
  received_qty     numeric(18,4),
  total_qty        numeric(18,4),
  production_qty   numeric(18,4),
  consumed_qty     numeric(18,4),
  transfer_qty     numeric(18,4),
  wastage_qty      numeric(18,4),
  wastage_pct      numeric(8,4),
  closing_stock    numeric(18,4),
  rate             numeric(18,6),
  basic_amount     numeric(18,4),
  gst_pct          numeric(8,4),
  gst_amount       numeric(18,4),
  freight_amount   numeric(18,4),
  total_amount     numeric(18,4),
  supplier_name    text,
  invoice_number   text,
  invoice_date     date,
  remarks          text,
  value_source     text not null default 'manual',
  calc_warnings    jsonb,
  row_ord          int not null default 0,
  created_by       uuid references users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists idx_fmsl_period on finance_material_stock_lines(period_id, row_ord);
create index if not exists idx_fmsl_material on finance_material_stock_lines(material_id);

-- ---------------------------------------------------------------------------
-- 6. Cost sheets
-- ---------------------------------------------------------------------------
create table if not exists finance_cost_sheets (
  id                 uuid primary key default gen_random_uuid(),
  cost_sheet_number  text,
  brand              text not null,
  product_name       text not null,
  mrp                numeric(14,2),
  bottle_type        text,
  effective_date     date,
  status             text not null default 'draft' check (status in ('draft', 'review', 'approved', 'archived')),
  version_no         int not null default 1,
  excel_import_id    uuid references excel_imports(id) on delete set null,
  calc_warnings      jsonb,
  approved_at        timestamptz,
  approved_by        uuid references users(id) on delete set null,
  created_by         uuid references users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists idx_fcs_brand on finance_cost_sheets(brand, product_name, effective_date);
create index if not exists idx_fcs_status on finance_cost_sheets(status, effective_date);

create table if not exists finance_cost_sheet_sizes (
  id             uuid primary key default gen_random_uuid(),
  cost_sheet_id  uuid not null references finance_cost_sheets(id) on delete cascade,
  size_code      text not null,
  size_label     text,
  sort_order     int not null default 0,
  unique (cost_sheet_id, size_code)
);

create table if not exists finance_cost_sheet_lines (
  id              uuid primary key default gen_random_uuid(),
  size_id         uuid not null references finance_cost_sheet_sizes(id) on delete cascade,
  section         text not null,
  line_key        text,
  material_name   text not null,
  qty             numeric(18,6),
  rate            numeric(18,6),
  value_entered   numeric(18,4),
  value_computed  numeric(18,4),
  formula_status  text not null default 'unconfirmed',
  sort_order      int not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_fcsl_size on finance_cost_sheet_lines(size_id, section, sort_order);

create table if not exists finance_cost_sheet_versions (
  id             uuid primary key default gen_random_uuid(),
  cost_sheet_id  uuid not null references finance_cost_sheets(id) on delete cascade,
  version_no     int not null,
  snapshot       jsonb not null,
  change_note    text,
  created_by     uuid references users(id) on delete set null,
  created_at     timestamptz not null default now(),
  unique (cost_sheet_id, version_no)
);

create table if not exists finance_cost_sheet_rate_impacts (
  id             uuid primary key default gen_random_uuid(),
  cost_sheet_id  uuid not null references finance_cost_sheets(id) on delete cascade,
  stock_line_id  uuid references finance_material_stock_lines(id) on delete set null,
  material_name  text not null,
  old_rate       numeric(18,6),
  new_rate       numeric(18,6),
  status         text not null default 'pending' check (status in ('pending', 'applied', 'dismissed')),
  reviewed_by    uuid references users(id) on delete set null,
  reviewed_at    timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists idx_fcsri_sheet on finance_cost_sheet_rate_impacts(cost_sheet_id, status);

-- ---------------------------------------------------------------------------
-- 7. Cheques audit trail & additive columns
-- ---------------------------------------------------------------------------
create table if not exists cheque_status_history (
  id           bigint generated always as identity primary key,
  cheque_id    uuid not null references cheques(id) on delete cascade,
  from_status  text,
  to_status    text not null,
  changed_at   timestamptz not null default now(),
  changed_by   uuid references users(id) on delete set null,
  note         text,
  meta         jsonb
);
create index if not exists idx_csh_cheque on cheque_status_history(cheque_id, changed_at);

alter table cheques
  add column if not exists submitted_at timestamptz,
  add column if not exists submitted_by_user_id uuid references users(id) on delete set null,
  add column if not exists received_by_user_id uuid references users(id) on delete set null,
  add column if not exists purpose text,
  add column if not exists reference_number text,
  add column if not exists payee_name text;

-- ---------------------------------------------------------------------------
-- 8. Permissions for Materials & Cost Sheets
-- ---------------------------------------------------------------------------
alter table permissions drop constraint if exists permissions_action_check;
alter table permissions add constraint permissions_action_check check (action in ('view', 'create', 'update', 'delete', 'import', 'approve'));

insert into permissions (id, code, module, action, description) values
('22222222-2222-2222-2222-000000000701', 'materials.view', 'materials', 'view', 'View material stock periods and lines'),
('22222222-2222-2222-2222-000000000702', 'materials.create', 'materials', 'create', 'Create material stock entries'),
('22222222-2222-2222-2222-000000000703', 'materials.update', 'materials', 'update', 'Edit draft material stock'),
('22222222-2222-2222-2222-000000000704', 'materials.delete', 'materials', 'delete', 'Delete draft material stock'),
('22222222-2222-2222-2222-000000000705', 'materials.import', 'materials', 'import', 'Upload Excel for materials (when enabled)'),
('22222222-2222-2222-2222-000000000711', 'cost_sheets.view', 'cost_sheets', 'view', 'View cost sheets'),
('22222222-2222-2222-2222-000000000712', 'cost_sheets.create', 'cost_sheets', 'create', 'Create cost sheets'),
('22222222-2222-2222-2222-000000000713', 'cost_sheets.update', 'cost_sheets', 'update', 'Edit draft cost sheets'),
('22222222-2222-2222-2222-000000000714', 'cost_sheets.delete', 'cost_sheets', 'delete', 'Delete draft cost sheets'),
('22222222-2222-2222-2222-000000000715', 'cost_sheets.approve', 'cost_sheets', 'approve', 'Approve cost sheets'),
('22222222-2222-2222-2222-000000000716', 'cost_sheets.import', 'cost_sheets', 'import', 'Upload Excel for cost sheets (when enabled)')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r
cross join permissions p
where p.module in ('materials', 'cost_sheets')
  and r.code in ('super_admin', 'admin', 'accountant')
on conflict do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r
cross join permissions p
where p.module = 'materials' and p.action in ('view')
  and r.code = 'stock_manager'
on conflict do nothing;
