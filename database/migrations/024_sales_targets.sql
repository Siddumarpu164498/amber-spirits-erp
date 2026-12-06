-- Sales Targets & Beat Plan.
-- Monthly case targets per government depot (optionally per sales person and/or brand), compared with
-- actual offtake from the government depot sheets (government_report_entries), plus field visit planning.

insert into permissions (code, module, action, description)
select m.module || '.' || a.action, m.module, a.action, initcap(a.action) || ' ' || m.label
from (values ('sales_targets', 'sales targets & beat plan')) as m(module, label)
cross join (values ('view'), ('create'), ('update'), ('delete')) as a(action)
on conflict (code) do nothing;

-- Super Admin / Admin: everything (super_admin also bypasses checks in code).
insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code in ('super_admin', 'admin')
   and p.module = 'sales_targets'
on conflict do nothing;

-- Sales (cashier): see targets/achievement, plan and complete their own visits.
insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code = 'cashier'
   and p.code in ('sales_targets.view', 'sales_targets.create')
on conflict do nothing;

-- Finance (accountant): read only.
insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code = 'accountant'
   and p.code = 'sales_targets.view'
on conflict do nothing;

create table if not exists depot_sales_targets (
  id            uuid primary key default gen_random_uuid(),
  period_year   int not null check (period_year between 2000 and 2100),
  period_month  int not null check (period_month between 1 and 12),
  user_id       uuid references users(id) on delete cascade,
  depot_id      uuid not null references government_depots(id) on delete restrict,
  brand_id      uuid references government_brands(id) on delete restrict,
  target_cases  numeric(12, 2) not null check (target_cases > 0),
  notes         text,
  created_by    uuid references users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- One target per month × depot × sales person (or depot level) × brand (or all brands).
create unique index if not exists uq_depot_sales_targets_scope on depot_sales_targets (
  period_year,
  period_month,
  depot_id,
  coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid),
  coalesce(brand_id, '00000000-0000-0000-0000-000000000000'::uuid)
);
create index if not exists idx_depot_sales_targets_period on depot_sales_targets (period_year, period_month);
create index if not exists idx_depot_sales_targets_user on depot_sales_targets (user_id);

create table if not exists beat_plan_visits (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references users(id) on delete cascade,
  depot_id        uuid not null references government_depots(id) on delete restrict,
  outlet_name     text,
  planned_date    date not null,
  status          text not null default 'planned' check (status in ('planned', 'visited', 'missed', 'cancelled')),
  visited_at      timestamptz,
  outcome         text,
  follow_up_date  date,
  created_by      uuid references users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_beat_plan_visits_user_date on beat_plan_visits (user_id, planned_date);
create index if not exists idx_beat_plan_visits_depot on beat_plan_visits (depot_id);
create index if not exists idx_beat_plan_visits_date on beat_plan_visits (planned_date);

drop trigger if exists trg_depot_sales_targets_updated_at on depot_sales_targets;
create trigger trg_depot_sales_targets_updated_at before update on depot_sales_targets
  for each row execute function set_updated_at();

drop trigger if exists trg_beat_plan_visits_updated_at on beat_plan_visits;
create trigger trg_beat_plan_visits_updated_at before update on beat_plan_visits
  for each row execute function set_updated_at();

-- Match the rest of the schema (RLS on, no policies; the application connects as the owner).
alter table depot_sales_targets enable row level security;
alter table beat_plan_visits enable row level security;
