/**
 * End-to-end bulk import test with actual PostgreSQL row counts.
 * Usage: npx tsx scripts/e2e-bulk-import.ts [rows=10000]
 *
 * Does NOT claim success for 1,000,000 unless that count is requested and verified.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { endPool, query, queryOne } from '../../src/db/pool.js';
import { DEPOT_BULK_UPLOAD_DIR, getJob, suggestMapping } from '../../src/modules/depot-outlet/depot-outlet-bulk.js';
import { runImportJob } from '../../src/modules/depot-outlet/depot-outlet-bulk-runner.js';

async function writeCsv(filePath: string, rows: number, runTag: string) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const out = createWriteStream(filePath, { encoding: 'utf8' });
  out.write(
    'S.No.,Depot Code,Retailer Type,Outlet Code,ICDC Date,Product Code,Product Name,Unit Per Case,Size,Cases,Bottles,MRP,Value\n',
  );
  // Unique per run so successive e2e tests do not collide on row_fingerprint.
  const tag = runTag.replace(/[^a-zA-Z0-9]/g, '').slice(-8);
  for (let i = 1; i <= rows; i += 1) {
    const mrp = 100 + (i % 40) * 10;
    const code = `E2E${tag}${String(i).padStart(7, '0')}`;
    const outlet = `9${tag.slice(0, 3)}${String(i).padStart(6, '0')}`;
    out.write(
      `${i},72,A4,${outlet},01-10-2026,${code},"E2E PRODUCT ${tag} ${i}",12,750,1,0,${mrp},${mrp * 12}\n`,
    );
  }
  out.end();
  await finished(out);
}

async function main() {
  const rows = Math.max(100, Number(process.argv[2] ?? 10_000));
  const tag = `e2e-${Date.now()}`;
  const filePath = path.join(DEPOT_BULK_UPLOAD_DIR, `${tag}-${rows}.csv`);
  console.log(`Generating ${rows} CSV rows → ${filePath}`);
  await writeCsv(filePath, rows, tag);

  const before = await queryOne<{ n: number }>(`select cast(count(*) as signed) as n from depot_outlet_rows`);
  const beforeN = Number(before?.n ?? 0);

  const headers = [
    'S.No.',
    'Depot Code',
    'Retailer Type',
    'Outlet Code',
    'ICDC Date',
    'Product Code',
    'Product Name',
    'Unit Per Case',
    'Size',
    'Cases',
    'Bottles',
    'MRP',
    'Value',
  ];
  const mapping = suggestMapping(headers);
  const id = randomUUID();
  const hash = createHash('sha256').update(`${tag}-${rows}`).digest('hex');

  await query(
    `insert into depot_outlet_import_jobs
      (id, file_name, file_format, file_path, file_hash, file_size, sheet_name, status, column_mapping,
       duplicate_policy, sync_products, batch_size, force_reimport, total_rows)
     values ($1,$2,'csv',$3,$4,0,'CSV','queued',$5,'skip',0,5000,1,$6)`,
    [id, path.basename(filePath), filePath, hash, JSON.stringify(mapping), rows],
  );

  console.log(`Running import job ${id}…`);
  const t0 = Date.now();
  await runImportJob(id);
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);

  const job = await getJob(id);
  const after = await queryOne<{ n: number }>(`select cast(count(*) as signed) as n from depot_outlet_rows`);
  const afterN = Number(after?.n ?? 0);
  const delta = afterN - beforeN;

  console.log({
    status: job?.status,
    total_rows: job?.total_rows,
    processed: job?.processed_rows,
    success: job?.success_rows,
    duplicates: job?.duplicate_rows,
    failed: job?.failed_rows,
    db_before: beforeN,
    db_after: afterN,
    db_delta: delta,
    elapsed_sec: elapsed,
  });

  if (job?.status !== 'completed' && job?.status !== 'partially_completed') {
    throw new Error(`Import finished with status ${job?.status}: ${job?.error_message}`);
  }
  if (job.success_rows !== delta) {
    console.warn(`Note: success_rows (${job.success_rows}) vs DB delta (${delta}) — duplicates/skips may explain gap`);
  }
  if (delta < rows * 0.95) {
    throw new Error(`Expected ~${rows} new DB rows, got delta=${delta}`);
  }

  console.log(`PASS e2e ${rows} rows in ${elapsed}s (DB +${delta})`);
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => endPool())
