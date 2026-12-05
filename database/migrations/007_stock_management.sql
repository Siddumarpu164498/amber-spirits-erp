-- =====================================================================
-- Stock management: adjustments ledger, audits, alerts, transfer workflow
-- =====================================================================

-- ---------------------------------------------------------------------
-- Transfer workflow: pending → approved → dispatched → completed
-- (legacy pending→completed via confirm still supported in the API)
-- ---------------------------------------------------------------------

alter table stock_transfers drop constraint if exists stock_transfers_status_check;
alter table stock_transfers add constraint stock_transfers_status_check
  check (status in ('pending', 'approved', 'dispatched', 'completed', 'cancelled'));

alter table stock_transfers
  add column if not exists approved_by uuid references users(id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists dispatched_by uuid references users(id) on delete set null,
  add column if not exists dispatched_at timestamptz;

-- confirmed_by / confirmed_at remain the destination receive confirmation.

-- ---------------------------------------------------------------------
-- Stock adjustments header (one row per adjustment movement)
-- ---------------------------------------------------------------------

create table stock_adjustments (
  id                uuid primary key default gen_random_uuid(),
  branch_id         uuid not null references branches(id) on delete restrict,
  product_id        uuid not null references products(id) on delete restrict,
  adjustment_type   text not null check (adjustment_type in ('opening', 'adjustment', 'damage', 'expiry')),
  quantity_change   integer not null check (quantity_change <> 0),
  balance_after     integer not null check (balance_after >= 0),
  reason            text,
  movement_id       bigint references stock_movements(id) on delete set null,
  created_by        uuid references users(id) on delete set null,
  created_at        timestamptz not null default now()
);
create index idx_stock_adjustments_branch on stock_adjustments(branch_id, created_at desc);
create index idx_stock_adjustments_product on stock_adjustments(product_id, created_at desc);
create index idx_stock_adjustments_movement on stock_adjustments(movement_id) where movement_id is not null;

-- ---------------------------------------------------------------------
-- Physical stock audits
-- ---------------------------------------------------------------------

create table stock_audits (
  id             uuid primary key default gen_random_uuid(),
  audit_number   text not null unique,
  branch_id      uuid not null references branches(id) on delete restrict,
  status         text not null default 'draft'
                 check (status in ('draft', 'in_progress', 'completed', 'cancelled')),
  counted_by     uuid references users(id) on delete set null,
  reviewed_by    uuid references users(id) on delete set null,
  started_at     timestamptz,
  completed_at   timestamptz,
  notes          text,
  created_by     uuid references users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index idx_stock_audits_branch on stock_audits(branch_id, created_at desc);
create index idx_stock_audits_status on stock_audits(status);

create table stock_audit_items (
  id                 uuid primary key default gen_random_uuid(),
  audit_id           uuid not null references stock_audits(id) on delete cascade,
  product_id         uuid not null references products(id) on delete restrict,
  system_quantity    integer not null check (system_quantity >= 0),
  counted_quantity   integer check (counted_quantity is null or counted_quantity >= 0),
  variance           integer generated always as (counted_quantity - system_quantity) stored,
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (audit_id, product_id)
);
create index idx_stock_audit_items_audit on stock_audit_items(audit_id);

-- ---------------------------------------------------------------------
-- Persistent low / out-of-stock alerts (deduped per branch+product+type)
-- ---------------------------------------------------------------------

create table stock_alerts (
  id                uuid primary key default gen_random_uuid(),
  branch_id         uuid not null references branches(id) on delete restrict,
  product_id        uuid not null references products(id) on delete restrict,
  alert_type        text not null check (alert_type in ('low_stock', 'out_of_stock')),
  quantity          integer not null check (quantity >= 0),
  reorder_level     integer not null default 0 check (reorder_level >= 0),
  status            text not null default 'open'
                    check (status in ('open', 'acknowledged', 'resolved')),
  dedupe_key        text not null unique,
  created_at        timestamptz not null default now(),
  resolved_at       timestamptz,
  acknowledged_by   uuid references users(id) on delete set null
);
create index idx_stock_alerts_branch_status on stock_alerts(branch_id, status, created_at desc);
create index idx_stock_alerts_product on stock_alerts(product_id);

-- ---------------------------------------------------------------------
-- Triggers + RLS for new tables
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
