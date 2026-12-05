/**
 * Shared configuration for e2e / smoke suites.
 * Every value comes from the environment (see apps/api/.env.test.example) — nothing is hardcoded.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing required test environment variable: ${name} (see apps/api/.env.test.example)`);
    process.exit(1);
  }
  return value;
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

export const API_BASE = (process.env.E2E_API_BASE_URL ?? `http://localhost:${process.env.PORT ?? 4000}/api`).replace(/\/$/, '');

/** Directory holding client source spreadsheets used as import fixtures (git-ignored). */
export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? path.join(repoRoot, 'data'));

/** Local uploads directory of the API (where private imports are written in development). */
export const UPLOADS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../uploads');

export const credentials = {
  get superAdmin() {
    return { identifier: required('E2E_SUPER_ADMIN_USER'), password: required('E2E_SUPER_ADMIN_PASSWORD') };
  },
  get finance() {
    return { identifier: required('E2E_FINANCE_USER'), password: required('E2E_FINANCE_PASSWORD') };
  },
};
