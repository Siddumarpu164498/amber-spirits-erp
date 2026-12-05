#!/usr/bin/env node
/**
 * RBAC portal e2e: verifies every provisioned user against a running API.
 *
 *   E2E_USERS_FILE=../../ops/users.local.json node tests/e2e/rbac-portals.e2e.mjs
 *
 * For each user in the provisioning file it checks that:
 *  1. sign-in through the user's own portal succeeds and /auth/me reports the right role,
 *  2. sign-in through a different portal is rejected with WRONG_PORTAL,
 *  3. a permission-gated endpoint matches the role (users list: admins only),
 *  4. logout revokes the session.
 * Credentials come only from the users file — nothing is hardcoded.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const API = (process.env.E2E_API_BASE_URL ?? `http://localhost:${process.env.PORT ?? 4000}/api`).replace(/\/$/, '');
const usersFile = process.env.E2E_USERS_FILE ?? process.argv[2];
if (!usersFile) {
  console.error('Set E2E_USERS_FILE (or pass the path) to the users provisioning JSON.');
  process.exit(2);
}

const { users } = JSON.parse(await readFile(path.resolve(usersFile), 'utf8'));
const CAN_LIST_USERS = new Set(['super_admin', 'admin']);
let failures = 0;

const check = (ok, label, detail = '') => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${label}${ok || !detail ? '' : ` — ${detail}`}`);
};

async function call(method, url, { body, cookie } = {}) {
  const res = await fetch(`${API}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, json, cookie: setCookie ? setCookie.split(';')[0] : null };
}

const health = await call('GET', '/ready');
check(health.status === 200, `API ready at ${API}`, `status ${health.status}`);
if (health.status !== 200) process.exit(1);

for (const user of users) {
  console.log(`\n${user.username} (${user.role})`);
  const login = await call('POST', '/auth/login', {
    body: { identifier: user.username, password: user.password, portal: user.role },
  });
  check(login.status === 200 && login.cookie, 'signs in through own portal', `status ${login.status} ${login.json?.error?.code ?? ''}`);
  if (login.status !== 200) continue;

  const me = await call('GET', '/auth/me', { cookie: login.cookie });
  check(me.json?.data?.user?.role?.code === user.role, '/auth/me reports correct role', JSON.stringify(me.json?.data?.user?.role));

  const otherPortal = user.role === 'cashier' ? 'super_admin' : 'cashier';
  const wrong = await call('POST', '/auth/login', {
    body: { identifier: user.username, password: user.password, portal: otherPortal },
  });
  check(wrong.status === 403 && wrong.json?.error?.code === 'WRONG_PORTAL', `rejected on "${otherPortal}" portal`, `status ${wrong.status}`);

  const list = await call('GET', '/users', { cookie: login.cookie });
  const expected = CAN_LIST_USERS.has(user.role) ? 200 : 403;
  check(list.status === expected, `GET /users → ${expected}`, `got ${list.status}`);

  await call('POST', '/auth/logout', { cookie: login.cookie });
  const after = await call('GET', '/auth/me', { cookie: login.cookie });
  check(after.status === 401, 'session revoked after logout', `got ${after.status}`);
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll RBAC checks passed');
process.exit(failures ? 1 : 0);
