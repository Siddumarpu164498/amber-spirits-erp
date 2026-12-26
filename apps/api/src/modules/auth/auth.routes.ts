import { Router, type Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import { env, isProduction, primaryClientOrigin } from '../../config/env.js';
import { pool, query, queryOne, rawQuery, withTransaction } from '../../db/pool.js';
import {
  generateToken,
  hashPassword,
  sha256,
  TIMING_SAFE_DUMMY_HASH,
  verifyPassword,
} from '../../lib/crypto.js';
import { AppError, badRequest, forbidden, notFound, unauthorized } from '../../lib/errors.js';
import { clientIp, userAgent } from '../../lib/request.js';
import { optionalPhone, paginate, paginationSchema, parse, passwordSchema, uuidParam } from '../../lib/validation.js';
import { authenticate, getAuth } from '../../middleware/auth.js';
import { loadAuthContextBySessionHash, serializeAuth } from '../../services/access.service.js';
import { logActivity } from '../../services/activity.service.js';
import { sendPasswordResetEmail } from '../../services/mail.service.js';
import { notifyAdminsAndBranch, notifyUsers } from '../../services/notification.service.js';
import { ALLOWED_IMAGE_TYPES, removeImageByUrl, uploadImage } from '../../services/storage.service.js';

const MAX_FAILED_ATTEMPTS = env.LOGIN_MAX_FAILED_ATTEMPTS;
const LOCK_MINUTES = env.LOGIN_LOCK_MINUTES;
const RESET_TOKEN_MINUTES = 30;

const router = Router();

// Keyed by IP + username: staff in one office share a public IP, so an IP-only limit would lock
// the whole office out at shift start. Guessing passwords is still capped per account here and by
// the account lockout (LOGIN_MAX_FAILED_ATTEMPTS).
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.LOGIN_RATE_LIMIT_PER_15_MIN,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => !isProduction,
  keyGenerator: (req) => {
    const identifier = typeof req.body?.identifier === 'string' ? req.body.identifier.trim().toLowerCase().slice(0, 254) : '';
    return `${ipKeyGenerator(req.ip ?? '')}|${identifier}`;
  },
  message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts. Please wait and try again.' } },
});

const recoveryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please wait and try again.' } },
});

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (ALLOWED_IMAGE_TYPES.includes(file.mimetype)) callback(null, true);
    else callback(new AppError(400, 'Only JPG, PNG, WEBP or GIF images are allowed', 'UPLOAD_ERROR'));
  },
});

const sessionCookieOptions = () => ({
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax' as const,
  path: '/',
});

async function recordLogin(
  req: Request,
  entry: { userId: string | null; identifier: string; portal: string; success: boolean; reason?: string },
) {
  await query(
    `insert into login_history (user_id, identifier, portal, success, failure_reason, ip_address, user_agent)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [entry.userId, entry.identifier, entry.portal, entry.success, entry.reason ?? null, clientIp(req), userAgent(req)],
  );
}

// ---------------------------------------------------------------------
// Public endpoints
// ---------------------------------------------------------------------

/** Public sign-in list: Super Admin, Admin, Stock, Finance, Sales. */
const SIGN_IN_PORTAL_CODES = ['super_admin', 'admin', 'stock_manager', 'accountant', 'cashier'] as const;

router.get('/portals', async (_req, res) => {
  const portals = await query(
    `select code, name, description, scope from roles
      where is_system and code = any($1::text[])
      order by array_position($1::text[], code)`,
    [SIGN_IN_PORTAL_CODES],
  );
  res.json({ data: portals });
});

/** Public sign-in policy, so the sign-in screen states the real lockout rules from configuration. */
router.get('/policy', (_req, res) => {
  res.json({ data: { maxFailedAttempts: MAX_FAILED_ATTEMPTS, lockMinutes: LOCK_MINUTES, resetLinkMinutes: RESET_TOKEN_MINUTES } });
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or username is required').max(254),
  password: z.string().min(1, 'Password is required').max(128),
  portal: z.string().trim().min(1, 'Login portal is required').max(40),
});

interface LoginUserRow {
  id: string;
  full_name: string;
  password_hash: string;
  is_active: boolean;
  failed_login_attempts: number;
  locked_until: Date | null;
  role_code: string;
  role_name: string;
  role_scope: 'company' | 'branch';
}

router.post('/login', loginLimiter, async (req, res) => {
  const { identifier, password, portal } = parse(loginSchema, req.body);

  const user = await queryOne<LoginUserRow>(
    `select u.id, u.full_name, u.password_hash, u.is_active, u.failed_login_attempts, u.locked_until,
            r.code as role_code, r.name as role_name, r.scope as role_scope
       from users u join roles r on r.id = u.role_id
      where lower(u.email) = lower($1) or lower(u.username) = lower($1)
      limit 1`,
    [identifier],
  );

  if (!user) {
    await verifyPassword(password, TIMING_SAFE_DUMMY_HASH);
    await recordLogin(req, { userId: null, identifier, portal, success: false, reason: 'unknown_account' });
    throw unauthorized('Invalid email/username or password');
  }

  if (user.locked_until && user.locked_until.getTime() > Date.now()) {
    await recordLogin(req, { userId: user.id, identifier, portal, success: false, reason: 'locked' });
    const minutes = Math.ceil((user.locked_until.getTime() - Date.now()) / 60_000);
    throw new AppError(423, `Account temporarily locked. Try again in ${minutes} minute(s).`, 'ACCOUNT_LOCKED');
  }

  const passwordValid = await verifyPassword(password, user.password_hash);
  if (!passwordValid) {
    const attempts = user.failed_login_attempts + 1;
    const lock = attempts >= MAX_FAILED_ATTEMPTS;
    await query(
      `update users set failed_login_attempts = $2,
              locked_until = case when $3 then now() + make_interval(mins => $4) else locked_until end
        where id = $1`,
      [user.id, lock ? 0 : attempts, lock, LOCK_MINUTES],
    );
    await recordLogin(req, { userId: user.id, identifier, portal, success: false, reason: 'invalid_password' });
    if (lock) {
      await notifyUsers([user.id], {
        type: 'warning',
        title: 'Account temporarily locked',
        message: `Your account was locked for ${LOCK_MINUTES} minutes after ${MAX_FAILED_ATTEMPTS} failed sign-in attempts.`,
      });
      await notifyAdminsAndBranch(
        {
          type: 'warning',
          title: 'User account locked',
          message: `${user.full_name}'s account was locked after repeated failed sign-in attempts.`,
          link: '/settings?tab=login-history',
        },
        { excludeUserId: user.id },
      );
    }
    throw unauthorized('Invalid email/username or password');
  }

  if (!user.is_active) {
    await recordLogin(req, { userId: user.id, identifier, portal, success: false, reason: 'inactive' });
    throw forbidden('This account has been deactivated. Contact your administrator.', 'ACCOUNT_INACTIVE');
  }

  if (user.role_code !== portal) {
    await recordLogin(req, { userId: user.id, identifier, portal, success: false, reason: 'wrong_portal' });
    // The password was already verified above, so naming the correct portal reveals nothing new
    // and lets the sign-in screen offer a one-click switch.
    throw new AppError(
      403,
      `This account belongs to the ${user.role_name} portal. Please sign in from the correct portal.`,
      'WRONG_PORTAL',
      { portal: user.role_code },
    );
  }

  if (user.role_scope === 'branch') {
    const assigned = await queryOne<{ count: number }>(
      `select count(*)::int as count from user_branches ub join branches b on b.id = ub.branch_id
        where ub.user_id = $1 and b.status = 'active'`,
      [user.id],
    );
    if (!assigned?.count) {
      await recordLogin(req, { userId: user.id, identifier, portal, success: false, reason: 'no_active_branch' });
      throw forbidden('Your account is not assigned to any active branch. Contact your administrator.', 'NO_BRANCH');
    }
  }

  const token = generateToken();
  const ttlMs = env.SESSION_TTL_HOURS * 60 * 60 * 1000;
  await withTransaction(async (client) => {
    const session = await queryOne<{ id: string }>(
      `insert into sessions (user_id, token_hash, ip_address, user_agent, expires_at)
       values ($1, $2, $3, $4, now() + make_interval(secs => $5)) returning id`,
      [user.id, sha256(token), clientIp(req), userAgent(req), ttlMs / 1000],
      client,
    );
    if (env.MAX_SESSIONS_PER_USER > 0) {
      // Per-user device limit: keep the newest sessions, end the least recently used ones.
      await client.query(
        `update sessions set revoked_at = now()
          where id in (select id from sessions
                        where user_id = $1 and id <> $2 and revoked_at is null and expires_at > now()
                        order by last_seen_at desc, created_at desc offset $3)`,
        [user.id, session!.id, env.MAX_SESSIONS_PER_USER - 1],
      );
    }
    await client.query(
      `update users set failed_login_attempts = 0, locked_until = null, last_login_at = now() where id = $1`,
      [user.id],
    );
  });
  await recordLogin(req, { userId: user.id, identifier, portal, success: true });
  await logActivity(req, { userId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id, details: { portal } });

  const auth = await loadAuthContextBySessionHash(sha256(token));
  if (!auth) throw new AppError(500, 'Failed to establish session');

  res.cookie(env.SESSION_COOKIE_NAME, token, { ...sessionCookieOptions(), maxAge: ttlMs });
  res.json({ data: serializeAuth(auth) });
});

// Accepts email or username (users sign in with usernames); `email` is kept for older clients.
const forgotSchema = z
  .object({
    identifier: z.string().trim().min(1).max(254).optional(),
    email: z.string().trim().min(1).max(254).optional(),
  })
  .transform((value) => value.identifier ?? value.email ?? '')
  .refine((value) => value.length > 0, { message: 'Enter your email or username' });

router.post('/forgot-password', recoveryLimiter, async (req, res) => {
  const identifier = parse(forgotSchema, req.body);
  const user = await queryOne<{ id: string; full_name: string; email: string }>(
    `select id, full_name, email from users
      where (lower(email) = lower($1) or lower(username) = lower($1)) and is_active
      limit 1`,
    [identifier],
  );

  if (user) {
    const token = generateToken();
    await withTransaction(async (client) => {
      await client.query(
        `update password_reset_tokens set used_at = now() where user_id = $1 and used_at is null`,
        [user.id],
      );
      await client.query(
        `insert into password_reset_tokens (user_id, token_hash, expires_at)
         values ($1, $2, now() + make_interval(mins => $3))`,
        [user.id, sha256(token), RESET_TOKEN_MINUTES],
      );
    });
    const resetUrl = `${primaryClientOrigin}/reset-password?token=${encodeURIComponent(token)}`;
    // Sent in the background: a slow mail server must not delay the response, and equal response
    // times avoid revealing which accounts exist.
    void sendPasswordResetEmail(user.email, user.full_name, resetUrl, RESET_TOKEN_MINUTES).catch((error) => {
      console.error(`[mail] Password reset email to user ${user.id} failed:`, error instanceof Error ? error.message : error);
    });
    await logActivity(req, { userId: user.id, action: 'auth.password_reset_requested', entityType: 'user', entityId: user.id });
  }

  // Same response whether or not the account exists, to prevent account enumeration.
  res.json({
    data: { message: 'If an account matches, a password reset link has been sent to its email address.' },
  });
});

const resetSchema = z.object({
  token: z.string().min(20).max(200),
  newPassword: passwordSchema,
});

router.post('/reset-password', recoveryLimiter, async (req, res) => {
  const { token, newPassword } = parse(resetSchema, req.body);
  const record = await queryOne<{ id: string; user_id: string }>(
    `select t.id, t.user_id from password_reset_tokens t join users u on u.id = t.user_id
      where t.token_hash = $1 and t.used_at is null and t.expires_at > now() and u.is_active`,
    [sha256(token)],
  );
  if (!record) throw badRequest('This reset link is invalid or has expired. Please request a new one.');

  const passwordHash = await hashPassword(newPassword);
  await withTransaction(async (client) => {
    await client.query(
      `update users set password_hash = $2, must_change_password = false, password_changed_at = now(),
              failed_login_attempts = 0, locked_until = null
        where id = $1`,
      [record.user_id, passwordHash],
    );
    await client.query(`update password_reset_tokens set used_at = now() where id = $1`, [record.id]);
    await client.query(`update sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [record.user_id]);
    await notifyUsers([record.user_id], {
      type: 'success',
      title: 'Password reset',
      message: 'Your password was reset and all previous sessions were signed out.',
    }, client);
  });
  await logActivity(req, { userId: record.user_id, action: 'auth.password_reset', entityType: 'user', entityId: record.user_id });

  res.json({ data: { message: 'Password updated. You can now sign in with your new password.' } });
});

// ---------------------------------------------------------------------
// Authenticated endpoints (allowed while a password change is pending)
// ---------------------------------------------------------------------

const pending = authenticate({ allowPendingPasswordChange: true });

router.post('/logout', async (req, res) => {
  const token: unknown = req.cookies?.[env.SESSION_COOKIE_NAME];
  if (typeof token === 'string' && token) {
    const session = await queryOne<{ user_id: string }>(
      `update sessions set revoked_at = now() where token_hash = $1 and revoked_at is null returning user_id`,
      [sha256(token)],
    );
    if (session) await logActivity(req, { userId: session.user_id, action: 'auth.logout', entityType: 'user', entityId: session.user_id });
  }
  res.clearCookie(env.SESSION_COOKIE_NAME, sessionCookieOptions());
  res.json({ data: { message: 'Signed out' } });
});

router.get('/me', pending, (req, res) => {
  res.json({ data: serializeAuth(getAuth(req)) });
});

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required').max(128),
    newPassword: passwordSchema,
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    path: ['newPassword'],
    message: 'New password must be different from the current password',
  });

router.post('/change-password', pending, async (req, res) => {
  const auth = getAuth(req);
  const { currentPassword, newPassword } = parse(changePasswordSchema, req.body);

  const row = await queryOne<{ password_hash: string }>(`select password_hash from users where id = $1`, [auth.user.id]);
  if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
    throw new AppError(422, 'Current password is incorrect', 'VALIDATION_ERROR', { currentPassword: 'Current password is incorrect' });
  }

  const passwordHash = await hashPassword(newPassword);
  await withTransaction(async (client) => {
    await client.query(
      `update users set password_hash = $2, must_change_password = false, password_changed_at = now() where id = $1`,
      [auth.user.id, passwordHash],
    );
    await client.query(
      `update sessions set revoked_at = now() where user_id = $1 and id <> $2 and revoked_at is null`,
      [auth.user.id, auth.sessionId],
    );
    await notifyUsers([auth.user.id], {
      type: 'success',
      title: 'Password changed',
      message: 'Your password was changed. Other active sessions were signed out.',
    }, client);
  });
  await logActivity(req, { userId: auth.user.id, action: 'auth.password_changed', entityType: 'user', entityId: auth.user.id });

  res.json({ data: { message: 'Password changed successfully' } });
});

// ---------------------------------------------------------------------
// Authenticated endpoints
// ---------------------------------------------------------------------

const active = authenticate();

const profileSchema = z.object({
  fullName: z.string().trim().min(2, 'Name is too short').max(120),
  phone: optionalPhone(),
});

router.patch('/profile', active, async (req, res) => {
  const auth = getAuth(req);
  const body = parse(profileSchema, req.body);
  await query(`update users set full_name = $2, phone = $3 where id = $1`, [auth.user.id, body.fullName, body.phone ?? null]);
  await logActivity(req, { userId: auth.user.id, action: 'user.profile_updated', entityType: 'user', entityId: auth.user.id });
  const refreshed = await refreshedAuth(req);
  res.json({ data: serializeAuth(refreshed) });
});

router.post('/avatar', active, avatarUpload.single('avatar'), async (req, res) => {
  const auth = getAuth(req);
  if (!req.file) throw badRequest('Please choose an image to upload');
  const { url } = await uploadImage(`avatars/${auth.user.id}`, req.file);
  const previous = auth.user.avatarUrl;
  await query(`update users set avatar_url = $2 where id = $1`, [auth.user.id, url]);
  await removeImageByUrl(previous).catch(() => undefined);
  await logActivity(req, { userId: auth.user.id, action: 'user.avatar_updated', entityType: 'user', entityId: auth.user.id });
  res.json({ data: serializeAuth(await refreshedAuth(req)) });
});

router.delete('/avatar', active, async (req, res) => {
  const auth = getAuth(req);
  await query(`update users set avatar_url = null where id = $1`, [auth.user.id]);
  await removeImageByUrl(auth.user.avatarUrl).catch(() => undefined);
  res.json({ data: serializeAuth(await refreshedAuth(req)) });
});

router.get('/sessions', active, async (req, res) => {
  const auth = getAuth(req);
  const sessions = await query(
    `select id, ip_address, user_agent, created_at, last_seen_at, expires_at, (id = $2) as is_current
       from sessions
      where user_id = $1 and revoked_at is null and expires_at > now()
      order by last_seen_at desc`,
    [auth.user.id, auth.sessionId],
  );
  res.json({ data: sessions });
});

router.delete('/sessions/:id', active, async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  if (id === auth.sessionId) throw badRequest('Use sign out to end your current session');
  const revoked = await queryOne(
    `update sessions set revoked_at = now() where id = $1 and user_id = $2 and revoked_at is null returning id`,
    [id, auth.user.id],
  );
  if (!revoked) throw notFound('Session not found');
  await logActivity(req, { userId: auth.user.id, action: 'auth.session_revoked', entityType: 'session', entityId: id });
  res.json({ data: { message: 'Session signed out' } });
});

router.post('/sessions/revoke-others', active, async (req, res) => {
  const auth = getAuth(req);
  const result = await rawQuery(
    pool,
    `update sessions set revoked_at = now() where user_id = $1 and id <> $2 and revoked_at is null`,
    [auth.user.id, auth.sessionId],
  );
  await logActivity(req, {
    userId: auth.user.id,
    action: 'auth.sessions_revoked',
    entityType: 'user',
    entityId: auth.user.id,
    details: { count: result.rowCount },
  });
  res.json({ data: { revoked: result.rowCount ?? 0 } });
});

router.get('/login-history', active, async (req, res) => {
  const auth = getAuth(req);
  const { page, pageSize } = parse(paginationSchema, req.query);
  const { limit, offset } = paginate(page, pageSize);
  const [rows, total] = await Promise.all([
    query(
      `select id, portal, success, failure_reason, ip_address, user_agent, created_at
         from login_history where user_id = $1 order by created_at desc limit $2 offset $3`,
      [auth.user.id, limit, offset],
    ),
    queryOne<{ count: number }>(`select count(*)::int as count from login_history where user_id = $1`, [auth.user.id]),
  ]);
  res.json({ data: rows, pagination: { page, pageSize, total: total?.count ?? 0 } });
});

async function refreshedAuth(req: Request) {
  const token = req.cookies?.[env.SESSION_COOKIE_NAME] as string;
  const auth = await loadAuthContextBySessionHash(sha256(token));
  if (!auth) throw unauthorized();
  return auth;
}
export default router;
