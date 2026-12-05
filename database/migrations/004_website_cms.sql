-- =====================================================================
-- Customer website: CMS pages (draft / published), banners & announcements,
-- product and branch publication, licence / compliance configuration,
-- publication history, age-verification log and contact enquiries.
-- =====================================================================

-- ---------------------------------------------------------------------
-- CMS pages. Editors change `draft`; publishing copies it to `published`.
-- The website only ever reads `published` (null = not visible).
-- ---------------------------------------------------------------------
create table website_pages (
  page_key                text primary key
                          check (page_key in ('branding', 'home', 'about', 'contact', 'store_info', 'terms', 'privacy', 'legal')),
  draft                   jsonb not null default '{}'::jsonb,
  published               jsonb,
  status                  text not null default 'draft' check (status in ('draft', 'published', 'unpublished')),
  has_unpublished_changes boolean not null default false,
  version                 integer not null default 0,
  draft_updated_by        uuid references users(id) on delete set null,
  draft_updated_at        timestamptz,
  published_by            uuid references users(id) on delete set null,
  published_at            timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

insert into website_pages (page_key) values
  ('branding'), ('home'), ('about'), ('contact'), ('store_info'), ('terms'), ('privacy'), ('legal');

-- ---------------------------------------------------------------------
-- Homepage banners, announcements and offers. Editing a published item
-- returns it to draft so every public change passes through "publish".
-- ---------------------------------------------------------------------
create table website_announcements (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('banner', 'announcement', 'offer')),
  title         text not null check (length(trim(title)) > 0),
  body          text,
  image_url     text,
  link_url      text,
  branch_id     uuid references branches(id) on delete cascade,
  starts_on     date,
  ends_on       date,
  sort_order    integer not null default 0,
  status        text not null default 'draft' check (status in ('draft', 'published', 'unpublished')),
  published_by  uuid references users(id) on delete set null,
  published_at  timestamptz,
  created_by    uuid references users(id) on delete set null,
  updated_by    uuid references users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint ck_announcement_dates check (starts_on is null or ends_on is null or ends_on >= starts_on)
);
create index idx_website_announcements_status on website_announcements(status, kind);

-- ---------------------------------------------------------------------
-- Product publication. A product is listed only when it is active, published
-- here, not restricted and its type is not hidden by the compliance settings.
-- ---------------------------------------------------------------------
create table website_products (
  product_id          uuid primary key references products(id) on delete cascade,
  is_published        boolean not null default false,
  public_description  text,
  is_featured         boolean not null default false,
  sort_order          integer not null default 0,
  is_restricted       boolean not null default false,
  restriction_note    text,
  published_by        uuid references users(id) on delete set null,
  published_at        timestamptz,
  updated_by          uuid references users(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint ck_restricted_not_published check (not (is_restricted and is_published))
);
create index idx_website_products_published on website_products(is_published) where is_published;

-- ---------------------------------------------------------------------
-- Branch publication. `public_hours` are the approved timings shown on the
-- website; changes made by branch-level staff wait in `pending_hours`.
-- ---------------------------------------------------------------------
create table website_branches (
  branch_id             uuid primary key references branches(id) on delete cascade,
  is_published          boolean not null default false,
  public_description    text,
  latitude              numeric(9,6) check (latitude between -90 and 90),
  longitude             numeric(9,6) check (longitude between -180 and 180),
  map_url               text,
  show_availability     boolean not null default false,
  public_hours          jsonb,
  pending_hours         jsonb,
  pending_note          text,
  pending_requested_by  uuid references users(id) on delete set null,
  pending_requested_at  timestamptz,
  special_closures      jsonb not null default '[]'::jsonb,
  published_by          uuid references users(id) on delete set null,
  published_at          timestamptz,
  updated_by            uuid references users(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint ck_branch_coordinates check ((latitude is null) = (longitude is null))
);

-- ---------------------------------------------------------------------
-- Publication history: every publish / unpublish / approval on the website.
-- ---------------------------------------------------------------------
create table website_publications (
  id            uuid primary key default gen_random_uuid(),
  entity_type   text not null check (entity_type in ('page', 'announcement', 'product', 'branch', 'branch_hours', 'compliance')),
  entity_key    text not null,
  entity_label  text,
  action        text not null check (action in ('publish', 'unpublish', 'update', 'request', 'approve', 'reject', 'restore')),
  version       integer,
  snapshot      jsonb,
  user_id       uuid references users(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index idx_website_publications_entity on website_publications(entity_type, entity_key, created_at desc);
create index idx_website_publications_created on website_publications(created_at desc);

-- ---------------------------------------------------------------------
-- Age-verification audit log. No name or full date of birth is stored:
-- only the outcome, the declared age, the threshold in force and a salted
-- hash of the visitor's IP address.
-- ---------------------------------------------------------------------
create table age_verifications (
  id            uuid primary key default gen_random_uuid(),
  outcome       text not null check (outcome in ('verified', 'underage')),
  declared_age  integer not null check (declared_age between 0 and 150),
  minimum_age   integer not null,
  ip_hash       text,
  user_agent    text,
  created_at    timestamptz not null default now()
);
create index idx_age_verifications_created on age_verifications(created_at desc);

-- ---------------------------------------------------------------------
-- Contact-us enquiries submitted from the website.
-- ---------------------------------------------------------------------
create table website_enquiries (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  email       text,
  phone       text,
  subject     text,
  message     text not null,
  branch_id   uuid references branches(id) on delete set null,
  status      text not null default 'new' check (status in ('new', 'in_progress', 'closed')),
  ip_hash     text,
  handled_by  uuid references users(id) on delete set null,
  handled_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint ck_enquiry_contact check (email is not null or phone is not null)
);
create index idx_website_enquiries_status on website_enquiries(status, created_at desc);

-- Licence / compliance configuration. Conservative defaults: prices, stock
-- availability and offers stay hidden until the business enables them.
insert into website_settings (setting_key, value) values ('compliance', '{}'::jsonb)
on conflict (setting_key) do nothing;

-- ---------------------------------------------------------------------
-- Change notifications: the API LISTENs on `website_changed` to invalidate
-- its public cache and push live updates to open website tabs.
-- ---------------------------------------------------------------------
create or replace function notify_website_change() returns trigger language plpgsql as $$
begin
  perform pg_notify('website_changed', tg_table_name);
  return null;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['products', 'product_categories', 'branches', 'website_pages', 'website_announcements',
                           'website_products', 'website_branches', 'website_settings']
  loop
    execute format('create trigger trg_%1$s_website_notify after insert or update or delete on %1$I
                    for each statement execute function notify_website_change()', t);
  end loop;

  foreach t in array array['website_pages', 'website_announcements', 'website_products', 'website_branches',
                           'website_enquiries']
  loop
    execute format('create trigger trg_%1$s_updated_at before update on %1$I for each row execute function set_updated_at()', t);
  end loop;

  foreach t in array array['website_pages', 'website_announcements', 'website_products', 'website_branches',
                           'website_publications', 'age_verifications', 'website_enquiries']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end;
$$;

-- Branch managers maintain their branch's website details and request timing
-- changes; publishing decisions stay with company-wide roles.
insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r join permissions p on p.code in ('website.view', 'website.update')
where r.code = 'branch_manager'
on conflict do nothing;
