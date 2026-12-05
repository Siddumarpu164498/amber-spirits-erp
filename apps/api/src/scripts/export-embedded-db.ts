/**
 * Exports the embedded development database (PGlite) as a plain SQL dump that can be
 * restored into any PostgreSQL server (psql / pgAdmin "Query Tool").
 *
 *   npm run db:export-embedded -- ../../backups/embedded.sql
 *
 * Reads PGLITE_DATA_DIR; never touches DATABASE_URL. The dump contains business data and
 * password hashes — store it somewhere private and delete it after restoring.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgDump } from '@electric-sql/pglite-tools/pg_dump';
import { env } from '../config/env.js';
import { apiRoot } from '../config/paths.js';

async function main() {
  const target = process.argv[2];
  if (!target) throw new Error('Pass the output file, e.g. npm run db:export-embedded -- ../../backups/embedded.sql');

  const dataDir = path.resolve(apiRoot, env.PGLITE_DATA_DIR);
  const outFile = path.resolve(target);
  console.info(`Exporting ${dataDir}`);

  const pg = await PGlite.create(dataDir);
  try {
    // --no-owner / --no-privileges: restore cleanly as whichever role owns the target database.
    const dump = await pgDump({ pg, args: ['--no-owner', '--no-privileges'] });
    await mkdir(path.dirname(outFile), { recursive: true });
    await writeFile(outFile, await dump.text());
    console.info(`Written ${outFile}`);
  } finally {
    await pg.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
