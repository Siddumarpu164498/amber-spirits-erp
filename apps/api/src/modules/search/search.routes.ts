import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { resolveBranchFilter } from '../../lib/branchScope.js';
import { parse } from '../../lib/validation.js';
import { getAuth } from '../../middleware/auth.js';
import { hasPermission } from '../../services/access.service.js';

const router = Router();

const searchSchema = z.object({ q: z.string().trim().min(2).max(100) });

router.get('/', async (req, res) => {
  const auth = getAuth(req);
  const { q } = parse(searchSchema, req.query);
  const scope = resolveBranchFilter(auth, undefined);

  const [branches, users, products] = await Promise.all([
    hasPermission(auth, 'branches.view')
      ? query(
          `select id, name, code, city, status from branches b
            where ($1::uuid[] is null or b.id = any($1))
              and (b.name ilike '%' || $2 || '%' or b.code ilike '%' || $2 || '%' or b.city ilike '%' || $2 || '%')
            order by b.name limit 5`,
          [scope, q],
        )
      : [],
    hasPermission(auth, 'users.view')
      ? query(
          `select u.id, u.full_name, u.email, r.name as role_name from users u join roles r on r.id = u.role_id
            where ($1::uuid[] is null or exists (select 1 from user_branches ub where ub.user_id = u.id and ub.branch_id = any($1)))
              and (u.full_name ilike '%' || $2 || '%' or u.email ilike '%' || $2 || '%' or u.username ilike '%' || $2 || '%')
            order by u.full_name limit 5`,
          [scope, q],
        )
      : [],
    hasPermission(auth, 'products.view')
      ? query(
          `select id, name, sku, brand from products
            where is_active and (name ilike '%' || $1 || '%' or sku ilike '%' || $1 || '%' or brand ilike '%' || $1 || '%')
            order by name limit 5`,
          [q],
        )
      : [],
  ]);

  res.json({ data: { branches, users, products } });
});

export default router;
