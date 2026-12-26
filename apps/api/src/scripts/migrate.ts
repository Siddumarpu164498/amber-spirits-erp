/**
 * CLI migration runner. Same logic as API startup (src/db/migrate.ts).
 */
import { runMigrations } from '../db/migrate.js';
import { endPool, initDatabase } from '../db/pool.js';

initDatabase()
  .then(() => runMigrations({ log: true }))
  .catch((error) => {
    console.error('Migration failed:', error);
    process.exitCode = 1;
  })
  .finally(() => endPool());