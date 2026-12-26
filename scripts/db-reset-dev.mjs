#!/usr/bin/env node
/**
 * Reset embedded PGlite (development only). Stop `npm run dev` before running this.
 */
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pgData = path.join(root, 'apps', 'api', '.data', 'pgdata');

if (process.env.DATABASE_URL && /^postgres(ql)?:\/\//.test(process.env.DATABASE_URL)) {
  console.error('db:reset only applies to embedded PGlite (unset DATABASE_URL or use local default).');
  process.exit(1);
}

if (existsSync(pgData)) {
  console.log('Removing', pgData);
  rmSync(pgData, { recursive: true, force: true });
}

console.log('Running migrations…');
const migrate = spawnSync('npm', ['run', 'db:migrate'], { cwd: root, stdio: 'inherit', shell: true });
if (migrate.status !== 0) process.exit(migrate.status ?? 1);

console.log('Ensuring default HQ branch…');
const seedBranch = spawnSync('npx', ['tsx', 'scripts/ensure-hq-branch.ts'], {
  cwd: path.join(root, 'apps', 'api'),
  stdio: 'inherit',
  shell: true,
});
if (seedBranch.status !== 0) process.exit(seedBranch.status ?? 1);

const usersFile = path.join(root, 'ops', 'users.local.json');
if (existsSync(usersFile)) {
  console.log('Provisioning local users…');
  const users = spawnSync('npm', ['run', 'users:provision'], { cwd: root, stdio: 'inherit', shell: true });
  if (users.status !== 0) process.exit(users.status ?? 1);
} else {
  console.log('Skip users:provision (ops/users.local.json not found).');
}

console.log('Done. Start the app with: npm run dev');