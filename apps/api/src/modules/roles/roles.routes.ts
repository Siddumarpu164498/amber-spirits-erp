import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, rawQuery, withTransaction } from '../../db/pool.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { hasPermission } from '../../services/access.service.js';
import { logActivity } from '../../services/activity.service.js';

const router = Router();

router.get('/', requirePermission('roles.view'), async (_req, res) => {
  const roles = await query(
    `select r.id, r.code, r.name, r.description, r.scope, r.level, r.is_system,
            (select count(*)::int from users u where u.role_id = r.id) as user_count,
            coalesce(array(select p.code from role_permissions rp join permissions p on p.id = rp.permission_id
                            where rp.role_id = r.id order by p.code), '{}') as permissions
       from roles r order by r.level desc`,
  );
  res.json({ data: roles });
});

/** Lightweight role list for user forms; returns only roles the caller may assign. */
router.get('/assignable', requirePermission('users.view'), async (req, res) => {
  const auth = getAuth(req);
  const isSuper = auth.user.role.code === 'super_admin';
  const roles = await query(
    `select id, code, name, scope, level from roles
      where ($1 or level < $2) and ($3 or scope = 'branch')
      order by level desc`,
    [isSuper, auth.user.role.level, auth.isCompanyWide],
  );
  res.json({ data: roles });
});

router.get('/permissions', requirePermission('roles.view'), async (_req, res) => {
  const permissions = await query(
    `select code, module, action, description from permissions order by module, array_position(array['view','create','update','delete'], action)`,
  );
  res.json({ data: permissions });
});

const updateSchema = z.object({
  permissions: z.array(z.string().regex(/^[a-z_]+\.(view|create|update|delete)$/)).max(500),
});

router.put('/:id/permissions', requirePermission('roles.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { permissions } = parse(updateSchema, req.body);
  const unique = [...new Set(permissions)];

  const role = await queryOne<{ code: string; level: number }>(`select code, level from roles where id = $1`, [id]);
  if (!role) throw notFound('Role not found');
  if (role.code === 'super_admin') throw forbidden('Super Admin always has full access and cannot be edited');
  if (auth.user.role.code !== 'super_admin' && role.level >= auth.user.role.level) {
    throw forbidden('You cannot edit a role equal to or higher than your own');
  }
  // Only newly granted permissions are checked: an Admin may still save a role that already holds
  // a permission the Admin lacks (e.g. after the Super Admin granted it), but cannot add one.
  const current = await query<{ code: string }>(
    `select p.code from role_permissions rp join permissions p on p.id = rp.permission_id where rp.role_id = $1`,
    [id],
  );
  const existing = new Set(current.map((row) => row.code));
  for (const code of unique) {
    if (!existing.has(code) && !hasPermission(auth, code)) {
      throw forbidden(`You cannot grant "${code}" because you do not have it yourself`);
    }
  }

  await withTransaction(async (client) => {
    await client.query(`delete from role_permissions where role_id = $1`, [id]);
    if (unique.length > 0) {
      const inserted = await rawQuery(
        client,
        `insert into role_permissions (role_id, permission_id)
         select $1, p.id from permissions p where p.code = any($2::text[])`,
        [id, unique],
      );
      if (inserted.rowCount !== unique.length) throw badRequest('One or more permissions do not exist');
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'role.permissions_updated', entityType: 'role', entityId: id,
      details: { role: role.code, count: unique.length, added: unique.filter((code) => !existing.has(code)), removed: [...existing].filter((code) => !unique.includes(code)) },
    }, client);
  });

  res.json({ data: { message: 'Role permissions updated' } });
});

export default router;
