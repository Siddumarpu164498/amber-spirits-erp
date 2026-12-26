import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg, { type Pool as PgPool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { env, isProduction } from '../config/env.js';

/** apps/api root — relative PGLITE_DATA_DIR values resolve against it. */
const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pgDataDir = path.resolve(apiRoot, env.PGLITE_DATA_DIR);

export const isExternalPostgres = /^postgres(ql)?:\/\//.test(env.DATABASE_URL);

if (isProduction && !isExternalPostgres) {
  // env.ts already enforces this; keep a hard stop here so the embedded engine can never serve production.
  throw new Error('Embedded PGlite is for development only. Set DATABASE_URL in production.');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PoolClient = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Queryable = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type QueryResultRow = Record<string, any>;

const sslOptions = env.DATABASE_SSL ? { rejectUnauthorized: env.DATABASE_SSL_REJECT_UNAUTHORIZED } : undefined;

/**
 * Every session runs in the business timezone, so `$1::date` boundaries, `date_trunc('day', …)`,
 * `current_date` and `::date` casts on timestamptz columns follow the business day (e.g. IST)
 * instead of the server's UTC day. BUSINESS_TIMEZONE is validated as an IANA name in env.ts.
 */
const sessionOptions = `-c TimeZone=${env.BUSINESS_TIMEZONE}`;

// ---------------------------------------------------------------------------
// Result type parsing — identical for PostgreSQL (pg) and the embedded engine (PGlite).
//
// By default numeric/bigint values arrive as strings ("150.00") and DATE values as JS Date objects.
// Business code does arithmetic and comparisons on these, which silently broke with strings
// ("0.00" + 59 → "0.0059") and with Dates compared to 'YYYY-MM-DD' (timezone-shifted, never equal).
// ---------------------------------------------------------------------------
const PG_TYPE = { INT8: 20, NUMERIC: 1700, DATE: 1082 } as const;
const parseNumber = (value: string) => (value === null ? null : Number(value));
/** DATE stays a calendar date: 'YYYY-MM-DD', never shifted by the server's timezone. */
const parseDate = (value: string) => value;

pg.types.setTypeParser(PG_TYPE.INT8, parseNumber);
pg.types.setTypeParser(PG_TYPE.NUMERIC, parseNumber);
pg.types.setTypeParser(PG_TYPE.DATE, parseDate);

const pgliteParsers = {
  [PG_TYPE.INT8]: parseNumber,
  [PG_TYPE.NUMERIC]: parseNumber,
  [PG_TYPE.DATE]: parseDate,
};

// ---------------------------------------------------------------------------
// Database Engine Initialization
// ---------------------------------------------------------------------------
let pgPoolInstance: PgPool | null = null;
let pgliteInstance: PGlite | null = null;

if (isExternalPostgres) {
  console.info('Connecting to PostgreSQL:', env.DATABASE_URL.split('@')[1] ?? 'configured');
  pgPoolInstance = new pg.Pool({
    connectionString: env.DATABASE_URL,
    ssl: sslOptions,
    max: env.DATABASE_POOL_MAX,
    idleTimeoutMillis: 30_000,
    options: sessionOptions,
  });
  pgPoolInstance.on('error', (error) => console.error('PostgreSQL pool error:', error));
} else {
  fs.mkdirSync(pgDataDir, { recursive: true });
  console.info('Using embedded development database at:', pgDataDir);
  pgliteInstance = new PGlite(pgDataDir, { parsers: pgliteParsers });
}

/** Embedded engine must finish booting before any query (avoids racing login/migrate with set time zone). */
let pgliteBoot: Promise<void> | null = null;

export function initDatabase(): Promise<void> {
  if (isExternalPostgres) return Promise.resolve();
  if (!pgliteInstance) return Promise.reject(new Error('PGlite was not constructed'));
  if (!pgliteBoot) {
    pgliteBoot = pgliteInstance
      .exec(`set time zone '${env.BUSINESS_TIMEZONE}'`)
      .then(() => undefined)
      .catch((error) => {
        pgliteBoot = null;
        throw error;
      });
  }
  return pgliteBoot;
}

// Unified client interface
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const pool: any = isExternalPostgres ? pgPoolInstance! : pgliteInstance!;

// ---------------------------------------------------------------------------
// Core Query Execution
// ---------------------------------------------------------------------------
export async function rawQuery(
  client: Queryable = pool,
  rawSql: string,
  rawParams: unknown[] = [],
): Promise<{ rows: QueryResultRow[]; rowCount: number }> {
  const target = client ?? pool;
  // Never run session bootstrap on a transaction client — it deadlocks PGlite.
  if (!isExternalPostgres && (target === pool || target === pgliteInstance)) {
    await initDatabase();
  }
  const res = await target.query(rawSql, rawParams);
  const rows = (res.rows ?? []) as QueryResultRow[];
  const rowCount = res.rowCount ?? res.affectedRows ?? rows.length;
  return { rows, rowCount };
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
  client: Queryable = pool,
): Promise<T[]> {
  const result = await rawQuery(client, text, params);
  return result.rows as T[];
}

export async function queryOne<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
  client: Queryable = pool,
): Promise<T | null> {
  const rows = await query<T>(text, params, client);
  return rows[0] ?? null;
}

export async function withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  if (isExternalPostgres) {
    const client = await (pool as PgPool).connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  // PGlite native transaction
  return (pool as PGlite).transaction(async (tx) => {
    return work(tx);
  });
}

export async function createMigrationConnection(): Promise<any> {
  if (isExternalPostgres) {
    const client = new pg.Client({
      connectionString: env.DATABASE_URL,
      ssl: sslOptions,
      options: sessionOptions,
    });
    await client.connect();
    return client;
  }
  return pool;
}

export async function endPool(): Promise<void> {
  if (isExternalPostgres) {
    await pgPoolInstance?.end();
  } else {
    await pgliteInstance?.close();
  }
}
