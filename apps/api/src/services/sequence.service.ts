import type { PoolClient } from '../db/pool.js'
import { queryOne } from '../db/pool.js';
import { businessPeriod } from '../lib/dates.js';
import { notFound } from '../lib/errors.js';

export type DocumentType = 'INV' | 'RET' | 'PO' | 'GRN' | 'TRF' | 'RCP' | 'TRP' | 'AUD' | 'DSP';

/**
 * Returns the next gap-free document number for a branch, e.g. `DT01-INV-2611-0042`.
 * The upsert row stays locked until the surrounding transaction ends, so numbers are unique and sequential.
 */
export async function nextDocumentNumber(client: PoolClient, branchId: string, type: DocumentType): Promise<string> {
  const branch = await queryOne<{ code: string }>(`select code from branches where id = $1`, [branchId], client);
  if (!branch) throw notFound('Branch not found');
  const period = businessPeriod();
  const row = await queryOne<{ last_value: number }>(
    `insert into document_sequences (branch_id, doc_type, period, last_value) values ($1, $2, $3, 1)
     on conflict (branch_id, doc_type, period) do update set last_value = document_sequences.last_value + 1
     returning last_value`,
    [branchId, type, period],
    client,
  );
  const sequence = String(row?.last_value ?? 1).padStart(4, '0');
  return `${branch.code.replace(/-/g, '')}-${type}-${period}-${sequence}`;
}
