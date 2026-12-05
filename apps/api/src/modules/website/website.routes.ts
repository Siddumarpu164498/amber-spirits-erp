import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { pool, query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { imageUpload } from '../../middleware/upload.js';
import { logActivity } from '../../services/activity.service.js';
import { notifyAdminsAndBranch, notifyUsers } from '../../services/notification.service.js';
import { getCompanyProfile } from '../../services/settings.service.js';
import { uploadImage } from '../../services/storage.service.js';
import {
  PAGE_KEYS,
  RESTRICTED_FEATURES,
  assertNoProhibitedTerms,
  complianceSchema,
  getCompliance,
  invalidateWebsiteCache,
  pageSchemas,
  recordPublication,
  safeUrl,
  syncBranchHours,
  type PageKey,
} from '../../services/website.service.js';
import type { AuthContext } from '../../types/auth.js';

const router = Router();

const PAGE_LABELS: Record<PageKey, string> = {
  branding: 'Logo & branding', home: 'Homepage', about: 'About us', contact: 'Contact us', store_info: 'Store information',
  terms: 'Terms & conditions', privacy: 'Privacy policy', legal: 'Legal information',
};

/** Publishing decisions affect every branch, so they are reserved for company-wide roles. */
function assertPublisher(auth: AuthContext) {
  if (!auth.isCompanyWide) throw forbidden('Only company-wide administrators can change what is published on the website');
}

const pageKey = z.enum(PAGE_KEYS);
const idParam = (req: Request, name = 'id') => parse(uuidParam, req.params[name]);

// ---------------------------------------------------------------------------
// Overview & history
// ---------------------------------------------------------------------------

router.get('/overview', requirePermission('website.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, undefined);
  const [pages, counts, recent, compliance] = await Promise.all([
    query(
      `select page_key, status, has_unpublished_changes, version, published_at, draft_updated_at from website_pages order by page_key`,
    ),
    queryOne(
      `select
         (select count(*)::int from products p join website_products wp on wp.product_id = p.id where wp.is_published and p.is_active) as products_published,
         (select count(*)::int from products where is_active) as products_active,
         (select count(*)::int from website_products where is_restricted) as products_restricted,
         (select count(*)::int from website_branches wb join branches b on b.id = wb.branch_id where wb.is_published and b.status = 'active') as branches_published,
         (select count(*)::int from branches where status = 'active') as branches_active,
         (select count(*)::int from website_branches where pending_hours is not null and ($1::uuid[] is null or branch_id = any($1))) as pending_hours,
         (select count(*)::int from website_enquiries where status = 'new' and ($1::uuid[] is null or branch_id = any($1) or branch_id is null)) as new_enquiries,
         (select count(*)::int from website_announcements where status = 'published' and (ends_on is null or ends_on >= current_date)) as announcements_live,
         (select count(*)::int from age_verifications where created_at >= now() - interval '30 days' and outcome = 'verified') as age_verified_30d,
         (select count(*)::int from age_verifications where created_at >= now() - interval '30 days' and outcome = 'underage') as age_refused_30d`,
      [branchIds],
    ),
    query(
      `select h.id, h.entity_type, h.entity_key, h.entity_label, h.action, h.version, h.created_at, u.full_name as user_name
         from website_publications h left join users u on u.id = h.user_id
        order by h.created_at desc limit 10`,
    ),
    getCompliance(),
  ]);
  res.json({
    data: {
      pages: pages.map((page) => ({ ...page, label: PAGE_LABELS[page.page_key as PageKey] })),
      counts,
      recent,
      compliance: { ...compliance, restricted_features: RESTRICTED_FEATURES },
    },
  });
});

const historyQuery = paginationSchema.extend({
  entity_type: z.enum(['page', 'announcement', 'product', 'branch', 'branch_hours', 'compliance']).optional(),
  entity_key: z.string().max(100).optional(),
});

router.get('/history', requirePermission('website.view'), async (req, res) => {
  const filters = parse(historyQuery, req.query);
  res.json(
    await pagedQuery({
      select: `h.id, h.entity_type, h.entity_key, h.entity_label, h.action, h.version, h.snapshot, h.created_at, u.full_name as user_name`,
      from: `from website_publications h left join users u on u.id = h.user_id
             where ($1::text is null or h.entity_type = $1) and ($2::text is null or h.entity_key = $2)`,
      orderBy: 'h.created_at desc',
      params: [filters.entity_type ?? null, filters.entity_key ?? null],
      page: filters.page,
      pageSize: filters.pageSize,
    }),
  );
});

// ---------------------------------------------------------------------------
// CMS pages: draft -> preview -> publish / unpublish -> history / restore
// ---------------------------------------------------------------------------

async function loadPage(key: PageKey) {
  const page = await queryOne(
    `select p.page_key, p.draft, p.published, p.status, p.has_unpublished_changes, p.version,
            p.draft_updated_at, du.full_name as draft_updated_by_name, p.published_at, pu.full_name as published_by_name
       from website_pages p
       left join users du on du.id = p.draft_updated_by
       left join users pu on pu.id = p.published_by
      where p.page_key = $1`,
    [key],
  );
  if (!page) throw notFound('Page not found');
  const schema = pageSchemas[key];
  return { ...page, label: PAGE_LABELS[key], draft: schema.parse(page.draft ?? {}) };
}

router.get('/content', requirePermission('website.view'), async (_req, res) => {
  res.json({ data: await Promise.all(PAGE_KEYS.map(loadPage)) });
});

router.get('/content/:key', requirePermission('website.view'), async (req, res) => {
  res.json({ data: await loadPage(parse(pageKey, req.params.key)) });
});

router.put('/content/:key', requirePermission('website.update'), async (req, res) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  const key = parse(pageKey, req.params.key);
  const { content } = parse(z.object({ content: pageSchemas[key] }), req.body);
  await query(
    `update website_pages set draft = $2, draft_updated_by = $3, draft_updated_at = now(),
            has_unpublished_changes = (published is null or published <> $2::jsonb)
      where page_key = $1`,
    [key, JSON.stringify(content), auth.user.id],
  );
  await logActivity(req, { userId: auth.user.id, action: 'website.draft_saved', entityType: 'website_page', details: { page: key } });
  res.json({ data: await loadPage(key) });
});

router.post('/content/:key/publish', requirePermission('website.update'), async (req, res) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  const key = parse(pageKey, req.params.key);
  const page = await loadPage(key);
  assertNoProhibitedTerms(await getCompliance(), page.draft);
  await withTransaction(async (client) => {
    const row = await queryOne<{ version: number }>(
      `update website_pages set published = draft, status = 'published', has_unpublished_changes = false,
              version = version + 1, published_by = $2, published_at = now()
        where page_key = $1 returning version`,
      [key, auth.user.id],
      client,
    );
    await recordPublication(client, { entityType: 'page', entityKey: key, label: PAGE_LABELS[key], action: 'publish', version: row?.version, snapshot: page.draft, userId: auth.user.id });
    await logActivity(req, { userId: auth.user.id, action: 'website.page_published', entityType: 'website_page', details: { page: key, version: row?.version } }, client);
  });
  invalidateWebsiteCache('website_pages');
  res.json({ data: await loadPage(key) });
});

router.post('/content/:key/unpublish', requirePermission('website.update'), async (req, res) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  const key = parse(pageKey, req.params.key);
  await withTransaction(async (client) => {
    const row = await queryOne<{ version: number }>(
      `update website_pages set status = 'unpublished', published = null, has_unpublished_changes = true
        where page_key = $1 and status = 'published' returning version`,
      [key],
      client,
    );
    if (!row) throw conflict('This page is not published');
    await recordPublication(client, { entityType: 'page', entityKey: key, label: PAGE_LABELS[key], action: 'unpublish', version: row.version, userId: auth.user.id });
    await logActivity(req, { userId: auth.user.id, action: 'website.page_unpublished', entityType: 'website_page', details: { page: key } }, client);
  });
  invalidateWebsiteCache('website_pages');
  res.json({ data: await loadPage(key) });
});

router.get('/content/:key/history', requirePermission('website.view'), async (req, res) => {
  const key = parse(pageKey, req.params.key);
  res.json({
    data: await query(
      `select h.id, h.action, h.version, h.snapshot, h.created_at, u.full_name as user_name
         from website_publications h left join users u on u.id = h.user_id
        where h.entity_type = 'page' and h.entity_key = $1
        order by h.created_at desc limit 100`,
      [key],
    ),
  });
});

router.post('/content/:key/restore', requirePermission('website.update'), async (req, res) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  const key = parse(pageKey, req.params.key);
  const { publication_id } = parse(z.object({ publication_id: z.uuid() }), req.body);
  const entry = await queryOne<{ snapshot: unknown; version: number | null }>(
    `select snapshot, version from website_publications where id = $1 and entity_type = 'page' and entity_key = $2 and snapshot is not null`,
    [publication_id, key],
  );
  if (!entry) throw notFound('That version is not available');
  const content = pageSchemas[key].parse(entry.snapshot);
  await withTransaction(async (client) => {
    await query(
      `update website_pages set draft = $2, draft_updated_by = $3, draft_updated_at = now(),
              has_unpublished_changes = (published is null or published <> $2::jsonb)
        where page_key = $1`,
      [key, JSON.stringify(content), auth.user.id],
      client,
    );
    await recordPublication(client, { entityType: 'page', entityKey: key, label: PAGE_LABELS[key], action: 'restore', version: entry.version, userId: auth.user.id });
  });
  res.json({ data: await loadPage(key) });
});

/** Draft preview in the same shape as GET /public/site, for the website's preview mode. */
router.get('/preview', requirePermission('website.view'), async (_req, res) => {
  const [pages, announcements, compliance, company] = await Promise.all([
    query<{ page_key: PageKey; draft: unknown }>(`select page_key, draft from website_pages`),
    query(
      `select a.id, a.kind, a.title, a.body, a.image_url, a.link_url, a.starts_on, a.ends_on, a.branch_id, b.name as branch_name, a.status
         from website_announcements a left join branches b on b.id = a.branch_id
        where a.status in ('draft', 'published') and (a.ends_on is null or a.ends_on >= current_date)
        order by a.kind, a.sort_order, a.created_at desc`,
    ),
    getCompliance(),
    getCompanyProfile(),
  ]);
  const byKey: Record<string, Record<string, unknown>> = Object.fromEntries(
    pages.map((page) => [page.page_key, pageSchemas[page.page_key].parse(page.draft ?? {}) as Record<string, unknown>]),
  );
  res.json({
    data: {
      preview: true,
      branding: { site_name: company.name, ...byKey.branding },
      home: byKey.home,
      contact: byKey.contact,
      pages: byKey,
      announcements: compliance.offers_enabled ? announcements : announcements.filter((item) => item.kind !== 'offer'),
    },
  });
});

router.post('/images', requirePermission('website.update'), imageUpload.single('image'), async (req, res) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  if (!req.file) throw badRequest('Choose an image to upload');
  const { url } = await uploadImage('website', req.file);
  await logActivity(req, { userId: auth.user.id, action: 'website.image_uploaded', entityType: 'website', details: { url } });
  res.status(201).json({ data: { url } });
});

// ---------------------------------------------------------------------------
// Banners, announcements and offers
// ---------------------------------------------------------------------------

const announcementSchema = z.object({
  kind: z.enum(['banner', 'announcement', 'offer']),
  title: z.string().trim().min(2, 'Title is required').max(150),
  body: nullableText(2000),
  image_url: z.preprocess((v) => (v === '' ? null : v), safeUrl.nullable().optional()),
  link_url: z.preprocess((v) => (v === '' ? null : v), safeUrl.nullable().optional()),
  branch_id: z.preprocess((v) => (v === '' ? null : v), z.uuid().nullable().optional()),
  starts_on: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()),
  ends_on: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()),
  sort_order: z.coerce.number().int().min(0).max(1000).default(0),
}).refine((v) => !v.starts_on || !v.ends_on || v.ends_on >= v.starts_on, { message: 'End date must be on or after the start date', path: ['ends_on'] });

const ANNOUNCEMENT_SELECT = `a.*, b.name as branch_name, cu.full_name as created_by_name, pu.full_name as published_by_name
  from website_announcements a
  left join branches b on b.id = a.branch_id
  left join users cu on cu.id = a.created_by
  left join users pu on pu.id = a.published_by`;

router.get('/announcements', requirePermission('website.view'), async (req, res) => {
  const filters = parse(z.object({ kind: z.enum(['banner', 'announcement', 'offer']).optional(), status: z.enum(['draft', 'published', 'unpublished']).optional() }), req.query);
  res.json({
    data: await query(
      `select ${ANNOUNCEMENT_SELECT}
        where ($1::text is null or a.kind = $1) and ($2::text is null or a.status = $2)
        order by a.kind, a.sort_order, a.created_at desc`,
      [filters.kind ?? null, filters.status ?? null],
    ),
  });
});

router.post('/announcements', requirePermission('website.create'), async (req, res) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  const body = parse(announcementSchema, req.body);
  const row = await queryOne<{ id: string }>(
    `insert into website_announcements (kind, title, body, image_url, link_url, branch_id, starts_on, ends_on, sort_order, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) returning id`,
    [body.kind, body.title, body.body ?? null, body.image_url ?? null, body.link_url ?? null, body.branch_id ?? null,
      body.starts_on ?? null, body.ends_on ?? null, body.sort_order, auth.user.id],
  );
  await logActivity(req, { userId: auth.user.id, action: 'website.announcement_created', entityType: 'website_announcement', entityId: row!.id, details: { kind: body.kind, title: body.title } });
  res.status(201).json({ data: await queryOne(`select ${ANNOUNCEMENT_SELECT} where a.id = $1`, [row!.id]) });
});

router.put('/announcements/:id', requirePermission('website.update'), async (req, res) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  const id = idParam(req);
  const body = parse(announcementSchema, req.body);
  const row = await queryOne<{ was_published: boolean }>(
    `update website_announcements a set kind = $2, title = $3, body = $4, image_url = $5, link_url = $6, branch_id = $7,
            starts_on = $8, ends_on = $9, sort_order = $10, updated_by = $11,
            status = case when a.status = 'published' then 'draft' else a.status end
       from website_announcements old where a.id = $1 and old.id = a.id
     returning old.status = 'published' as was_published`,
    [id, body.kind, body.title, body.body ?? null, body.image_url ?? null, body.link_url ?? null, body.branch_id ?? null,
      body.starts_on ?? null, body.ends_on ?? null, body.sort_order, auth.user.id],
  );
  if (!row) throw notFound('Announcement not found');
  if (row.was_published) {
    await recordPublication(pool, { entityType: 'announcement', entityKey: id, label: body.title, action: 'unpublish', snapshot: { reason: 'edited' }, userId: auth.user.id });
    invalidateWebsiteCache('website_announcements');
  }
  res.json({ data: await queryOne(`select ${ANNOUNCEMENT_SELECT} where a.id = $1`, [id]) });
});

const setAnnouncementState = (action: 'publish' | 'unpublish') => async (req: Request, res: Response) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  const id = idParam(req);
  const item = await queryOne<{ kind: string; title: string; body: string | null; status: string }>(
    `select kind, title, body, status from website_announcements where id = $1`, [id],
  );
  if (!item) throw notFound('Announcement not found');
  if (action === 'publish') {
    const compliance = await getCompliance();
    if (item.kind === 'offer' && !compliance.offers_enabled) {
      throw forbidden('Offers are disabled in the website compliance settings. Enable them only if your licence permits promotions.', 'OFFERS_DISABLED');
    }
    assertNoProhibitedTerms(compliance, [item.title, item.body]);
  } else if (item.status !== 'published') {
    throw conflict('This item is not published');
  }
  await withTransaction(async (client) => {
    await query(
      action === 'publish'
        ? `update website_announcements set status = 'published', published_by = $2, published_at = now() where id = $1`
        : `update website_announcements set status = 'unpublished' where id = $1`,
      action === 'publish' ? [id, auth.user.id] : [id],
      client,
    );
    await recordPublication(client, { entityType: 'announcement', entityKey: id, label: item.title, action, snapshot: action === 'publish' ? item : undefined, userId: auth.user.id });
  });
  invalidateWebsiteCache('website_announcements');
  res.json({ data: await queryOne(`select ${ANNOUNCEMENT_SELECT} where a.id = $1`, [id]) });
};

router.post('/announcements/:id/publish', requirePermission('website.update'), setAnnouncementState('publish'));
router.post('/announcements/:id/unpublish', requirePermission('website.update'), setAnnouncementState('unpublish'));

router.delete('/announcements/:id', requirePermission('website.delete'), async (req, res) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  const id = idParam(req);
  const row = await queryOne<{ title: string }>(`delete from website_announcements where id = $1 returning title`, [id]);
  if (!row) throw notFound('Announcement not found');
  await logActivity(req, { userId: auth.user.id, action: 'website.announcement_deleted', entityType: 'website_announcement', entityId: id, details: { title: row.title } });
  invalidateWebsiteCache('website_announcements');
  res.json({ data: { id } });
});

// ---------------------------------------------------------------------------
// Catalogue visibility
// ---------------------------------------------------------------------------

const productListQuery = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  category_id: z.uuid().optional(),
  visibility: z.enum(['published', 'unpublished', 'restricted', 'hidden_type', 'inactive']).optional(),
});

const WEBSITE_PRODUCT_SELECT = `p.id, p.sku, p.name, p.brand, p.product_type, p.volume_ml, p.image_url, p.is_active, p.mrp, p.selling_price,
  p.category_id, c.name as category_name, c.is_active as category_active,
  coalesce(wp.is_published, false) as is_published, wp.public_description, coalesce(wp.is_featured, false) as is_featured,
  coalesce(wp.sort_order, 0) as sort_order, coalesce(wp.is_restricted, false) as is_restricted, wp.restriction_note, wp.published_at,
  p.product_type = any($1::text[]) as type_hidden`;

router.get('/products', requirePermission('website.view'), async (req, res) => {
  const filters = parse(productListQuery, req.query);
  const compliance = await getCompliance();
  res.json(
    await pagedQuery({
      select: WEBSITE_PRODUCT_SELECT,
      from: `from products p left join website_products wp on wp.product_id = p.id left join product_categories c on c.id = p.category_id
             where ($2::text is null or p.name ilike '%' || $2 || '%' or p.sku ilike '%' || $2 || '%' or p.brand ilike '%' || $2 || '%')
               and ($3::uuid is null or p.category_id = $3)
               and (case $4::text
                      when 'published' then coalesce(wp.is_published, false) and p.is_active
                      when 'unpublished' then not coalesce(wp.is_published, false) and not coalesce(wp.is_restricted, false) and p.is_active
                      when 'restricted' then coalesce(wp.is_restricted, false)
                      when 'hidden_type' then p.product_type = any($1::text[])
                      when 'inactive' then not p.is_active
                      else true end)`,
      orderBy: 'coalesce(wp.is_published, false) desc, coalesce(wp.sort_order, 0), p.name',
      params: [compliance.hidden_product_types, filters.search ?? null, filters.category_id ?? null, filters.visibility ?? null],
      page: filters.page,
      pageSize: filters.pageSize,
    }),
  );
});

const websiteProductSchema = z.object({
  is_published: z.boolean().optional(),
  public_description: nullableText(3000),
  is_featured: z.boolean().optional(),
  sort_order: z.coerce.number().int().min(0).max(10000).optional(),
  is_restricted: z.boolean().optional(),
  restriction_note: nullableText(500),
});

async function updateWebsiteProduct(req: Request, auth: AuthContext, id: string, body: z.infer<typeof websiteProductSchema>) {
  const product = await queryOne<{ name: string; is_active: boolean; product_type: string; category_active: boolean | null }>(
    `select p.name, p.is_active, p.product_type, c.is_active as category_active
       from products p left join product_categories c on c.id = p.category_id where p.id = $1`,
    [id],
  );
  if (!product) throw notFound('Product not found');
  const current = await queryOne<{ is_published: boolean; is_restricted: boolean }>(
    `select is_published, is_restricted from website_products where product_id = $1`, [id],
  );
  const restricted = body.is_restricted ?? current?.is_restricted ?? false;
  let published = body.is_published ?? current?.is_published ?? false;
  if (restricted) published = false;
  if (published && !(current?.is_published ?? false)) {
    if (!product.is_active) throw badRequest(`${product.name} is inactive. Activate it before publishing.`);
    const compliance = await getCompliance();
    if (compliance.hidden_product_types.includes(product.product_type as never)) {
      throw badRequest(`Products of type "${product.product_type.replace(/_/g, ' ')}" are hidden by the compliance settings.`);
    }
    if (product.category_active === false) throw badRequest('The product category is inactive.');
    if (body.public_description) assertNoProhibitedTerms(compliance, body.public_description);
  }
  await withTransaction(async (client) => {
    await query(
      `insert into website_products (product_id, is_published, public_description, is_featured, sort_order, is_restricted, restriction_note,
                                     published_by, published_at, updated_by)
       values ($1, $2, $3, coalesce($4, false), coalesce($5, 0), $6, $7, case when $2 then $8::uuid end, case when $2 then now() end, $8)
       on conflict (product_id) do update set
         is_published = excluded.is_published,
         public_description = case when $9 then excluded.public_description else website_products.public_description end,
         is_featured = coalesce($4, website_products.is_featured),
         sort_order = coalesce($5, website_products.sort_order),
         is_restricted = excluded.is_restricted,
         restriction_note = case when $10 then excluded.restriction_note else website_products.restriction_note end,
         published_by = case when excluded.is_published and not website_products.is_published then $8 else website_products.published_by end,
         published_at = case when excluded.is_published and not website_products.is_published then now() else website_products.published_at end,
         updated_by = $8`,
      [id, published, body.public_description ?? null, body.is_featured ?? null, body.sort_order ?? null, restricted,
        body.restriction_note ?? null, auth.user.id, body.public_description !== undefined, body.restriction_note !== undefined],
      client,
    );
    const was = current?.is_published ?? false;
    if (was !== published) {
      await recordPublication(client, { entityType: 'product', entityKey: id, label: product.name, action: published ? 'publish' : 'unpublish', userId: auth.user.id });
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'website.product_updated', entityType: 'product', entityId: id,
      details: { is_published: published, is_restricted: restricted },
    }, client);
  });
}

router.put('/products/:id', requirePermission('website.update'), async (req, res) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  const id = idParam(req);
  await updateWebsiteProduct(req, auth, id, parse(websiteProductSchema, req.body));
  invalidateWebsiteCache('website_products');
  const compliance = await getCompliance();
  res.json({
    data: await queryOne(
      `select ${WEBSITE_PRODUCT_SELECT} from products p left join website_products wp on wp.product_id = p.id
         left join product_categories c on c.id = p.category_id where p.id = $2`,
      [compliance.hidden_product_types, id],
    ),
  });
});

router.post('/products/bulk', requirePermission('website.update'), async (req, res) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  const body = parse(z.object({ product_ids: z.array(z.uuid()).min(1).max(500), action: z.enum(['publish', 'unpublish', 'feature', 'unfeature']) }), req.body);
  const results: { id: string; ok: boolean; message?: string }[] = [];
  for (const id of body.product_ids) {
    try {
      const patch = body.action === 'publish' || body.action === 'unpublish'
        ? { is_published: body.action === 'publish' }
        : { is_featured: body.action === 'feature' };
      await updateWebsiteProduct(req, auth, id, patch);
      results.push({ id, ok: true });
    } catch (error) {
      results.push({ id, ok: false, message: (error as Error).message });
    }
  }
  invalidateWebsiteCache('website_products');
  res.json({ data: { updated: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok) } });
});

// ---------------------------------------------------------------------------
// Branch information & timings
// ---------------------------------------------------------------------------

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24-hour) format');
const dayHours = z.object({ closed: z.boolean(), open: time, close: time });
const hoursSchema = z.object({ mon: dayHours, tue: dayHours, wed: dayHours, thu: dayHours, fri: dayHours, sat: dayHours, sun: dayHours });

const WEBSITE_BRANCH_SELECT = `b.id, b.name, b.code, b.address_line, b.city, b.state, b.postal_code, b.phone, b.email, b.status,
  b.operating_hours, coalesce(wb.is_published, false) as is_published, wb.public_description, wb.latitude, wb.longitude, wb.map_url,
  coalesce(wb.show_availability, false) as show_availability, wb.public_hours, wb.pending_hours, wb.pending_note,
  wb.pending_requested_at, ru.full_name as pending_requested_by_name, coalesce(wb.special_closures, '[]'::jsonb) as special_closures,
  wb.published_at
  from branches b
  left join website_branches wb on wb.branch_id = b.id
  left join users ru on ru.id = wb.pending_requested_by`;

router.get('/branches', requirePermission('website.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  res.json({
    data: await query(`select ${WEBSITE_BRANCH_SELECT} where ($1::uuid[] is null or b.id = any($1)) order by b.name`, [branchIds]),
  });
});

const websiteBranchSchema = z.object({
  is_published: z.boolean().optional(),
  public_description: nullableText(2000),
  latitude: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().min(-90).max(90).nullable().optional()),
  longitude: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().min(-180).max(180).nullable().optional()),
  map_url: z.preprocess((v) => (v === '' ? null : v), safeUrl.nullable().optional()),
  show_availability: z.boolean().optional(),
  special_closures: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().trim().max(150).default('') })).max(60).optional(),
}).refine((v) => (v.latitude === undefined) === (v.longitude === undefined) && (v.latitude === null) === (v.longitude === null), {
  message: 'Give both latitude and longitude (or neither)', path: ['latitude'],
});

router.put('/branches/:id', requirePermission('website.update'), async (req, res) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  const id = idParam(req);
  const body = parse(websiteBranchSchema, req.body);
  const branch = await queryOne<{ name: string; status: string; operating_hours: unknown }>(
    `select name, status, operating_hours from branches where id = $1`, [id],
  );
  if (!branch) throw notFound('Branch not found');
  const current = await queryOne<{ is_published: boolean; public_hours: unknown }>(
    `select is_published, public_hours from website_branches where branch_id = $1`, [id],
  );
  const publishing = body.is_published === true && !(current?.is_published ?? false);
  if (publishing && branch.status !== 'active') throw badRequest('Only active branches can be published');
  if (body.public_description) assertNoProhibitedTerms(await getCompliance(), body.public_description);

  await withTransaction(async (client) => {
    await query(`insert into website_branches (branch_id) values ($1) on conflict do nothing`, [id], client);
    const has = (key: keyof typeof body) => body[key] !== undefined;
    await query(
      `update website_branches set
         is_published = coalesce($2, is_published),
         public_description = case when $3 then $4 else public_description end,
         latitude = case when $5 then $6 else latitude end,
         longitude = case when $5 then $7 else longitude end,
         map_url = case when $8 then $9 else map_url end,
         show_availability = coalesce($10, show_availability),
         special_closures = coalesce($11, special_closures),
         public_hours = case when $12 and public_hours is null then $13 else public_hours end,
         published_by = case when $12 then $14 else published_by end,
         published_at = case when $12 then now() else published_at end,
         updated_by = $14
       where branch_id = $1`,
      [id, body.is_published ?? null, has('public_description'), body.public_description ?? null, has('latitude'),
        body.latitude ?? null, body.longitude ?? null, has('map_url'), body.map_url ?? null, body.show_availability ?? null,
        body.special_closures ? JSON.stringify(body.special_closures) : null, publishing, JSON.stringify(branch.operating_hours), auth.user.id],
      client,
    );
    if (body.is_published !== undefined && body.is_published !== (current?.is_published ?? false)) {
      await recordPublication(client, { entityType: 'branch', entityKey: id, label: branch.name, action: body.is_published ? 'publish' : 'unpublish', userId: auth.user.id });
    }
    await logActivity(req, { userId: auth.user.id, action: 'website.branch_updated', entityType: 'branch', entityId: id, branchId: id, details: { is_published: body.is_published } }, client);
  });
  invalidateWebsiteCache('website_branches');
  res.json({ data: await queryOne(`select ${WEBSITE_BRANCH_SELECT} where b.id = $1`, [id]) });
});

/** Branch managers propose website timings; company-wide users apply them directly. */
router.post('/branches/:id/hours', requirePermission('website.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = idParam(req);
  assertBranchAccess(auth, id);
  const body = parse(z.object({ hours: hoursSchema, note: nullableText(500) }), req.body);
  const branch = await queryOne<{ name: string }>(`select name from branches where id = $1`, [id]);
  if (!branch) throw notFound('Branch not found');
  const outcome = await withTransaction(async (client) => {
    const result = await syncBranchHours(client, { branchId: id, branchName: branch.name, hours: body.hours, userId: auth.user.id, companyWide: auth.isCompanyWide });
    if (result === 'pending') {
      await query(`update website_branches set pending_note = $2 where branch_id = $1`, [id, body.note ?? null], client);
      await notifyAdminsAndBranch({
        type: 'info', title: 'Website timing change awaiting approval',
        message: `${branch.name}: new store timings were submitted for the website.`, link: '/website?tab=branches', branchId: null,
      }, { excludeUserId: auth.user.id }, client);
    }
    return result;
  });
  invalidateWebsiteCache('website_branches');
  res.json({ data: { outcome, branch: await queryOne(`select ${WEBSITE_BRANCH_SELECT} where b.id = $1`, [id]) } });
});

const decideHours = (decision: 'approve' | 'reject') => async (req: Request, res: Response) => {
  const auth = getAuth(req);
  assertPublisher(auth);
  const id = idParam(req);
  const { reason } = parse(z.object({ reason: nullableText(500) }), req.body ?? {});
  const row = await queryOne<{ name: string; pending_hours: unknown; pending_requested_by: string | null }>(
    `select b.name, wb.pending_hours, wb.pending_requested_by from website_branches wb join branches b on b.id = wb.branch_id where wb.branch_id = $1`,
    [id],
  );
  if (!row?.pending_hours) throw conflict('There is no pending timing change for this branch');
  await withTransaction(async (client) => {
    await query(
      `update website_branches set
         public_hours = case when $2 then pending_hours else public_hours end,
         pending_hours = null, pending_note = null, pending_requested_by = null, pending_requested_at = null, updated_by = $3
       where branch_id = $1`,
      [id, decision === 'approve', auth.user.id],
      client,
    );
    await recordPublication(client, { entityType: 'branch_hours', entityKey: id, label: row.name, action: decision, snapshot: { hours: row.pending_hours, reason }, userId: auth.user.id });
    if (row.pending_requested_by) {
      await notifyUsers([row.pending_requested_by], {
        type: decision === 'approve' ? 'success' : 'warning',
        title: decision === 'approve' ? 'Website timings approved' : 'Website timings rejected',
        message: decision === 'approve' ? `${row.name}: the new timings are now live on the website.` : `${row.name}: ${reason ?? 'the timing change was not approved.'}`,
        link: '/website?tab=branches', branchId: id,
      }, client);
    }
  });
  invalidateWebsiteCache('website_branches');
  res.json({ data: await queryOne(`select ${WEBSITE_BRANCH_SELECT} where b.id = $1`, [id]) });
};

router.post('/branches/:id/hours/approve', requirePermission('website.update'), decideHours('approve'));
router.post('/branches/:id/hours/reject', requirePermission('website.update'), decideHours('reject'));

// ---------------------------------------------------------------------------
// Licence & compliance configuration (Super Admin only)
// ---------------------------------------------------------------------------

router.get('/compliance', requirePermission('website.view'), async (_req, res) => {
  res.json({ data: { ...(await getCompliance()), restricted_features: RESTRICTED_FEATURES } });
});

router.put('/compliance', requirePermission('website.update'), async (req, res) => {
  const auth = getAuth(req);
  if (auth.user.role.code !== 'super_admin') throw forbidden('Only the Super Admin can change licence and compliance settings');
  const raw = { ...(req.body ?? {}) } as Record<string, unknown>;
  for (const key of Object.keys(RESTRICTED_FEATURES)) {
    if (raw[key] === true) throw forbidden('Online ordering, payment and delivery of alcohol are not available in this application.', 'FEATURE_NOT_AUTHORIZED');
    delete raw[key];
  }
  delete raw.restricted_features;
  const value = parse(complianceSchema, raw);
  await withTransaction(async (client) => {
    await query(
      `insert into website_settings (setting_key, value, updated_by) values ('compliance', $1, $2)
       on conflict (setting_key) do update set value = excluded.value, updated_by = excluded.updated_by`,
      [JSON.stringify(value), auth.user.id],
      client,
    );
    if (!value.offers_enabled) {
      await query(`update website_announcements set status = 'unpublished' where kind = 'offer' and status = 'published'`, [], client);
    }
    await recordPublication(client, { entityType: 'compliance', entityKey: 'compliance', label: 'Licence & compliance', action: 'update', snapshot: value, userId: auth.user.id });
    await logActivity(req, { userId: auth.user.id, action: 'website.compliance_updated', entityType: 'website_settings', details: value }, client);
  });
  invalidateWebsiteCache('website_settings');
  res.json({ data: { ...value, restricted_features: RESTRICTED_FEATURES } });
});

// ---------------------------------------------------------------------------
// Contact enquiries
// ---------------------------------------------------------------------------

router.get('/enquiries', requirePermission('website.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({ status: z.enum(['new', 'in_progress', 'closed']).optional(), search: z.string().trim().max(100).optional() }), req.query);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  res.json(
    await pagedQuery({
      select: `e.id, e.name, e.email, e.phone, e.subject, e.message, e.status, e.branch_id, b.name as branch_name,
               e.handled_at, hu.full_name as handled_by_name, e.created_at`,
      from: `from website_enquiries e left join branches b on b.id = e.branch_id left join users hu on hu.id = e.handled_by
             where ($1::uuid[] is null or e.branch_id = any($1) or e.branch_id is null)
               and ($2::text is null or e.status = $2)
               and ($3::text is null or e.name ilike '%' || $3 || '%' or e.email ilike '%' || $3 || '%' or e.message ilike '%' || $3 || '%')`,
      orderBy: 'e.created_at desc',
      params: [branchIds, filters.status ?? null, filters.search ?? null],
      page: filters.page,
      pageSize: filters.pageSize,
    }),
  );
});

router.patch('/enquiries/:id', requirePermission('website.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = idParam(req);
  const { status } = parse(z.object({ status: z.enum(['new', 'in_progress', 'closed']) }), req.body);
  const row = await queryOne<{ branch_id: string | null }>(`select branch_id from website_enquiries where id = $1`, [id]);
  if (!row) throw notFound('Enquiry not found');
  if (row.branch_id) assertBranchAccess(auth, row.branch_id);
  await query(`update website_enquiries set status = $2, handled_by = $3, handled_at = now() where id = $1`, [id, status, auth.user.id]);
  res.json({ data: { id, status } });
});

export default router;
