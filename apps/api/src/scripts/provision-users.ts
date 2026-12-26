/**
 * Idempotent user provisioning from a JSON file (no credentials live in source code).
 *
 *   npm run users:provision -- ../../ops/users.local.json
 *   USERS_FILE=/secure/path/users.json npm run users:provision
 *
 * File format: see ops/users.example.json. For each entry the user is created, or — if a user with
 * the same username or email exists — updated (role, name, password, branches) and unlocked.
 * Branch-scoped roles must list branch codes; company-scoped roles see every branch automatically.
 * Add "deactivateOthers": true at the top level to deactivate every user NOT listed in the file.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { endPool, initDatabase, query, queryOne, withTransaction, type PoolClient } from '../db/pool.js';
import { hashPassword } from '../lib/crypto.js';
import { passwordSchema } from '../lib/validation.js';

const userSchema = z.object({
  role: z.string().trim().min(2),
  fullName: z.string().trim().min(2),
  email: z.email(),
  username: z.string().trim().regex(/^[a-zA-Z0-9._-]{3,40}$/, 'Username must be 3-40 letters, digits, ., _ or -'),
  password: passwordSchema,
  phone: z.string().trim().max(30).optional(),
  branches: z.array(z.string().trim().min(1)).default([]),
  mustChangePassword: z.boolean().default(false),
});

const fileSchema = z.object({
  deactivateOthers: z.boolean().default(false),
  users: z.array(userSchema).min(1),
});

type UserInput = z.infer<typeof userSchema>;

async function provision(client: PoolClient, input: UserInput) {
  const role = await queryOne<{ id: string; name: string; scope: 'company' | 'branch' }>(
    `select id, name, scope from roles where code = $1`,
    [input.role],
    client,
  );
  if (!role) throw new Error(`[${input.username}] Unknown role "${input.role}". Run "npm run db:migrate" first.`);

  const branchIds: string[] = [];
  for (const code of input.branches) {
    const branch = await queryOne<{ id: string }>(`select id from branches where upper(code) = upper($1)`, [code], client);
    if (!branch) throw new Error(`[${input.username}] Unknown branch code "${code}".`);
    branchIds.push(branch.id);
  }
  if (role.scope === 'branch' && branchIds.length === 0) {
    throw new Error(`[${input.username}] Role "${input.role}" is branch-scoped — list at least one branch code in "branches".`);
  }

  const passwordHash = await hashPassword(input.password);
  const existing = await query<{ id: string }>(
    `select id from users where lower(username) = lower($1) or lower(email) = lower($2)`,
    [input.username, input.email],
    client,
  );
  if (existing.length > 1) {
    throw new Error(`[${input.username}] Username and email belong to two different existing users — resolve manually.`);
  }

  let userId: string;
  let action: 'created' | 'updated';
  if (existing[0]) {
    userId = existing[0].id;
    action = 'updated';
    await query(
      `update users set role_id = $2, full_name = $3, email = $4, username = $5, phone = coalesce($6, phone),
              password_hash = $7, must_change_password = $8, is_active = true,
              failed_login_attempts = 0, locked_until = null, password_changed_at = now(), updated_at = now()
        where id = $1`,
      [userId, role.id, input.fullName, input.email, input.username, input.phone ?? null, passwordHash, input.mustChangePassword],
      client,
    );
  } else {
    const created = await queryOne<{ id: string }>(
      `insert into users (role_id, full_name, email, username, phone, password_hash, must_change_password)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [role.id, input.fullName, input.email, input.username, input.phone ?? null, passwordHash, input.mustChangePassword],
      client,
    );
    userId = created!.id;
    action = 'created';
  }

  await query(`delete from user_branches where user_id = $1`, [userId], client);
  for (const branchId of branchIds) {
    await query(`insert into user_branches (user_id, branch_id) values ($1, $2)`, [userId, branchId], client);
  }

  // Existing sessions must not keep the old role or password alive.
  await query(`update sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [userId], client);

  const scope = role.scope === 'company' ? 'all branches' : input.branches.join(', ');
  console.info(`  ✓ ${action.padEnd(7)} ${input.username.padEnd(16)} ${role.name.padEnd(14)} (${scope})`);
  return userId;
}

async function main() {
  const fileArg = process.argv[2] ?? process.env.USERS_FILE;
  if (!fileArg) throw new Error('Pass the users file path as an argument or via USERS_FILE (see ops/users.example.json).');

  const filePath = path.resolve(fileArg);
  const data = fileSchema.parse(JSON.parse(await readFile(filePath, 'utf8')));
  const usernames = new Set(data.users.map((user) => user.username.toLowerCase()));
  if (usernames.size !== data.users.length) throw new Error('Duplicate usernames in the users file.');

  console.info(`Provisioning ${data.users.length} user(s) from ${filePath}`);
  await initDatabase();
  await withTransaction(async (client) => {
    const ids: string[] = [];
    for (const user of data.users) ids.push(await provision(client, user));

    if (data.deactivateOthers) {
      const deactivated = await query<{ username: string }>(
        `update users set is_active = false, updated_at = now()
          where is_active and not (id = any($1::uuid[])) returning username`,
        [ids],
        client,
      );
      await query(
        `update sessions set revoked_at = now()
          where revoked_at is null and not (user_id = any($1::uuid[]))`,
        [ids],
        client,
      );
      for (const row of deactivated) console.info(`  – deactivated ${row.username}`);
    }
  });
  console.info('Done.');
}

main()
  .catch((error) => {
    if (error instanceof z.ZodError) {
      for (const issue of error.issues) console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
    } else {
      console.error(error instanceof Error ? error.message : error);
    }
    process.exitCode = 1;
  })
  .finally(() => endPool());
