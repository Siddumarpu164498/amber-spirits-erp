import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { resolveBranchFilter } from '../../lib/branchScope.js';
import { paginate, paginationSchema, parse } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';

const router = Router();

/** Branch-level viewers only see records for users assigned to their branches. */
const USER_IN_SCOPE = `($1::uuid[] is null or exists (
  select 1 from user_branches ub where ub.user_id = %s and ub.branch_id = any($1)))`;

const loginSchema = paginationSchema.extend({
  branch_id: z.string().optional(),
  user_id: z.guid().optional(),
  success: z.enum(['true', 'false']).optional(),
  search: z.string().trim().max(100).optional(),
});

router.get('/login-history', requirePermission('audit.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(loginSchema, req.query);
  const scope = resolveBranchFilter(auth, filters.branch_id);
  const { limit, offset } = paginate(filters.page, filters.pageSize);

  const where = `
    where ${USER_IN_SCOPE.replace('%s', 'lh.user_id')}
      and ($2::uuid is null or lh.user_id = $2)
      and ($3::boolean is null or lh.success = $3)
      and ($4::text is null or lh.identifier ilike '%' || $4 || '%' or u.full_name ilike '%' || $4 || '%')`;
  const params = [
    scope,
    filters.user_id ?? null,
    filters.success ? filters.success === 'true' : null,
    filters.search || null,
  ];

  const [rows, total] = await Promise.all([
    query(
      `select lh.id, lh.identifier, lh.portal, lh.success, lh.failure_reason, lh.ip_address, lh.user_agent, lh.created_at,
              u.id as user_id, u.full_name as user_name
         from login_history lh left join users u on u.id = lh.user_id
         ${where} order by lh.created_at desc limit $5 offset $6`,
      [...params, limit, offset],
    ),
    queryOne<{ count: number }>(
      `select count(*)::int as count from login_history lh left join users u on u.id = lh.user_id ${where}`,
      params,
    ),
  ]);
  res.json({ data: rows, pagination: { page: filters.page, pageSize: filters.pageSize, total: total?.count ?? 0 } });
});

/** Record types present in the activity log, for the filter list (every module logs its own types). */
router.get('/entity-types', requirePermission('audit.view'), async (_req, res) => {
  const rows = await query<{ entity_type: string }>(
    `select distinct entity_type from activity_logs where entity_type is not null order by entity_type limit 200`,
  );
  res.json({ data: rows.map((row) => row.entity_type) });
});

const activitySchema = paginationSchema.extend({
  branch_id: z.string().optional(),
  user_id: z.guid().optional(),
  entity_type: z.string().trim().max(50).optional(),
  search: z.string().trim().max(100).optional(),
});

router.get('/activity', requirePermission('audit.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(activitySchema, req.query);
  const scope = resolveBranchFilter(auth, filters.branch_id);
  const { limit, offset } = paginate(filters.page, filters.pageSize);

  const where = `
    where ($1::uuid[] is null or al.branch_id = any($1) or ${USER_IN_SCOPE.replace('%s', 'al.user_id')})
      and ($2::uuid is null or al.user_id = $2)
      and ($3::text is null or al.entity_type = $3)
      and ($4::text is null or al.action ilike '%' || $4 || '%' or u.full_name ilike '%' || $4 || '%')`;
  const params = [scope, filters.user_id ?? null, filters.entity_type || null, filters.search || null];

  const [rows, total] = await Promise.all([
    query(
      `select al.id, al.action, al.entity_type, al.entity_id, al.details, al.ip_address, al.created_at,
              u.id as user_id, u.full_name as user_name, b.name as branch_name
         from activity_logs al
         left join users u on u.id = al.user_id
         left join branches b on b.id = al.branch_id
         ${where} order by al.created_at desc limit $5 offset $6`,
      [...params, limit, offset],
    ),
    queryOne<{ count: number }>(
      `select count(*)::int as count from activity_logs al left join users u on u.id = al.user_id ${where}`,
      params,
    ),
  ]);
  res.json({ data: rows, pagination: { page: filters.page, pageSize: filters.pageSize, total: total?.count ?? 0 } });
});

export default router;
