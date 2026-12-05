/**
 * Background import worker — polls queued depot-outlet bulk jobs.
 * Run alongside the API: npm run import:worker
 */
import { endPool, query } from '../db/pool.js';
import { claimNextQueuedJob, startJobProcessing } from '../modules/depot-outlet/depot-outlet-bulk.js';

const POLL_MS = Number(process.env.IMPORT_WORKER_POLL_MS ?? 2000);

async function tick() {
  // Re-queue stuck "running" jobs older than 2 hours (crash recovery)
  await query(
    `update depot_outlet_import_jobs
        set status = 'failed',
            error_message = coalesce(error_message, 'Worker recovered a stalled job — use Resume'),
            completed_at = utc_timestamp(3)
      where status = 'running'
        and started_at is not null
        and started_at < date_sub(utc_timestamp(3), interval 2 hour)`,
  ).catch(() => undefined);

  const id = await claimNextQueuedJob();
  if (id) {
    console.log(`[import-worker] starting job ${id}`);
    startJobProcessing(id);
  }
}

console.log(`[import-worker] polling every ${POLL_MS}ms`);
const timer = setInterval(() => {
  void tick().catch((err) => console.error('[import-worker]', err));
}, POLL_MS);

const shutdown = async () => {
  clearInterval(timer);
  await endPool();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

void tick();
