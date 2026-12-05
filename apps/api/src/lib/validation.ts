import { z } from 'zod';
import { validationError } from './errors.js';

/** Parses input against a schema, throwing a 422 with per-field messages on failure. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join('.') || '_';
      if (!fields[key]) fields[key] = issue.message;
    }
    throw validationError(fields);
  }
  return result.data;
}

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

export const optionalText = (max = 500) =>
  z.preprocess(emptyToUndefined, z.string().trim().max(max).optional());

export const nullableText = (max = 500) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    z.string().trim().max(max).nullable().optional(),
  );

export const uuidParam = z.guid('Invalid identifier');

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');

// ---------------------------------------------------------------------------
// Shared field rules — the web app enforces the same rules while typing
// (apps/web/src/lib/inputRules.ts); these are the authoritative checks.
// ---------------------------------------------------------------------------

/** Phone numbers: digits with optional leading +, spaces, hyphens or brackets; 7–15 digits. */
export const phoneSchema = (message = 'Enter a valid phone number (digits only)') =>
  z
    .string()
    .trim()
    .refine((value) => {
      if (!/^\+?[0-9\s()-]+$/.test(value)) return false;
      const digits = value.replace(/\D/g, '').length;
      return digits >= 7 && digits <= 15;
    }, message);

/** Optional phone: empty string becomes null. */
export const optionalPhone = (message?: string) =>
  z.preprocess((v) => (v === '' || v === undefined ? null : v), phoneSchema(message).nullable().optional());

/** People's names: letters (any alphabet), spaces, dots, apostrophes and hyphens — no digits. */
export const personName = (label = 'Name', max = 150) =>
  z
    .string()
    .trim()
    .min(2, `${label} is required`)
    .max(max)
    .regex(/^[\p{L}\p{M}\s.'-]+$/u, `${label} can only contain letters, spaces, dots, apostrophes or hyphens`);

/** Optional person name: empty string becomes null. */
export const optionalPersonName = (label = 'Name', max = 150) =>
  z.preprocess((v) => (v === '' || v === undefined ? null : v), personName(label, max).nullable().optional());

/**
 * Screens page through 20–100 rows, but exports and full statements (e.g. the material stock
 * statement, "Export all" buttons) fetch everything in one request, so the cap is the export size.
 */
export const MAX_PAGE_SIZE = 5000;

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
});

export function paginate(page: number, pageSize: number) {
  return { limit: pageSize, offset: (page - 1) * pageSize };
}
