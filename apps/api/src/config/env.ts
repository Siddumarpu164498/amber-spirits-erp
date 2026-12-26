import 'dotenv/config';
import { z } from 'zod';

/**
 * Single source of truth for runtime configuration.
 * Every tunable value lives here and is read from the environment; see apps/api/.env.example.
 */

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const optionalSecret = (minLength: number, name: string) =>
  z
    .string()
    .optional()
    .default('')
    .refine((value) => value === '' || value.length >= minLength, {
      message: `${name} must be at least ${minLength} characters when set`,
    });

/** dotenv sets unset keys to "" — treat that like undefined so .optional() defaults apply. */
const emptyAsUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema);

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    /** Comma-separated list of browser origins allowed by CORS (first one is used to build e-mail links). */
    CLIENT_ORIGIN: z.string().min(1).default('http://localhost:5173'),
    /** Express "trust proxy" hops — set to the number of reverse proxies in front of the API. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
    LOG_FORMAT: emptyAsUndefined(z.enum(['dev', 'combined', 'json']).optional()),
    /** Service API key (min 32 chars) sent as `X-API-Key`; acts as SERVICE_API_KEY_USER. Both unset = disabled. */
    SERVICE_API_KEY: optionalSecret(32, 'SERVICE_API_KEY'),
    /** Email or username of the existing active user the service key acts as (its role limits what the key can do). */
    SERVICE_API_KEY_USER: emptyAsUndefined(z.string().trim().min(1).optional()),
    /** Swagger UI at /api/docs. Defaults to on outside production. */
    ENABLE_API_DOCS: emptyAsUndefined(
      z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
    ),

    // -- Database --------------------------------------------------------
    /** postgres://user:pass@host:5432/db. Required in production. Empty = embedded PGlite (development only). */
    DATABASE_URL: z.string().optional().default(''),
    DATABASE_SSL: booleanString,
    /** Verify the server certificate when DATABASE_SSL=true. Disable only for providers with self-signed certs. */
    DATABASE_SSL_REJECT_UNAUTHORIZED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((value) => value === 'true'),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
    /** Data directory for the embedded development database (relative to apps/api). */
    PGLITE_DATA_DIR: z.string().default('.data/pgdata'),
    BUSINESS_TIMEZONE: z
      .string()
      .regex(/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/, 'Must be an IANA timezone, e.g. Asia/Kolkata')
      .default('Asia/Kolkata'),

    // -- Storage ---------------------------------------------------------
    // Uploaded images and documents are stored in PostgreSQL (stored_files).
    /** Scratch folder for large Excel imports while they are processed (relative to apps/api). */
    UPLOADS_DIR: z.string().default('uploads'),
    /**
     * Built web app (apps/web/dist) to serve from this API, relative to apps/api — e.g. ../web/dist.
     * Empty = API only (local dev uses the Vite dev server; Docker uses nginx).
     */
    WEB_DIST_DIR: z.string().optional().default(''),

    // -- Sessions & security ---------------------------------------------
    SESSION_COOKIE_NAME: z.string().default('wsm_session'),
    SESSION_TTL_HOURS: z.coerce.number().positive().max(720).default(12),
    /** Signed-in devices allowed per user; signing in on one more ends the least recently used session. 0 = unlimited. */
    MAX_SESSIONS_PER_USER: z.coerce.number().int().min(0).max(100).default(5),
    API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(1200),
    LOGIN_RATE_LIMIT_PER_15_MIN: z.coerce.number().int().positive().default(30),
    LOGIN_MAX_FAILED_ATTEMPTS: z.coerce.number().int().positive().default(5),
    LOGIN_LOCK_MINUTES: z.coerce.number().int().positive().default(15),
    JSON_BODY_LIMIT: z.string().default('10mb'),

    // -- E-mail ----------------------------------------------------------
    SMTP_HOST: z.string().optional().default(''),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_SECURE: booleanString,
    SMTP_USER: z.string().optional().default(''),
    SMTP_PASS: z.string().optional().default(''),
    SMTP_FROM: z.string().default('Amber Spirits <no-reply@amberspirits.local>'),

    // -- Integrations & jobs ---------------------------------------------
    GPS_INGEST_API_KEY: optionalSecret(32, 'GPS_INGEST_API_KEY'),
    // Maps for vehicle tracking: place search / reverse geocoding (Nominatim API) and road routes (OSRM API).
    GEOCODER_URL: z.string().url().default('https://nominatim.openstreetmap.org'),
    GEOCODER_MIN_INTERVAL_MS: z.coerce.number().int().min(0).max(10_000).default(1100),
    ROUTING_URL: z.string().url().default('https://router.project-osrm.org'),
    ROUTING_PROFILE: z.string().regex(/^[a-z-]+$/).default('driving'),
    GEO_COUNTRY_CODES: z.string().regex(/^([a-z]{2})(,[a-z]{2})*$|^$/).default('in'),
    GEO_USER_AGENT: z.string().min(3).default('ERP-Fleet/1.0'),
    ALERT_SCAN_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(1440).default(60),
    PUBLIC_SIGNING_SECRET: optionalSecret(32, 'PUBLIC_SIGNING_SECRET'),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV !== 'production') return;
    const requireInProduction = (key: keyof typeof value, message: string) =>
      ctx.addIssue({ code: 'custom', path: [key], message });

    if (!/^postgres(ql)?:\/\//.test(value.DATABASE_URL)) {
      requireInProduction('DATABASE_URL', 'is required in production and must be a postgres:// URL');
    }
    if (!value.PUBLIC_SIGNING_SECRET) {
      requireInProduction('PUBLIC_SIGNING_SECRET', 'is required in production (generate with: openssl rand -hex 32)');
    }
    if (!process.env.CLIENT_ORIGIN) {
      requireInProduction('CLIENT_ORIGIN', 'must be set explicitly in production (your public HTTPS origin)');
    }
  });

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === 'production';

/** Allowed CORS origins. */
export const clientOrigins = env.CLIENT_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);

/** Primary public origin (used for links in e-mails). */
export const primaryClientOrigin = clientOrigins[0]!;
