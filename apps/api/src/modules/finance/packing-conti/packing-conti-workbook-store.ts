import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isExternalPostgres } from '../../../db/pool.js';

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../');
const workbookDir = path.join(apiRoot, '.data', 'packing-workbooks');

function workbookPath(batchId: string) {
  return path.join(workbookDir, `${batchId}.xlsx`);
}

/** Embedded PGlite is unreliable with large bytea; keep originals on disk in dev. */
export function persistSourceWorkbookFile(batchId: string, buffer: Buffer): void {
  if (isExternalPostgres) return;
  fs.mkdirSync(workbookDir, { recursive: true });
  fs.writeFileSync(workbookPath(batchId), buffer);
}

export function readSourceWorkbookFile(batchId: string): Buffer | null {
  const file = workbookPath(batchId);
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file);
}