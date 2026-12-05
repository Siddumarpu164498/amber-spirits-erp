-- =====================================================================
-- Amber Spirits Pvt. Ltd. company profile and website branding defaults.
-- Safe to re-run: only fills empty fields so later CMS edits are kept.
-- =====================================================================

insert into website_settings (setting_key, value) values (
  'company_profile',
  '{
    "name": "Amber Spirits Pvt. Ltd.",
    "legal_name": "AMBER SPIRITS PVT. LTD.",
    "gstin": null,
    "address": "Plot No.95, Kakateeya Hills, Road No.2, Madhapur, Hyderabad, Telangana 500081",
    "phone": null,
    "email": null
  }'::jsonb
)
on conflict (setting_key) do update set value =
  website_settings.value
  || jsonb_strip_nulls(jsonb_build_object(
    'name', case when coalesce(website_settings.value->>'name', '') = '' then excluded.value->>'name' else null end,
    'legal_name', case when coalesce(website_settings.value->>'legal_name', '') = '' then excluded.value->>'legal_name' else null end,
    'address', case when coalesce(website_settings.value->>'address', '') = '' then excluded.value->>'address' else null end
  ));

-- Website branding page: seed draft (and published, if nothing is live yet).
update website_pages
   set draft = draft || jsonb_build_object(
          'site_name', coalesce(nullif(draft->>'site_name', ''), 'Amber Spirits'),
          'tagline', coalesce(nullif(draft->>'tagline', ''), 'Fine spirits & wine, served with care'),
          'logo_url', coalesce(nullif(draft->>'logo_url', ''), '/branding/amber-spirits-crest.png'),
          'footer_text', coalesce(nullif(draft->>'footer_text', ''),
            'Amber Spirits Pvt. Ltd. · Regd. Office: Plot No.95, Kakateeya Hills, Road No.2, Madhapur, Hyderabad, Telangana 500081')
        ),
       draft_updated_at = coalesce(draft_updated_at, now())
 where page_key = 'branding';

update website_pages
   set published = coalesce(published, '{}'::jsonb) || jsonb_build_object(
          'site_name', coalesce(nullif(published->>'site_name', ''), 'Amber Spirits'),
          'tagline', coalesce(nullif(published->>'tagline', ''), 'Fine spirits & wine, served with care'),
          'logo_url', coalesce(nullif(published->>'logo_url', ''), '/branding/amber-spirits-crest.png'),
          'footer_text', coalesce(nullif(published->>'footer_text', ''),
            'Amber Spirits Pvt. Ltd. · Regd. Office: Plot No.95, Kakateeya Hills, Road No.2, Madhapur, Hyderabad, Telangana 500081')
        ),
       status = case when status = 'draft' then 'published' else status end,
       published_at = coalesce(published_at, now()),
       has_unpublished_changes = false,
       version = greatest(version, 1)
 where page_key = 'branding';

-- Compliance licence holder defaults to the company when empty.
update website_settings
   set value = value || jsonb_build_object(
     'licence_holder', coalesce(nullif(value->>'licence_holder', ''), 'Amber Spirits Pvt. Ltd.'),
     'licence_state', coalesce(nullif(value->>'licence_state', ''), 'Telangana')
   )
 where setting_key = 'compliance';
