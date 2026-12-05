import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { notFound } from '../../lib/errors.js';
import { paginate, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth } from '../../middleware/auth.js';

const router = Router();

const listSchema = paginationSchema.extend({ unread: z.enum(['true', 'false']).optional() });

router.get('/', async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(listSchema, req.query);
  const { limit, offset } = paginate(filters.page, filters.pageSize);
  const unreadOnly = filters.unread === 'true';

  const [rows, totals] = await Promise.all([
    query(
      `select id, type, title, message, link, is_read, read_at, created_at, branch_id
         from notifications where user_id = $1 and (not $2 or is_read = false)
        order by created_at desc limit $3 offset $4`,
      [auth.user.id, unreadOnly, limit, offset],
    ),
    queryOne<{ total: number; unread: number }>(
      `select count(*) filter (where not $2 or is_read = false)::int as total,
              count(*) filter (where is_read = false)::int as unread
         from notifications where user_id = $1`,
      [auth.user.id, unreadOnly],
    ),
  ]);

  res.json({
    data: rows,
    unread: totals?.unread ?? 0,
    pagination: { page: filters.page, pageSize: filters.pageSize, total: totals?.total ?? 0 },
  });
});

router.get('/unread-count', async (req, res) => {
  const auth = getAuth(req);
  const row = await queryOne<{ count: number }>(
    `select count(*)::int as count from notifications where user_id = $1 and is_read = false`,
    [auth.user.id],
  );
  res.json({ data: { count: row?.count ?? 0 } });
});

router.patch('/:id/read', async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const row = await queryOne(
    `update notifications set is_read = true, read_at = coalesce(read_at, now())
      where id = $1 and user_id = $2 returning id`,
    [id, auth.user.id],
  );
  if (!row) throw notFound('Notification not found');
  res.json({ data: { id } });
});

router.post('/read-all', async (req, res) => {
  const auth = getAuth(req);
  await query(
    `update notifications set is_read = true, read_at = now() where user_id = $1 and is_read = false`,
    [auth.user.id],
  );
  res.json({ data: { message: 'All notifications marked as read' } });
});

router.delete('/:id', async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const row = await queryOne(`delete from notifications where id = $1 and user_id = $2 returning id`, [id, auth.user.id]);
  if (!row) throw notFound('Notification not found');
  res.json({ data: { id } });
});

export default router;
