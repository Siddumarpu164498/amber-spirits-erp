import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';
import { z } from 'zod';
import { env, isProduction } from '../config/env.js';
import { pool, query, queryOne, type Queryable } from '../db/pool.js';
import { badRequest } from '../lib/errors.js';

// ---------------------------------------------------------------------------
// Content schemas
// ---------------------------------------------------------------------------

/** Absolute http(s) URL or a same-site path. Blocks javascript:, data: and protocol-relative URLs. */
export const safeUrl = z
  .string()
  .trim()
  .max(1000)
  .refine((value) => /^https?:\/\/[^\s]+$/i.test(value) || /^\/(?!\/)[^\s]*$/.test(value), 'Use a full https:// link or a site path such as /products');

const text = (max: number) => z.string().trim().max(max).default('');
const optionalUrl = safeUrl.or(z.literal('')).default('');
const block = z.object({ title: text(120), body: text(1000) });

export const PAGE_KEYS = ['branding', 'home', 'about', 'contact', 'store_info', 'terms', 'privacy', 'legal'] as const;
export type PageKey = (typeof PAGE_KEYS)[number];

const legalPage = z.object({ title: text(150), body: text(30000), effective_date: text(10) });

export const pageSchemas: Record<PageKey, z.ZodType> = {
  branding: z.object({
    site_name: text(120),
    tagline: text(200),
    logo_url: optionalUrl,
    footer_text: text(500),
    instagram_url: optionalUrl,
    facebook_url: optionalUrl,
  }),
  home: z.object({
    hero_title: text(150),
    hero_subtitle: text(300),
    hero_image_url: optionalUrl,
    intro_title: text(150),
    intro_body: text(3000),
    highlights: z.array(block).max(6).default([]),
    featured_category_ids: z.array(z.guid()).max(8).default([]),
    show_featured_products: z.boolean().default(true),
  }),
  about: z.object({
    title: text(150),
    body: text(10000),
    image_url: optionalUrl,
    values: z.array(block).max(6).default([]),
  }),
  contact: z.object({
    title: text(150),
    intro: text(1000),
    phone: text(30),
    email: z.email().or(z.literal('')).default(''),
    address: text(400),
    map_url: optionalUrl,
    enquiry_form_enabled: z.boolean().default(true),
  }),
  store_info: z.object({ title: text(150), body: text(10000) }),
  terms: legalPage,
  privacy: legalPage,
  legal: legalPage,
};

// ---------------------------------------------------------------------------
// Licence / compliance configuration
// ---------------------------------------------------------------------------

export const PRODUCT_TYPES = ['wine', 'beer', 'spirits', 'liqueur', 'ready_to_drink', 'non_alcoholic', 'accessory', 'other'] as const;

const DEFAULT_HEALTH_WARNING =
  'Consumption of alcohol is injurious to health. Please drink responsibly. ' +
  'Sale of liquor to persons below the legal drinking age is prohibited.';

const DEFAULT_PROHIBITED_TERMS = [
  'free liquor', 'free alcohol', 'free drink', 'buy one get one', 'buy 1 get 1', 'bogo', 'happy hour',
  'unlimited drinks', 'drink more', 'get drunk',
];

export const complianceSchema = z.object({
  licence_holder: text(200),
  licence_number: text(100),
  licence_type: text(100),
  licence_state: text(100),
  licence_valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).default(''),
  /** Legal drinking age for the licensed state (varies from 18 to 25 across Indian states). */
  minimum_age: z.coerce.number().int().min(18).max(25).default(21),
  age_verification_hours: z.coerce.number().int().min(1).max(24).default(12),
  catalogue_enabled: z.boolean().default(true),
  show_prices: z.boolean().default(false),
  price_basis: z.enum(['mrp', 'selling_price']).default('mrp'),
  show_alcohol_percentage: z.boolean().default(true),
  show_branch_availability: z.boolean().default(false),
  offers_enabled: z.boolean().default(false),
  hidden_product_types: z.array(z.enum(PRODUCT_TYPES)).default([]),
  health_warning: z.string().trim().min(10).max(500).default(DEFAULT_HEALTH_WARNING),
  prohibited_terms: z.array(z.string().trim().toLowerCase().min(2).max(60)).max(100).default(DEFAULT_PROHIBITED_TERMS),
  dry_days: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: text(150) })).max(60).default([]),
});
export type Compliance = z.infer<typeof complianceSchema>;

/**
 * Online ordering, payment and delivery of alcohol are not implemented. They require express
 * authorisation under the state excise rules and a separately reviewed implementation.
 */
export const RESTRICTED_FEATURES = { online_ordering: false, online_payment: false, home_delivery: false } as const;

export async function getCompliance(client: Queryable = pool): Promise<Compliance> {
  const row = await queryOne<{ value: unknown }>(`select value from website_settings where setting_key = 'compliance'`, [], client);
  const parsed = complianceSchema.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : complianceSchema.parse({});
}

/** Throws a 422 naming the first prohibited advertising term found in the given texts. */
export function assertNoProhibitedTerms(compliance: Compliance, values: unknown) {
  const haystack = JSON.stringify(values ?? '').toLowerCase();
  const hit = compliance.prohibited_terms.find((term) => haystack.includes(term));
  if (hit) {
    throw badRequest(`"${hit}" is a prohibited promotional term under the website compliance settings. Remove it before publishing.`, {
      prohibited_term: hit,
    });
  }
}

// ---------------------------------------------------------------------------
// Publication history
// ---------------------------------------------------------------------------

export type PublicationEntity = 'page' | 'announcement' | 'product' | 'branch' | 'branch_hours' | 'compliance';
export type PublicationAction = 'publish' | 'unpublish' | 'update' | 'request' | 'approve' | 'reject' | 'restore';

export async function recordPublication(
  client: Queryable,
  entry: { entityType: PublicationEntity; entityKey: string; label?: string | null; action: PublicationAction; version?: number | null; snapshot?: unknown; userId: string },
) {
  await query(
    `insert into website_publications (entity_type, entity_key, entity_label, action, version, snapshot, user_id)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [entry.entityType, entry.entityKey, entry.label ?? null, entry.action, entry.version ?? null,
      entry.snapshot === undefined ? null : JSON.stringify(entry.snapshot), entry.userId],
    client,
  );
}

// ---------------------------------------------------------------------------
// Public cache, invalidated by Postgres NOTIFY from the website triggers
// ---------------------------------------------------------------------------

const CACHE_TTL_MS = 60_000;
let version = Date.now();
const cache = new Map<string, { expires: number; etag: string; body: string }>();

export const websiteVersion = () => version;

export function invalidateWebsiteCache(source = 'local') {
  version += 1;
  cache.clear();
  broadcast({ version, source });
}

/**
 * Serves a cached JSON body with a version-scoped ETag, answering 304 when the client copy is current.
 * Returns false without responding when the loader returns null (the caller sends a 404).
 */
export async function sendCached(res: Response, ifNoneMatch: string | undefined, key: string, load: () => Promise<unknown>) {
  const now = Date.now();
  let entry = cache.get(key);
  if (!entry || entry.expires < now) {
    const loadedAt = version;
    const body = JSON.stringify(await load());
    const etag = `W/"${loadedAt.toString(36)}-${createHash('sha1').update(body).digest('base64url').slice(0, 16)}"`;
    entry = { expires: now + CACHE_TTL_MS, etag, body };
    if (loadedAt === version) cache.set(key, entry);
  }
  if (entry.body === 'null') return false;
  res.setHeader('ETag', entry.etag);
  res.setHeader('Cache-Control', 'no-cache');
  if (ifNoneMatch && ifNoneMatch === entry.etag) res.status(304).end();
  else res.type('application/json').send(entry.body);
  return true;
}

// Server-sent events: open website tabs refetch when published data changes.
const MAX_STREAMS = 1000;
const streams = new Set<Response>();

export function openStream(res: Response) {
  if (streams.size >= MAX_STREAMS) {
    res.status(503).json({ error: { code: 'BUSY', message: 'Live updates are temporarily unavailable' } });
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`retry: 5000\nevent: hello\ndata: ${JSON.stringify({ version })}\n\n`);
  streams.add(res);
  res.on('close', () => streams.delete(res));
}

function broadcast(payload: unknown) {
  const message = `event: change\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of streams) res.write(message);
}

let heartbeat: NodeJS.Timeout | null = null;
let pollTimer: NodeJS.Timeout | null = null;
let stopped = false;

/** Poll periodically and invalidate the public website cache (works the same on PostgreSQL and the embedded dev database). */
export function startWebsiteSync() {
  stopped = false;
  pollTimer = setInterval(() => {
    if (!stopped) invalidateWebsiteCache('poll');
  }, 60_000);
  heartbeat = setInterval(() => {
    for (const res of streams) res.write(': ping\n\n');
  }, 25_000);
}

export async function stopWebsiteSync() {
  stopped = true;
  if (heartbeat) clearInterval(heartbeat);
  if (pollTimer) clearInterval(pollTimer);
  heartbeat = null;
  pollTimer = null;
  for (const res of streams) res.end();
  streams.clear();
}

// ---------------------------------------------------------------------------
// Age verification cookie (HMAC-signed expiry) and privacy-preserving IP hashes
// ---------------------------------------------------------------------------

export const AGE_COOKIE = 'wsm_age_ok';

const signingSecret = env.PUBLIC_SIGNING_SECRET || randomBytes(32).toString('hex');
if (!env.PUBLIC_SIGNING_SECRET && isProduction) {
  console.warn('PUBLIC_SIGNING_SECRET is not set: age verifications will be lost on every restart.');
}

const sign = (value: string) => createHmac('sha256', signingSecret).update(value).digest('base64url');

export function issueAgeToken(hours: number) {
  const expires = Date.now() + hours * 3600_000;
  return { token: `${expires}.${sign(`age:${expires}`)}`, expires: new Date(expires) };
}

export function isAgeTokenValid(token: unknown) {
  if (typeof token !== 'string') return false;
  const [expires, signature] = token.split('.');
  if (!expires || !signature || !/^\d+$/.test(expires) || Number(expires) < Date.now()) return false;
  const expected = Buffer.from(sign(`age:${expires}`));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export const hashIp = (ip: string | null) => (ip ? createHmac('sha256', signingSecret).update(`ip:${ip}`).digest('hex').slice(0, 32) : null);

/** Whole years between a YYYY-MM-DD birth date and today's date in the business timezone. */
export function ageOn(birthDate: string, today: string) {
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
}

export const businessToday = () => new Date().toLocaleDateString('en-CA', { timeZone: env.BUSINESS_TIMEZONE });

// ---------------------------------------------------------------------------
// Branch timings: company-wide edits apply immediately, branch-level edits wait for approval
// ---------------------------------------------------------------------------

export async function syncBranchHours(
  client: Queryable,
  input: { branchId: string; branchName: string; hours: unknown; userId: string; companyWide: boolean },
) {
  const current = await queryOne<{ public_hours: unknown }>(
    `insert into website_branches (branch_id) values ($1)
     on conflict (branch_id) do update set branch_id = excluded.branch_id
     returning public_hours`,
    [input.branchId],
    client,
  );
  const hours = JSON.stringify(input.hours);
  if (current?.public_hours && JSON.stringify(current.public_hours) === hours) return 'unchanged' as const;

  if (input.companyWide || !current?.public_hours) {
    await query(
      `update website_branches set public_hours = $2, pending_hours = null, pending_note = null,
              pending_requested_by = null, pending_requested_at = null, updated_by = $3
        where branch_id = $1`,
      [input.branchId, hours, input.userId],
      client,
    );
    if (current?.public_hours) {
      await recordPublication(client, { entityType: 'branch_hours', entityKey: input.branchId, label: input.branchName, action: 'update', snapshot: input.hours, userId: input.userId });
    }
    return 'applied' as const;
  }

  await query(
    `update website_branches set pending_hours = $2, pending_requested_by = $3, pending_requested_at = now(), updated_by = $3
      where branch_id = $1`,
    [input.branchId, hours, input.userId],
    client,
  );
  await recordPublication(client, { entityType: 'branch_hours', entityKey: input.branchId, label: input.branchName, action: 'request', snapshot: input.hours, userId: input.userId });
  return 'pending' as const;
}
