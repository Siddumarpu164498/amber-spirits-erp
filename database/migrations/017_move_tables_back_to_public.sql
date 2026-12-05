-- Reverts 016: keep every application table in the single `public` schema (one flat list in pgAdmin).
-- Moves each table back with its indexes, constraints, triggers and owned sequences; data is unchanged.
do $$
declare
  rec record;
begin
  for rec in
    select n.nspname as schema_name, c.relname as table_name
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p')
       and n.nspname in ('auth', 'sales', 'stock', 'finance', 'hr', 'fleet', 'government', 'website', 'system')
  loop
    execute format('alter table %I.%I set schema public', rec.schema_name, rec.table_name);
  end loop;

  -- Restore the default search_path for every new session.
  execute format('alter database %I reset search_path', current_database());
end $$;

-- `restrict` (the default) refuses to drop a schema that still contains anything.
drop schema if exists auth;
drop schema if exists sales;
drop schema if exists stock;
drop schema if exists finance;
drop schema if exists hr;
drop schema if exists fleet;
drop schema if exists government;
drop schema if exists website;
drop schema if exists system;

set search_path = "$user", public;
