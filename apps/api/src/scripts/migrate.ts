/**
 * PostgreSQL migration runner (external PostgreSQL or the embedded development database).
 *
 * Applies every database/migrations/*.sql file that is not yet recorded in schema_migrations,
 * each inside its own transaction. Schema and reference data only — users are never created here
 * (use `npm run users:provision`).
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { endPool, isExternalPostgres, pool } from '../db/pool.js';

const migrationsDir = path.resolve(
  process.env.MIGRATIONS_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../database/migrations'),
);

/** gen_random_uuid() is built into PostgreSQL 13+; PGlite does not ship the pgcrypto extension. */
function adaptForEngine(sql: string) {
  if (isExternalPostgres) return sql;
  return sql.replace(/create\s+extension\s+if\s+not\s+exists\s+pgcrypto;?/gi, '-- pgcrypto: built in');
}

async function applyMigration(file: string, sql: string) {
  if (isExternalPostgres) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query(`insert into public.schema_migrations (name) values ($1)`, [file]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    return;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await pool.transaction(async (tx: any) => {
    await tx.exec(sql);
    await tx.query(`insert into public.schema_migrations (name) values ($1)`, [file]);
  });
}

async function run() {
  await pool.query(`
    create table if not exists public.schema_migrations (
      name        text primary key,
      applied_at  timestamptz not null default now()
    )
  `);

  const { rows } = await pool.query(`select name from public.schema_migrations`);
  const applied = new Set((rows as { name: string }[]).map((row) => row.name));
  const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();
  const pending = files.filter((file) => !applied.has(file));

  console.info(`Migrations: ${files.length} found, ${pending.length} pending (${migrationsDir}).`);

  for (const file of pending) {
    const sql = adaptForEngine(await readFile(path.join(migrationsDir, file), 'utf8'));
    process.stdout.write(`  + ${file} … `);
    try {
      await applyMigration(file, sql);
      console.info('ok');
    } catch (error) {
      console.info('FAILED');
      throw error;
    }
  }

  console.info('Database schema is up to date.');
}

run()
  .catch((error) => {
    console.error('Migration failed:', error);
    process.exitCode = 1;
  })
  .finally(() => endPool());
