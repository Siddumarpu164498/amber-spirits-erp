-- =====================================================================
-- Migration 021: Licence & Compliance Register
-- Statutory licences / registrations with expiry tracking and renewal chains.
-- Status (valid / expiring / expired) is computed in queries, never stored.
-- =====================================================================

-- ---------------------------------------------------------------------------
-- 1. Permissions
-- ---------------------------------------------------------------------------
insert into permissions (code, module, action, description)
select m.module || '.' || a.action, m.module, a.action, initcap(a.action) || ' ' || m.label
from (values ('compliance', 'licences & compliance')) as m(module, label)
cross join (values ('view'), ('create'), ('update'), ('delete')) as a(action)
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code in ('super_admin', 'admin')
   and p.module = 'compliance'
on conflict do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code = 'accountant'
   and p.code in ('compliance.view', 'compliance.create', 'compliance.update')
on conflict do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id
  from roles r
  cross join permissions p
 where r.code = 'stock_manager'
   and p.code = 'compliance.view'
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Register
-- ---------------------------------------------------------------------------
create table if not exists compliance_documents (
  id                 uuid primary key default gen_random_uuid(),
  branch_id          uuid references branches(id) on delete restrict,
  doc_type           text not null check (doc_type in (
                       'excise_licence', 'bottling_licence', 'brand_label_registration', 'fssai', 'pollution_control',
                       'factory_licence', 'trade_licence', 'gst', 'transport_permit', 'other')),
  title              text not null,
  reference_number   text,
  issuing_authority  text,
  issued_on          date,
  valid_from         date,
  expires_on         date,
  renewal_lead_days  int not null default 30 check (renewal_lead_days between 1 and 365),
  notes              text,
  renewed_from_id    uuid references compliance_documents(id) on delete restrict,
  is_archived        boolean not null default false,
  created_by         uuid references users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint compliance_documents_dates_check check (expires_on is null or valid_from is null or expires_on >= valid_from)
);

create index if not exists idx_compliance_documents_expires_on on compliance_documents(expires_on);
create index if not exists idx_compliance_documents_branch on compliance_documents(branch_id);
create index if not exists idx_compliance_documents_renewed_from on compliance_documents(renewed_from_id);

drop trigger if exists trg_compliance_documents_updated_at on compliance_documents;
create trigger trg_compliance_documents_updated_at
  before update on compliance_documents
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. Allow scanned licences to be attached through the documents API.
--    Rebuilds the entity_type check from whatever values it currently allows
--    (other migrations may have added their own) plus 'compliance_document'.
-- ---------------------------------------------------------------------------
do $$
declare
  con record;
  allowed text[] := array['compliance_document'];
  val text;
  found_check boolean := false;
begin
  for con in
    select c.conname, pg_get_constraintdef(c.oid) as def
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
     where t.relname = 'documents'
       and c.contype = 'c'
       and pg_get_constraintdef(c.oid) like '%entity_type%'
  loop
    for val in select (regexp_matches(con.def, '''([^'']+)''', 'g'))[1] loop
      if not val = any(allowed) then
        allowed := allowed || val;
      end if;
    end loop;
    found_check := true;
    execute format('alter table documents drop constraint %I', con.conname);
  end loop;

  -- Only re-add when a check existed; if none exists, any entity type is already allowed.
  if found_check then
    execute format(
      'alter table documents add constraint documents_entity_type_check check (entity_type = any (%L::text[]))',
      allowed
    );
  end if;
end $$;
