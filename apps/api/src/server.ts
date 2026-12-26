import { createApp } from './app.js';
import { env } from './config/env.js';
import { runMigrations } from './db/migrate.js';
import { endPool, initDatabase } from './db/pool.js';
import { startAlertScanner, stopAlertScanner } from './services/alerts.service.js';
import { checkMailConnection } from './services/mail.service.js';
import { startWebsiteSync, stopWebsiteSync } from './services/website.service.js';

const app = createApp();

await initDatabase();
await runMigrations();

const server = app.listen(env.PORT, () => {
  console.info(`Amber Spirits API listening on port ${env.PORT} (${env.NODE_ENV})`);
  startAlertScanner();
  startWebsiteSync();
  void checkMailConnection();
});

let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.info(`${signal} received — draining connections`);

  // Never hang forever: force-exit if cleanup stalls.
  const forceExit = setTimeout(() => {
    console.error(`Shutdown exceeded ${env.SHUTDOWN_TIMEOUT_MS}ms — forcing exit`);
    process.exit(1);
  }, env.SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  stopAlertScanner();
  await stopWebsiteSync().catch((error) => console.error('Website sync stop failed:', error));
  server.close(async () => {
    await endPool().catch((error) => console.error('Database close failed:', error));
    process.exit(exitCode);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('Uncaught exception — shutting down:', error);
  void shutdown('uncaughtException', 1);
});
