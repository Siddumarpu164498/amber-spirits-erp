import { Router } from 'express';
import type { PoolClient } from '../../db/pool.js'
import { z } from 'zod';
import { pool, query, queryOne, rawQuery, withTransaction, type Queryable } from '../../db/pool.js';
import { canAccessBranch, resolveBranchFilter } from '../../lib/branchScope.js';
import { hashPassword } from '../../lib/crypto.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { nullableText, paginate, paginationSchema, parse, passwordSchema, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { hasPermission, loadPermissions } from '../../services/access.service.js';
import { logActivity } from '../../services/activity.service.js';
import { notifyUsers } from '../../services/notification.service.js';
import type { AuthContext } from '../../types/auth.js';

const router = Router();

const USER_SELECT = `
  select u.id, u.full_name, u.email, u.username, u.phone, u.avatar_url, u.is_active, u.must_change_password,
         u.last_login_at, u.locked_until, u.created_at, u.updated_at,
         json_build_object('id', r.id, 'code', r.code, 'name', r.name, 'scope', r.scope, 'level', r.level) as role,
         coalesce((select json_agg(json_build_object('id', b.id, 'name', b.name, 'code', b.code) order by b.name)
                     from user_branches ub join branches b on b.id = ub.branch_id where ub.user_id = u.id), '[]'::json) as branches,
         (select count(*)::int from sessions s where s.user_id = u.id and s.revoked_at is null and s.expires_at > now()) as active_sessions
    from users u join roles r on r.id = u.role_id`;

interface TargetUser {
  id: string;
  full_name: string;
  role_level: number;
  role_scope: 'company' | 'branch';
  branch_ids: string[];
}

async function loadTarget(id: string, client: Queryable = pool) {
  const target = await queryOne<TargetUser>(
    `select u.id, u.full_name, r.level as role_level, r.scope as role_scope,
            coalesce(array(select ub.branch_id from user_branches ub where ub.user_id = u.id), '{}') as branch_ids
       from users u join roles r on r.id = u.role_id where u.id = $1`,
    [id],
    client,
  );
  if (!target) throw notFound('User not found');
  return target;
}

/** Actors may only manage users ranked below them, and branch-level actors only within their branches. */
function assertCanManage(auth: AuthContext, target: { role_level: number; role_scope: string; branch_ids: string[] }) {
  const isSuper = auth.user.role.code === 'super_admin';
  if (!isSuper && target.role_level >= auth.user.role.level) {
    throw forbidden('You cannot manage users with an equal or higher role');
  }
  if (!auth.isCompanyWide) {
    if (target.role_scope === 'company') throw forbidden('You cannot manage company-level users');
    if (!target.branch_ids.every((id) => canAccessBranch(auth, id))) {
      throw forbidden('This user is assigned to branches outside your access');
    }
  }
}

async function resolveRole(client: PoolClient, auth: AuthContext, roleId: string) {
  const role = await queryOne<{ id: string; code: string; level: number; scope: 'company' | 'branch' }>(
    `select id, code, level, scope from roles where id = $1`,
    [roleId],
    client,
  );
  if (!role) throw badRequest('Selected role does not exist');
  if (auth.user.role.code !== 'super_admin' && role.level >= auth.user.role.level) {
    throw forbidden('You cannot assign a role equal to or higher than your own');
  }
  if (!auth.isCompanyWide && role.scope === 'company') throw forbidden('You cannot assign company-level roles');
  return role;
}

async function setBranches(client: PoolClient, auth: AuthContext, userId: string, scope: string, branchIds: string[]) {
  if (scope === 'company') {
    await client.query(`delete from user_branches where user_id = $1`, [userId]);
    return;
  }
  if (branchIds.length === 0) throw badRequest('Assign at least one branch for this role', { branch_ids: 'Select at least one branch' });
  for (const id of branchIds) {
    if (!canAccessBranch(auth, id)) throw forbidden('You cannot assign a branch outside your access');
  }
  const found = await queryOne<{ count: number }>(
    `select count(*)::int as count from branches where id = any($1::uuid[])`,
    [branchIds],
    client,
  );
  if (found?.count !== branchIds.length) throw badRequest('One or more selected branches do not exist');
  await client.query(`delete from user_branches where user_id = $1 and not (branch_id = any($2::uuid[]))`, [userId, branchIds]);
  for (const branchId of branchIds) {
    await client.query(
      `insert into user_branches (user_id, branch_id) values ($1, $2) on conflict do nothing`,
      [userId, branchId],
    );
  }
}

const listSchema = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  role: z.string().trim().max(40).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  branch_id: z.string().optional(),
});

router.get('/', requirePermission('users.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(listSchema, req.query);
  const branchFilter = resolveBranchFilter(auth, filters.branch_id);
  const { limit, offset } = paginate(filters.page, filters.pageSize);

  const where = `
    where ($1::uuid[] is null or exists (select 1 from user_branches ub where ub.user_id = u.id and ub.branch_id = any($1)))
      and ($2::text is null or u.full_name ilike '%' || $2 || '%' or u.email ilike '%' || $2 || '%' or u.username ilike '%' || $2 || '%')
      and ($3::text is null or r.code = $3)
      and ($4::boolean is null or u.is_active = $4)`;
  const params = [
    branchFilter,
    filters.search || null,
    filters.role || null,
    filters.status ? filters.status === 'active' : null,
  ];

  const [rows, total] = await Promise.all([
    query(`${USER_SELECT} ${where} order by r.level desc, u.full_name limit $5 offset $6`, [...params, limit, offset]),
    queryOne<{ count: number }>(`select count(*)::int as count from users u join roles r on r.id = u.role_id ${where}`, params),
  ]);
  res.json({ data: rows, pagination: { page: filters.page, pageSize: filters.pageSize, total: total?.count ?? 0 } });
});

const createSchema = z.object({
  full_name: z.string().trim().min(2, 'Full name is required').max(120),
  email: z.email('Enter a valid email').max(254),
  username: z.string().trim().regex(/^[a-zA-Z0-9._-]{3,40}$/, 'Use 3-40 letters, digits, dots, dashes or underscores'),
  phone: nullableText(30),
  role_id: z.guid('Select a role'),
  branch_ids: z.array(z.guid()).max(100).default([]),
  password: passwordSchema,
  must_change_password: z.boolean().default(true),
});

router.post('/', requirePermission('users.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(createSchema, req.body);

  const userId = await withTransaction(async (client) => {
    const role = await resolveRole(client, auth, body.role_id);
    const passwordHash = await hashPassword(body.password);
    const created = await queryOne<{ id: string }>(
      `insert into users (role_id, full_name, email, username, phone, password_hash, must_change_password, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [role.id, body.full_name, body.email, body.username, body.phone ?? null, passwordHash, body.must_change_password, auth.user.id],
      client,
    );
    if (!created) throw new Error('User insert returned no row');
    await setBranches(client, auth, created.id, role.scope, body.branch_ids);
    await logActivity(req, {
      userId: auth.user.id, action: 'user.created', entityType: 'user', entityId: created.id,
      details: { email: body.email, role: role.code, branches: body.branch_ids },
    }, client);
    await notifyUsers([created.id], {
      type: 'info', title: 'Welcome to Amber Spirits', message: 'Your account has been created.',
    }, client);
    return created.id;
  });

  res.status(201).json({ data: await queryOne(`${USER_SELECT} where u.id = $1`, [userId]) });
});

const updateSchema = createSchema.omit({ password: true, must_change_password: true });

router.put('/:id', requirePermission('users.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(updateSchema, req.body);

  await withTransaction(async (client) => {
    const target = await loadTarget(id, client);
    const isSelf = id === auth.user.id;
    if (!isSelf) assertCanManage(auth, target);

    const current = await queryOne<{ role_id: string }>(`select role_id from users where id = $1`, [id], client);
    if (isSelf && current?.role_id !== body.role_id) throw forbidden('You cannot change your own role');
    const role = isSelf
      ? await queryOne<{ id: string; scope: 'company' | 'branch'; code: string }>(`select id, scope, code from roles where id = $1`, [body.role_id], client)
      : await resolveRole(client, auth, body.role_id);
    if (!role) throw badRequest('Selected role does not exist');

    await client.query(
      `update users set full_name = $2, email = $3, username = $4, phone = $5, role_id = $6 where id = $1`,
      [id, body.full_name, body.email, body.username, body.phone ?? null, role.id],
    );
    if (!isSelf || auth.isCompanyWide) await setBranches(client, auth, id, role.scope, body.branch_ids);
    await logActivity(req, {
      userId: auth.user.id, action: 'user.updated', entityType: 'user', entityId: id,
      details: { role: role.code, branches: body.branch_ids },
    }, client);
  });

  res.json({ data: await queryOne(`${USER_SELECT} where u.id = $1`, [id]) });
});

const statusSchema = z.object({ is_active: z.boolean() });

router.patch('/:id/status', requirePermission('users.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { is_active } = parse(statusSchema, req.body);
  if (id === auth.user.id) throw forbidden('You cannot change the status of your own account');

  await withTransaction(async (client) => {
    assertCanManage(auth, await loadTarget(id, client));
    await client.query(
      `update users set is_active = $2, failed_login_attempts = 0, locked_until = null where id = $1`,
      [id, is_active],
    );
    if (!is_active) {
      await client.query(`update sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [id]);
    }
    await logActivity(req, {
      userId: auth.user.id, action: is_active ? 'user.activated' : 'user.deactivated', entityType: 'user', entityId: id,
    }, client);
  });

  res.json({ data: await queryOne(`${USER_SELECT} where u.id = $1`, [id]) });
});

router.post('/:id/unlock', requirePermission('users.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  assertCanManage(auth, await loadTarget(id));
  await query(`update users set failed_login_attempts = 0, locked_until = null where id = $1`, [id]);
  await logActivity(req, { userId: auth.user.id, action: 'user.unlocked', entityType: 'user', entityId: id });
  res.json({ data: await queryOne(`${USER_SELECT} where u.id = $1`, [id]) });
});

const resetSchema = z.object({ new_password: passwordSchema });

router.post('/:id/reset-password', requirePermission('users.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  if (id === auth.user.id) throw badRequest('Use Settings > Security to change your own password');
  const { new_password } = parse(resetSchema, req.body);
  const passwordHash = await hashPassword(new_password);

  await withTransaction(async (client) => {
    assertCanManage(auth, await loadTarget(id, client));
    await client.query(
      `update users set password_hash = $2, must_change_password = true, password_changed_at = now(),
              failed_login_attempts = 0, locked_until = null where id = $1`,
      [id, passwordHash],
    );
    await client.query(`update sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [id]);
    await logActivity(req, { userId: auth.user.id, action: 'user.password_reset_by_admin', entityType: 'user', entityId: id }, client);
  });

  res.json({ data: { message: 'Password reset. The user must change it at next sign-in.' } });
});

router.get('/:id/sessions', requirePermission('users.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  if (id !== auth.user.id) assertCanManage(auth, await loadTarget(id));
  const rows = await query(
    `select id, ip_address, user_agent, created_at, last_seen_at, expires_at
       from sessions where user_id = $1 and revoked_at is null and expires_at > now() order by last_seen_at desc`,
    [id],
  );
  res.json({ data: rows });
});

router.post('/:id/revoke-sessions', requirePermission('users.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  if (id === auth.user.id) throw badRequest('Use Settings > Security to manage your own sessions');
  assertCanManage(auth, await loadTarget(id));
  const result = await rawQuery(pool, `update sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [id]);
  await logActivity(req, {
    userId: auth.user.id, action: 'user.sessions_revoked', entityType: 'user', entityId: id, details: { count: result.rowCount },
  });
  res.json({ data: { revoked: result.rowCount ?? 0 } });
});

router.get('/:id/permissions', requirePermission('users.view', 'roles.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  if (id !== auth.user.id) assertCanManage(auth, await loadTarget(id));
  const user = await queryOne<{ role_id: string }>(`select role_id from users where id = $1`, [id]);
  if (!user) throw notFound('User not found');
  const [rolePermissions, overrides, effective] = await Promise.all([
    query<{ code: string }>(
      `select p.code from role_permissions rp join permissions p on p.id = rp.permission_id where rp.role_id = $1`,
      [user.role_id],
    ),
    query<{ code: string; granted: boolean }>(
      `select p.code, o.granted from user_permission_overrides o join permissions p on p.id = o.permission_id where o.user_id = $1`,
      [id],
    ),
    loadPermissions(id, user.role_id),
  ]);
  res.json({
    data: {
      role_permissions: rolePermissions.map((row) => row.code),
      overrides,
      effective: [...effective],
    },
  });
});

const overridesSchema = z.object({
  overrides: z
    .array(z.object({ code: z.string().regex(/^[a-z_]+\.(view|create|update|delete)$/), granted: z.boolean() }))
    .max(500),
});

router.put('/:id/permissions', requirePermission('users.update', 'roles.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  if (id === auth.user.id) throw forbidden('You cannot change your own permissions');
  const { overrides } = parse(overridesSchema, req.body);

  for (const override of overrides) {
    if (override.granted && !hasPermission(auth, override.code)) {
      throw forbidden(`You cannot grant "${override.code}" because you do not have it yourself`);
    }
  }

  await withTransaction(async (client) => {
    assertCanManage(auth, await loadTarget(id, client));
    await client.query(`delete from user_permission_overrides where user_id = $1`, [id]);
    if (overrides.length > 0) {
      let inserted = 0;
      for (const item of overrides) {
        const result = await rawQuery(
          client,
          `insert into user_permission_overrides (user_id, permission_id, granted)
           select $1, p.id, $3 from permissions p where p.code = $2`,
          [id, item.code, item.granted],
        );
        inserted += result.rowCount;
      }
      if (inserted !== overrides.length) throw badRequest('One or more permissions do not exist');
    }
    await logActivity(req, {
      userId: auth.user.id, action: 'user.permissions_updated', entityType: 'user', entityId: id, details: { overrides },
    }, client);
  });

  res.json({ data: { message: 'Permissions updated' } });
});

export default router;
