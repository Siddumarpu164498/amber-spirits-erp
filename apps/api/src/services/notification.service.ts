import { pool, query, type Queryable } from '../db/pool.js';

export type NotificationType = 'info' | 'success' | 'warning' | 'error';

interface NotificationInput {
  title: string;
  message: string;
  type?: NotificationType;
  link?: string | null;
  branchId?: string | null;
  /** Recurring alerts with the same key are only delivered once per user. */
  dedupeKey?: string | null;
}

interface AudienceOptions {
  excludeUserId?: string;
  /** Branch-level role codes (besides branch managers) that should also receive the alert. */
  roles?: string[];
}

export async function notifyUsers(userIds: string[], input: NotificationInput, client: Queryable = pool) {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return;
  await query(
    `insert into notifications (user_id, branch_id, type, title, message, link, dedupe_key)
     select unnest($1::uuid[]), $2, $3, $4, $5, $6, $7
     on conflict do nothing`,
    [unique, input.branchId ?? null, input.type ?? 'info', input.title, input.message, input.link ?? null, input.dedupeKey ?? null],
    client,
  );
}

/**
 * Notifies active company-wide administrators, plus the branch's managers (and any extra
 * branch roles requested) when a branch is given.
 */
export async function notifyAdminsAndBranch(
  input: NotificationInput,
  options: AudienceOptions = {},
  client: Queryable = pool,
) {
  const roles = ['branch_manager', ...(options.roles ?? [])];
  const rows = await query<{ id: string }>(
    `select u.id from users u join roles r on r.id = u.role_id
      where u.is_active and (
        r.scope = 'company'
        or ($1::uuid is not null and r.code = any($2)
            and exists (select 1 from user_branches ub where ub.user_id = u.id and ub.branch_id = $1))
      )`,
    [input.branchId ?? null, roles],
    client,
  );
  await notifyUsers(
    rows.map((row) => row.id).filter((id) => id !== options.excludeUserId),
    input,
    client,
  );
}
