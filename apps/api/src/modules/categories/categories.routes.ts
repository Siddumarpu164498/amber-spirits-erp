import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { nullableText, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';

const router = Router();

const categorySchema = z.object({
  name: z.string().trim().min(2, 'Category name is required').max(100).regex(/\p{L}/u, 'Category name must contain letters'),
  description: nullableText(500),
  parent_id: z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional()),
  is_active: z.boolean().default(true),
});

router.get('/', requirePermission('categories.view'), async (req, res) => {
  const filters = parse(z.object({ search: z.string().trim().max(100).optional(), active: z.enum(['true', 'false']).optional() }), req.query);
  const rows = await query(
    `select c.*, pc.name as parent_name,
            (select count(*)::int from products p where p.category_id = c.id) as product_count,
            (select count(*)::int from products p where p.category_id = c.id and p.is_active) as active_product_count
       from product_categories c left join product_categories pc on pc.id = c.parent_id
      where ($1::text is null or c.name ilike '%' || $1 || '%')
        and ($2::boolean is null or c.is_active = $2)
      order by c.name`,
    [filters.search || null, filters.active ? filters.active === 'true' : null],
  );
  res.json({ data: rows });
});

/** Lightweight list for product forms and filters. */
router.get('/options', async (_req, res) => {
  const rows = await query(`select id, name, is_active from product_categories order by name`);
  res.json({ data: rows });
});

router.post('/', requirePermission('categories.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(categorySchema, req.body);
  const row = await queryOne<{ id: string }>(
    `insert into product_categories (name, description, parent_id, is_active) values ($1, $2, $3, $4) returning *`,
    [body.name, body.description ?? null, body.parent_id ?? null, body.is_active],
  );
  await logActivity(req, { userId: auth.user.id, action: 'category.created', entityType: 'category', entityId: row?.id, details: { name: body.name } });
  res.status(201).json({ data: row });
});

router.put('/:id', requirePermission('categories.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(categorySchema, req.body);
  if (body.parent_id === id) throw badRequest('A category cannot be its own parent', { parent_id: 'Choose another parent' });
  if (body.parent_id) {
    // Walk up from the new parent: reaching this category would create a loop.
    const loop = await queryOne<{ found: boolean }>(
      `with recursive ancestors as (
         select id, parent_id, 1 as depth from product_categories where id = $1
         union all
         select c.id, c.parent_id, a.depth + 1 from product_categories c join ancestors a on c.id = a.parent_id where a.depth < 50
       )
       select exists (select 1 from ancestors where id = $2) as found`,
      [body.parent_id, id],
    );
    if (loop?.found) throw badRequest('A category cannot be placed under one of its own sub-categories', { parent_id: 'Creates a loop' });
  }
  const row = await queryOne(
    `update product_categories set name = $2, description = $3, parent_id = $4, is_active = $5 where id = $1 returning *`,
    [id, body.name, body.description ?? null, body.parent_id ?? null, body.is_active],
  );
  if (!row) throw notFound('Category not found');
  await logActivity(req, { userId: auth.user.id, action: 'category.updated', entityType: 'category', entityId: id, details: { name: body.name, is_active: body.is_active } });
  res.json({ data: row });
});

router.delete('/:id', requirePermission('categories.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const used = await queryOne<{ count: number }>(`select count(*)::int as count from products where category_id = $1`, [id]);
  if (used && used.count > 0) throw conflict(`${used.count} product(s) use this category. Reassign them or deactivate the category instead.`);
  const row = await queryOne<{ name: string }>(`delete from product_categories where id = $1 returning name`, [id]);
  if (!row) throw notFound('Category not found');
  await logActivity(req, { userId: auth.user.id, action: 'category.deleted', entityType: 'category', entityId: id, details: row });
  res.json({ data: { id } });
});

export default router;
