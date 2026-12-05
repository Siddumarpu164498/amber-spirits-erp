import type { Request } from 'express';
import { pool, query, type Queryable } from '../db/pool.js';
import { clientIp } from '../lib/request.js';

interface ActivityEntry {
  userId: string | null;
  action: string;
  entityType?: string;
  entityId?: string | null;
  branchId?: string | null;
  details?: Record<string, unknown>;
}

export async function logActivity(req: Request, entry: ActivityEntry, client: Queryable = pool) {
  await query(
    `insert into activity_logs (user_id, branch_id, action, entity_type, entity_id, details, ip_address)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      entry.userId,
      entry.branchId ?? null,
      entry.action,
      entry.entityType ?? null,
      entry.entityId ?? null,
      JSON.stringify(entry.details ?? {}),
      clientIp(req),
    ],
    client,
  );
}
