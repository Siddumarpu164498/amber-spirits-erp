-- Bottling Batch Log: excise traceability of every bottling run by batch number and bottling date
-- at the production units (Ongole / Chebrole / Vijayawada). Complements the daily Units sheets (011).

insert into permissions (code, module, action, description)
select m.module || '.' || a.action, m.module, a.action, initcap(a.action) || ' ' || m.label
from (values ('batches', 'bottling batches')) as m(module, label)
cross join (values ('view'), ('create'), ('update'), ('delete')) as a(action)
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code in ('super_admin', 'admin')
   and p.module = 'batches'
on conflict do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code = 'stock_manager'
   and p.code in ('batches.view', 'batches.create', 'batches.update')
on conflict do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code = 'accountant'
   and p.code = 'batches.view'
on conflict do nothing;

create table if not exists bottling_batches (
  id                uuid primary key default gen_random_uuid(),
  batch_number      text not null unique check (length(batch_number) between 3 and 40),
  unit_id           uuid not null references units_branches(id) on delete restrict,
  brand_id          uuid not null references units_brands(id) on delete restrict,
  size_code         text not null references units_sizes(code) on delete restrict,
  bottling_date     date not null,
  line_name         text,
  shift             text check (shift in ('morning', 'afternoon', 'night')),
  blend_reference   text,
  strength_percent  numeric(5, 2) check (strength_percent between 0 and 100),
  planned_cases     int check (planned_cases >= 0),
  bottles_per_case  int not null check (bottles_per_case > 0),
  cases_produced    int not null default 0 check (cases_produced >= 0),
  loose_bottles     int not null default 0 check (loose_bottles >= 0),
  rejected_bottles  int not null default 0 check (rejected_bottles >= 0),
  wastage_percent   numeric(6, 2) not null default 0 check (wastage_percent between 0 and 100),
  qc_status         text not null default 'pending' check (qc_status in ('pending', 'passed', 'failed', 'on_hold')),
  qc_remarks        text,
  qc_by             uuid references users(id) on delete set null,
  qc_at             timestamptz,
  status            text not null default 'in_progress' check (status in ('in_progress', 'completed', 'cancelled')),
  completed_by      uuid references users(id) on delete set null,
  completed_at      timestamptz,
  cancelled_by      uuid references users(id) on delete set null,
  cancelled_at      timestamptz,
  cancel_reason     text,
  notes             text,
  created_by        uuid references users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

comment on table bottling_batches is 'Bottling batch log per production unit (excise traceability by batch and bottling date).';

create index if not exists idx_bottling_batches_unit_date on bottling_batches (unit_id, bottling_date);
create index if not exists idx_bottling_batches_brand on bottling_batches (brand_id);
create index if not exists idx_bottling_batches_status on bottling_batches (status, qc_status);

drop trigger if exists trg_bottling_batches_updated_at on bottling_batches;
create trigger trg_bottling_batches_updated_at before update on bottling_batches
  for each row execute function set_updated_at();

-- Auto-numbering counters: one row per prefix (e.g. 'BT-ONG-2612'), locked by the upsert until commit.
create table if not exists bottling_batch_sequences (
  prefix      text primary key,
  last_value  int not null default 0
);

-- Same hardening as the other application tables (the API connects as the table owner).
alter table bottling_batches enable row level security;
alter table bottling_batch_sequences enable row level security;
