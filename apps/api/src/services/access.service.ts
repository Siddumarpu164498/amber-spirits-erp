import { query, queryOne, type Queryable, pool } from '../db/pool.js';
import type { AuthBranch, AuthContext, AuthUser, RoleScope } from '../types/auth.js';

interface SessionUserRow {
  session_id: string;
  user_id: string;
  full_name: string;
  email: string;
  username: string;
  phone: string | null;
  avatar_url: string | null;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | null;
  role_id: string;
  role_code: string;
  role_name: string;
  role_scope: RoleScope;
  role_level: number;
  last_seen_at: Date;
}

/** Effective permissions = role grants + per-user grants - per-user revocations. */
export async function loadPermissions(userId: string, roleId: string, client: Queryable = pool) {
  const rows = await query<{ code: string }>(
    `select p.code from role_permissions rp join permissions p on p.id = rp.permission_id where rp.role_id = $1
     union
     select p.code from user_permission_overrides o join permissions p on p.id = o.permission_id
       where o.user_id = $2 and o.granted
     except
     select p.code from user_permission_overrides o join permissions p on p.id = o.permission_id
       where o.user_id = $2 and not o.granted`,
    [roleId, userId],
    client,
  );
  return new Set(rows.map((row) => row.code));
}

export async function loadBranches(userId: string, scope: RoleScope, client: Queryable = pool) {
  if (scope === 'company') {
    return query<AuthBranch>(`select id, name, code, status from branches order by name`, [], client);
  }
  return query<AuthBranch>(
    `select b.id, b.name, b.code, b.status
       from user_branches ub join branches b on b.id = ub.branch_id
      where ub.user_id = $1
      order by b.name`,
    [userId],
    client,
  );
}

export async function loadAuthContextBySessionHash(tokenHash: string): Promise<AuthContext | null> {
  const row = await queryOne<SessionUserRow>(
    `select s.id as session_id, s.last_seen_at,
            u.id as user_id, u.full_name, u.email, u.username, u.phone, u.avatar_url, u.is_active,
            u.must_change_password, u.last_login_at,
            r.id as role_id, r.code as role_code, r.name as role_name, r.scope as role_scope, r.level as role_level
       from sessions s
       join users u on u.id = s.user_id
       join roles r on r.id = u.role_id
      where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now()`,
    [tokenHash],
  );
  if (!row || !row.is_active) return null;

  if (Date.now() - new Date(row.last_seen_at).getTime() > 60_000) {
    await query(`update sessions set last_seen_at = now() where id = $1`, [row.session_id]);
  }

  return buildAuthContext(row);
}

async function buildAuthContext(row: SessionUserRow): Promise<AuthContext> {
  const user: AuthUser = {
    id: row.user_id,
    fullName: row.full_name,
    email: row.email,
    username: row.username,
    phone: row.phone,
    avatarUrl: row.avatar_url,
    mustChangePassword: row.must_change_password,
    lastLoginAt: row.last_login_at,
    role: {
      id: row.role_id,
      code: row.role_code,
      name: row.role_name,
      scope: row.role_scope,
      level: row.role_level,
    },
  };

  const [permissions, branches] = await Promise.all([
    loadPermissions(user.id, user.role.id),
    loadBranches(user.id, user.role.scope),
  ]);

  return {
    user,
    sessionId: row.session_id,
    permissions,
    branches,
    isCompanyWide: user.role.scope === 'company',
  };
}

/** Nil UUID: a service-key request has no session row, but session-scoped queries still need a valid uuid. */
const SERVICE_SESSION_ID = '00000000-0000-0000-0000-000000000000';

/**
 * Auth context for a machine caller (service API key): acts as the configured user, so the user's role,
 * extra grants and branch scope all apply. Returns null if the user is missing or inactive.
 */
export async function loadAuthContextForServiceUser(identifier: string): Promise<AuthContext | null> {
  const row = await queryOne<SessionUserRow>(
    `select $2::text as session_id, now() as last_seen_at,
            u.id as user_id, u.full_name, u.email, u.username, u.phone, u.avatar_url, u.is_active,
            false as must_change_password, u.last_login_at,
            r.id as role_id, r.code as role_code, r.name as role_name, r.scope as role_scope, r.level as role_level
       from users u join roles r on r.id = u.role_id
      where lower(u.email) = lower($1) or lower(u.username) = lower($1)
      limit 1`,
    [identifier, SERVICE_SESSION_ID],
  );
  if (!row || !row.is_active) return null;
  return buildAuthContext(row);
}

export function hasPermission(auth: AuthContext, permission: string) {
  return auth.user.role.code === 'super_admin' || auth.permissions.has(permission);
}

/** Permissions that open purchase-price data (cost price, stock at cost, COGS, margin). */
export const COST_PERMISSIONS = ['finance.view', 'profit_loss.view', 'purchases.view'] as const;

/** Cost / margin data is shown only to finance, P&L and purchasing roles (never to Sales or Drivers). */
export function canSeeCost(auth: AuthContext) {
  return COST_PERMISSIONS.some((permission) => hasPermission(auth, permission));
}

/** Blanks the given cost fields on each row for users who may not see cost. */
export function redactCost<T extends Record<string, unknown>>(auth: AuthContext, rows: T[], keys: readonly string[]): T[] {
  if (canSeeCost(auth)) return rows;
  return rows.map((row) => {
    const copy: Record<string, unknown> = { ...row };
    for (const key of keys) if (key in copy) copy[key] = null;
    return copy as T;
  });
}

/** Public shape returned to the frontend by /auth/me and /auth/login. */
export function serializeAuth(auth: AuthContext) {
  const permissions =
    auth.user.role.code === 'super_admin' ? ['*'] : [...auth.permissions].sort();
  return {
    user: auth.user,
    permissions,
    branches: auth.branches,
    isCompanyWide: auth.isCompanyWide,
  };
}
