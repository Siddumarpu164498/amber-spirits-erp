import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env, isProduction } from '../../config/env.js';
import { query, queryOne } from '../../db/pool.js';
import { AppError, notFound } from '../../lib/errors.js';
import { clientIp, userAgent } from '../../lib/request.js';
import { parse, phoneSchema, uuidParam } from '../../lib/validation.js';
import { getCompanyProfile } from '../../services/settings.service.js';
import {
  AGE_COOKIE,
  PAGE_KEYS,
  PRODUCT_TYPES,
  RESTRICTED_FEATURES,
  ageOn,
  businessToday,
  getCompliance,
  hashIp,
  isAgeTokenValid,
  issueAgeToken,
  openStream,
  sendCached,
  websiteVersion,
  type Compliance,
} from '../../services/website.service.js';
import { resolveRouteTimeline } from '../../services/route-timeline.service.js';

const router = Router();

const limited = (limit: number, windowMs: number, message: string) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message } },
  });

router.use(limited(300, 60_000, 'Too many requests. Please slow down.'));
const ageLimiter = limited(30, 15 * 60_000, 'Too many attempts. Please try again later.');
const enquiryLimiter = limited(8, 60 * 60_000, 'Too many submissions. Please try again later.');

const etagOf = (req: Request) => req.get('if-none-match') ?? undefined;

function requireAgeVerified(req: Request) {
  if (!isAgeTokenValid(req.cookies?.[AGE_COOKIE])) {
    throw new AppError(403, 'Please confirm you are of legal drinking age to view the catalogue.', 'AGE_VERIFICATION_REQUIRED');
  }
}

function publicCompliance(compliance: Compliance) {
  const today = businessToday();
  return {
    minimum_age: compliance.minimum_age,
    health_warning: compliance.health_warning,
    catalogue_enabled: compliance.catalogue_enabled,
    show_prices: compliance.show_prices,
    show_branch_availability: compliance.show_branch_availability,
    offers_enabled: compliance.offers_enabled,
    dry_day_today: compliance.dry_days.find((day) => day.date === today) ?? null,
    upcoming_dry_days: compliance.dry_days.filter((day) => day.date >= today).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5),
    licence: {
      holder: compliance.licence_holder || null,
      number: compliance.licence_number || null,
      type: compliance.licence_type || null,
      state: compliance.licence_state || null,
      valid_until: compliance.licence_valid_until || null,
    },
    ...RESTRICTED_FEATURES,
  };
}

async function publishedPage(key: string) {
  const row = await queryOne<{ published: unknown; published_at: string }>(
    `select published, published_at from website_pages where page_key = $1 and status = 'published' and published is not null`,
    [key],
  );
  return row ? { key, content: row.published, published_at: row.published_at } : null;
}

async function activeAnnouncements(offersEnabled: boolean) {
  return query(
    `select a.id, a.kind, a.title, a.body, a.image_url, a.link_url, a.starts_on, a.ends_on,
            a.branch_id, b.name as branch_name
       from website_announcements a
       left join branches b on b.id = a.branch_id
      where a.status = 'published'
        and (a.starts_on is null or a.starts_on <= current_date)
        and (a.ends_on is null or a.ends_on >= current_date)
        and ($1 or a.kind <> 'offer')
      order by a.kind, a.sort_order, a.published_at desc`,
    [offersEnabled],
  );
}

// ---------------------------------------------------------------------------
// Site shell: branding, homepage, contact, compliance notices, announcements
// ---------------------------------------------------------------------------

router.get('/site', async (req, res) => {
  await sendCached(res, etagOf(req), 'site', async () => {
    const compliance = await getCompliance();
    const [company, pages, announcements] = await Promise.all([
      getCompanyProfile(),
      query<{ page_key: string; published: Record<string, unknown> }>(
        `select page_key, published from website_pages where status = 'published' and published is not null`,
      ),
      activeAnnouncements(compliance.offers_enabled),
    ]);
    const byKey = Object.fromEntries(pages.map((page) => [page.page_key, page.published]));
    return {
      data: {
        branding: { site_name: company.name, ...(byKey.branding ?? {}) },
        home: byKey.home ?? null,
        contact: byKey.contact ?? null,
        published_pages: pages.map((page) => page.page_key),
        compliance: publicCompliance(compliance),
        announcements,
        timezone: env.BUSINESS_TIMEZONE,
        version: websiteVersion(),
      },
    };
  });
});

router.get('/content/:key', async (req, res) => {
  const key = parse(z.enum(PAGE_KEYS), req.params.key);
  const found = await sendCached(res, etagOf(req), `page:${key}`, async () => {
    const page = await publishedPage(key);
    return page ? { data: page } : null;
  });
  if (!found) throw notFound('This page has not been published');
});

router.get('/announcements', async (req, res) => {
  await sendCached(res, etagOf(req), 'announcements', async () => {
    const compliance = await getCompliance();
    return { data: await activeAnnouncements(compliance.offers_enabled) };
  });
});

// ---------------------------------------------------------------------------
// Catalogue (age-gated)
// ---------------------------------------------------------------------------

const VISIBLE_PRODUCT = `
  p.is_active and wp.is_published and not wp.is_restricted
  and (p.category_id is null or c.is_active)
  and not (p.product_type = any($1::text[]))`;

function priceColumn(compliance: Compliance) {
  if (!compliance.show_prices) return 'null::numeric';
  return compliance.price_basis === 'mrp' ? 'coalesce(p.mrp, p.selling_price)' : 'p.selling_price';
}

/**
 * Whether any published, active branch that shows availability holds the product.
 * `null` when the owner has switched public availability off (then the site shows nothing).
 */
function availabilityColumn(compliance: Compliance) {
  if (!compliance.show_branch_availability) return 'null::boolean';
  return `exists (
            select 1 from branch_inventory bi
              join branches b on b.id = bi.branch_id and b.status = 'active'
              join website_branches wb on wb.branch_id = b.id and wb.is_published and wb.show_availability
             where bi.product_id = p.id and bi.quantity > 0)`;
}

function productColumns(compliance: Compliance) {
  return `p.id, p.name, p.brand, p.product_type, p.volume_ml, p.unit, p.country_of_origin, p.vintage_year, p.image_url,
          ${compliance.show_alcohol_percentage ? 'p.alcohol_percentage' : 'null::numeric as alcohol_percentage'},
          ${priceColumn(compliance)} as price,
          coalesce(nullif(wp.public_description, ''), p.description) as description,
          wp.is_featured, p.category_id, c.name as category_name,
          ${availabilityColumn(compliance)} as in_stock`;
}

router.get('/categories', async (req, res) => {
  await sendCached(res, etagOf(req), 'categories', async () => {
    const compliance = await getCompliance();
    const rows = await query(
      `select c.id, c.name, c.description, count(p.id)::int as product_count
         from product_categories c
         join products p on p.category_id = c.id
         join website_products wp on wp.product_id = p.id
        where ${VISIBLE_PRODUCT}
        group by c.id
        order by c.name`,
      [compliance.hidden_product_types],
    );
    return { data: rows };
  });
});

const catalogueQuery = z.object({
  search: z.string().trim().max(100).optional(),
  category_id: z.guid().optional(),
  product_type: z.enum(PRODUCT_TYPES).optional(),
  featured: z.enum(['true', 'false']).optional(),
  sort: z.enum(['featured', 'name', 'price_asc', 'price_desc', 'newest']).default('featured'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(48).default(24),
});

router.get('/products', async (req, res) => {
  requireAgeVerified(req);
  const filters = parse(catalogueQuery, req.query);
  const compliance = await getCompliance();
  if (!compliance.catalogue_enabled) throw new AppError(403, 'The online catalogue is not available.', 'CATALOGUE_DISABLED');
  const key = `products:${JSON.stringify(filters)}`;
  await sendCached(res, etagOf(req), key, async () => {
    const price = priceColumn(compliance);
    const order = {
      featured: 'wp.is_featured desc, wp.sort_order, p.name',
      name: 'p.name',
      price_asc: compliance.show_prices ? `${price} asc nulls last, p.name` : 'p.name',
      price_desc: compliance.show_prices ? `${price} desc nulls last, p.name` : 'p.name',
      newest: 'wp.published_at desc nulls last, p.name',
    }[filters.sort];
    const where = `${VISIBLE_PRODUCT}
      and ($2::text is null or p.name ilike '%' || $2 || '%' or p.brand ilike '%' || $2 || '%' or c.name ilike '%' || $2 || '%')
      and ($3::uuid is null or p.category_id = $3)
      and ($4::text is null or p.product_type = $4)
      and ($5::boolean is null or wp.is_featured = $5)`;
    const params = [compliance.hidden_product_types, filters.search ?? null, filters.category_id ?? null,
      filters.product_type ?? null, filters.featured ? filters.featured === 'true' : null];
    const from = `from products p join website_products wp on wp.product_id = p.id left join product_categories c on c.id = p.category_id`;
    const offset = (filters.page - 1) * filters.pageSize;
    const [rows, total] = await Promise.all([
      query(`select ${productColumns(compliance)} ${from} where ${where} order by ${order} limit ${filters.pageSize} offset ${offset}`, params),
      queryOne<{ total: number }>(`select count(*)::int as total ${from} where ${where}`, params),
    ]);
    return { data: rows, pagination: { page: filters.page, pageSize: filters.pageSize, total: total?.total ?? 0 } };
  });
});

router.get('/products/:id', async (req, res) => {
  requireAgeVerified(req);
  const id = parse(uuidParam, req.params.id);
  const compliance = await getCompliance();
  if (!compliance.catalogue_enabled) throw new AppError(403, 'The online catalogue is not available.', 'CATALOGUE_DISABLED');
  const found = await sendCached(res, etagOf(req), `product:${id}`, async () => {
    const product = await queryOne<Record<string, unknown> & { parent_id: string | null }>(
      `select ${productColumns(compliance)}, p.parent_id
         from products p join website_products wp on wp.product_id = p.id
         left join product_categories c on c.id = p.category_id
        where p.id = $2 and ${VISIBLE_PRODUCT}`,
      [compliance.hidden_product_types, id],
    );
    if (!product) return null;
    const familyId = product.parent_id ?? product.id;
    const [variants, related, availability] = await Promise.all([
      query(
        `select p.id, p.name, p.volume_ml, ${priceColumn(compliance)} as price
           from products p join website_products wp on wp.product_id = p.id
           left join product_categories c on c.id = p.category_id
          where (p.id = $2 or p.parent_id = $2) and p.id <> $3 and ${VISIBLE_PRODUCT}
          order by p.volume_ml nulls last, p.name`,
        [compliance.hidden_product_types, familyId, id],
      ),
      query(
        `select ${productColumns(compliance)}
           from products p join website_products wp on wp.product_id = p.id
           left join product_categories c on c.id = p.category_id
          where p.id <> $2 and p.category_id is not distinct from $3 and ${VISIBLE_PRODUCT}
          order by wp.is_featured desc, wp.sort_order, p.name limit 4`,
        [compliance.hidden_product_types, id, product.category_id],
      ),
      compliance.show_branch_availability
        ? query(
            `select b.id as branch_id, b.name as branch_name, b.city,
                    coalesce(bi.quantity, 0) > 0 as in_stock
               from branches b
               join website_branches wb on wb.branch_id = b.id and wb.is_published and wb.show_availability
               left join branch_inventory bi on bi.branch_id = b.id and bi.product_id = $1
              where b.status = 'active'
              order by b.name`,
            [id],
          )
        : Promise.resolve(null),
    ]);
    const { parent_id: _parent, ...publicProduct } = product;
    return { data: { ...publicProduct, variants, related, availability } };
  });
  if (!found) throw notFound('This product is not available in the online catalogue');
});

// ---------------------------------------------------------------------------
// Branch finder
// ---------------------------------------------------------------------------

const BRANCH_COLUMNS = `b.id, b.name, b.address_line, b.city, b.state, b.postal_code, b.phone, b.email, b.license_number,
  wb.public_description as description, wb.latitude, wb.longitude, wb.map_url, wb.public_hours as hours,
  (select coalesce(jsonb_agg(sc order by sc->>'date'), '[]'::jsonb)
     from jsonb_array_elements(wb.special_closures) sc where sc->>'date' >= to_char(current_date, 'YYYY-MM-DD')) as special_closures`;

router.get('/branches', async (req, res) => {
  await sendCached(res, etagOf(req), 'branches', async () => ({
    data: await query(
      `select ${BRANCH_COLUMNS}
         from branches b join website_branches wb on wb.branch_id = b.id
        where wb.is_published and b.status = 'active'
        order by b.city nulls last, b.name`,
    ),
  }));
});

router.get('/branches/:id', async (req, res) => {
  const id = parse(uuidParam, req.params.id);
  const found = await sendCached(res, etagOf(req), `branch:${id}`, async () => {
    const branch = await queryOne(
      `select ${BRANCH_COLUMNS}
         from branches b join website_branches wb on wb.branch_id = b.id
        where b.id = $1 and wb.is_published and b.status = 'active'`,
      [id],
    );
    if (!branch) return null;
    const compliance = await getCompliance();
    const announcements = (await activeAnnouncements(compliance.offers_enabled)).filter(
      (item) => item.branch_id === null || item.branch_id === id,
    );
    return { data: { ...branch, announcements } };
  });
  if (!found) throw notFound('Branch not found');
});

// ---------------------------------------------------------------------------
// Age verification, enquiries and live updates
// ---------------------------------------------------------------------------

router.get('/age-verification', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: { verified: isAgeTokenValid(req.cookies?.[AGE_COOKIE]) } });
});

const ageSchema = z.object({
  birth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter your date of birth').refine((value) => !Number.isNaN(Date.parse(value)), 'Enter a valid date'),
  confirm: z.literal(true, 'Please confirm the declaration'),
});

router.post('/age-verification', ageLimiter, async (req, res) => {
  const body = parse(ageSchema, req.body);
  const compliance = await getCompliance();
  const age = ageOn(body.birth_date, businessToday());
  if (age < 0 || age > 120) throw new AppError(422, 'Enter a valid date of birth', 'VALIDATION_ERROR', { birth_date: 'Enter a valid date of birth' });
  const verified = age >= compliance.minimum_age;
  await query(
    `insert into age_verifications (outcome, declared_age, minimum_age, ip_hash, user_agent) values ($1, $2, $3, $4, $5)`,
    [verified ? 'verified' : 'underage', age, compliance.minimum_age, hashIp(clientIp(req)), userAgent(req)],
  );
  if (!verified) {
    res.clearCookie(AGE_COOKIE, { path: '/' });
    throw new AppError(403, `You must be at least ${compliance.minimum_age} years old to enter this website.`, 'UNDERAGE');
  }
  const { token, expires } = issueAgeToken(compliance.age_verification_hours);
  res.cookie(AGE_COOKIE, token, { httpOnly: true, secure: isProduction, sameSite: 'lax', path: '/', expires });
  res.json({ data: { verified: true, expires_at: expires.toISOString() } });
});

const enquirySchema = z
  .object({
    name: z.string().trim().min(2, 'Enter your name').max(120),
    email: z.email('Enter a valid email').max(254).optional().or(z.literal('').transform(() => undefined)),
    phone: phoneSchema().optional().or(z.literal('').transform(() => undefined)),
    subject: z.string().trim().max(150).optional(),
    message: z.string().trim().min(10, 'Please write at least 10 characters').max(3000),
    branch_id: z.guid().optional().or(z.literal('').transform(() => undefined)),
    website: z.string().max(0, 'Invalid submission').optional(),
  })
  .refine((value) => value.email || value.phone, { message: 'Give an email or phone number so we can reply', path: ['email'] });

router.post('/enquiries', enquiryLimiter, async (req, res) => {
  const body = parse(enquirySchema, req.body);
  const contact = await queryOne<{ published: { enquiry_form_enabled?: boolean } | null }>(
    `select published from website_pages where page_key = 'contact' and status = 'published'`,
  );
  if (contact?.published?.enquiry_form_enabled === false) throw new AppError(403, 'The enquiry form is closed.', 'FORM_DISABLED');
  if (body.branch_id) {
    const branch = await queryOne(
      `select 1 from branches b join website_branches wb on wb.branch_id = b.id where b.id = $1 and wb.is_published`,
      [body.branch_id],
    );
    if (!branch) throw notFound('Branch not found');
  }
  await query(
    `insert into website_enquiries (name, email, phone, subject, message, branch_id, ip_hash) values ($1, $2, $3, $4, $5, $6, $7)`,
    [body.name, body.email ?? null, body.phone ?? null, body.subject ?? null, body.message, body.branch_id ?? null, hashIp(clientIp(req))],
  );
  res.status(201).json({ data: { received: true } });
});

router.get('/events', (_req, res) => {
  openStream(res);
});

const routeTimelineLimiter = limited(25, 60_000, 'Too many route lookups. Please wait a minute.');

router.get('/route-timeline', routeTimelineLimiter, async (req, res) => {
  const source = typeof req.query.source === 'string' ? req.query.source : '';
  const destination = typeof req.query.destination === 'string' ? req.query.destination : '';
  try {
    const data = await resolveRouteTimeline(source, destination);
    res.json({ data });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Could not build route timeline.';
    throw new AppError(400, message, 'BAD_REQUEST');
  }
});

export default router;
