import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { z } from 'zod';
import { endPool, queryOne } from '../db/pool.js';
import { hashPassword } from '../lib/crypto.js';
import { passwordSchema } from '../lib/validation.js';

/**
 * Creates the first Super Admin (company owner) account.
 * Values come from SEED_ADMIN_* environment variables or interactive prompts;
 * nothing is hardcoded.
 */
const inputSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required'),
  email: z.email('Invalid email'),
  username: z.string().trim().regex(/^[a-zA-Z0-9._-]{3,40}$/, 'Username must be 3-40 letters, digits, ., _ or -'),
  password: passwordSchema,
});

async function main() {
  const rl = createInterface({ input: stdin, output: stdout });
  const ask = async (label: string, envKey: string) => process.env[envKey] || (await rl.question(`${label}: `));

  const input = inputSchema.parse({
    fullName: await ask('Full name', 'SEED_ADMIN_NAME'),
    email: await ask('Email', 'SEED_ADMIN_EMAIL'),
    username: await ask('Username', 'SEED_ADMIN_USERNAME'),
    password: await ask('Password (min 8 chars, letters + numbers)', 'SEED_ADMIN_PASSWORD'),
  });
  rl.close();

  const role = await queryOne<{ id: string }>(`select id from roles where code = 'super_admin'`);
  if (!role) throw new Error('Roles are missing. Run "npm run db:migrate" first.');

  const created = await queryOne<{ id: string }>(
    `insert into users (role_id, full_name, email, username, password_hash)
     values ($1, $2, $3, $4, $5) returning id`,
    [role.id, input.fullName, input.email, input.username, await hashPassword(input.password)],
  );
  console.info(`Super Admin created (id ${created?.id}). Sign in through the Super Admin portal.`);
}

main()
  .catch((error) => {
    if (error instanceof z.ZodError) {
      for (const issue of error.issues) console.error(`- ${issue.path.join('.')}: ${issue.message}`);
    } else if ((error as { code?: string }).code === '23505') {
      console.error('A user with that email or username already exists.');
    } else {
      console.error(error);
    }
    process.exitCode = 1;
  })
  .finally(() => endPool());
