-- Depot Supply & Dispatch: consignments sent from a manufacturing unit (branch) to a state beverages
-- corporation depot (TSBCL / APSBCL) against a depot indent, moving under an excise transport permit.
-- Workflow: draft -> dispatched -> delivered | rejected; draft | dispatched -> cancelled.

insert into permissions (code, module, action, description)
select m.module || '.' || a.action, m.module, a.action, initcap(a.action) || ' ' || m.label
from (values ('depot_supply', 'depot supply & dispatch')) as m(module, label)
cross join (values ('view'), ('create'), ('update'), ('delete')) as a(action)
on conflict (code) do nothing;

-- Super Admin / Admin: everything. Stock (stock_manager) runs warehouse dispatches.
insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code in ('super_admin', 'admin', 'stock_manager')
   and p.module = 'depot_supply'
on conflict do nothing;

-- Finance (accountant) and Sales (cashier): read-only.
insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code in ('accountant', 'cashier')
   and p.code = 'depot_supply.view'
on conflict do nothing;

create table if not exists depot_dispatches (
  id                       uuid primary key default gen_random_uuid(),
  dispatch_number          text not null unique,
  branch_id                uuid not null references branches(id) on delete restrict,
  depot_id                 uuid not null references government_depots(id) on delete restrict,
  indent_number            text,
  indent_date              date,
  transport_permit_number  text,
  permit_valid_until       date,
  vehicle_id               uuid references vehicles(id) on delete set null,
  vehicle_number           text,
  driver_name              text,
  driver_phone             text,
  dispatch_date            date,
  expected_delivery_date   date,
  delivered_on             date,
  received_by              text,
  status                   text not null default 'draft'
                           check (status in ('draft', 'dispatched', 'delivered', 'rejected', 'cancelled')),
  total_cases              int not null default 0 check (total_cases >= 0),
  notes                    text,
  cancel_reason            text,
  rejection_reason         text,
  dispatched_by            uuid references users(id) on delete set null,
  dispatched_at            timestamptz,
  created_by               uuid references users(id) on delete set null,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  check (permit_valid_until is null or dispatch_date is null or permit_valid_until >= dispatch_date),
  check (delivered_on is null or dispatch_date is null or delivered_on >= dispatch_date)
);

create index if not exists idx_depot_dispatches_branch_status on depot_dispatches(branch_id, status);
create index if not exists idx_depot_dispatches_depot on depot_dispatches(depot_id, dispatch_date);
create index if not exists idx_depot_dispatches_dispatch_date on depot_dispatches(dispatch_date);
create index if not exists idx_depot_dispatches_status on depot_dispatches(status);
create index if not exists idx_depot_dispatches_created on depot_dispatches(created_at desc);
create index if not exists idx_depot_dispatches_indent on depot_dispatches(indent_number);
create index if not exists idx_depot_dispatches_permit on depot_dispatches(transport_permit_number);
create index if not exists idx_depot_dispatches_vehicle on depot_dispatches(vehicle_id);

create table if not exists depot_dispatch_items (
  id                uuid primary key default gen_random_uuid(),
  dispatch_id       uuid not null references depot_dispatches(id) on delete cascade,
  brand_id          uuid not null references government_brands(id) on delete restrict,
  pack_size_ml      int not null check (pack_size_ml > 0),
  cases             int not null check (cases > 0),
  bottles_per_case  int not null check (bottles_per_case > 0),
  batch_number      text,
  created_at        timestamptz not null default now()
);

-- One line per brand + pack size + batch in a dispatch (a missing batch number counts as one batch).
create unique index if not exists uq_depot_dispatch_items_line
  on depot_dispatch_items (dispatch_id, brand_id, pack_size_ml, coalesce(batch_number, ''));
create index if not exists idx_depot_dispatch_items_brand on depot_dispatch_items(brand_id);

drop trigger if exists trg_depot_dispatches_updated_at on depot_dispatches;
create trigger trg_depot_dispatches_updated_at before update on depot_dispatches
  for each row execute function set_updated_at();
