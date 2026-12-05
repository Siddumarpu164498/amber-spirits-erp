-- Uploaded files (product / website images, avatars, private documents, Excel import originals)
-- stored inside PostgreSQL, so data and files share one database, one backup and one pgAdmin view.
-- Public images are served at /api/files/public/<object_path>; private files only through
-- permission-checked routes (documents API).
create table if not exists stored_files (
  id           uuid primary key default gen_random_uuid(),
  object_path  text not null unique check (length(object_path) between 3 and 512),
  mime_type    text not null,
  size_bytes   integer not null check (size_bytes >= 0),
  is_public    boolean not null default false,
  content      bytea not null,
  created_at   timestamptz not null default now()
);

comment on table stored_files is 'Uploaded file contents. Public rows are served at /api/files/public/<object_path>.';
