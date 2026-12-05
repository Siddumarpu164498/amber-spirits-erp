import { z } from 'zod';
import { pool, queryOne, type Queryable } from '../db/pool.js';

export const businessRulesSchema = z.object({
  /** Highest discount (percent of the bill) staff may apply. 0 disables discounts. */
  max_discount_percent: z.coerce.number().min(0).max(100).default(0),
  /** Hours after a sale during which it may be voided. Null = no time limit. */
  sale_void_window_hours: z.coerce.number().int().min(1).max(8760).nullable().default(null),
  /** Days after a sale during which items may be returned. Null = no time limit. */
  return_window_days: z.coerce.number().int().min(1).max(3650).nullable().default(null),
  notify_new_sales: z.boolean().default(true),
  receipt_footer: z.string().trim().max(500).nullable().default(null),
});
export type BusinessRules = z.infer<typeof businessRulesSchema>;

export const companyProfileSchema = z.object({
  name: z.string().trim().max(150).nullable().default(null),
  legal_name: z.string().trim().max(200).nullable().default(null),
  gstin: z.string().trim().toUpperCase().max(20).nullable().default(null),
  address: z.string().trim().max(400).nullable().default(null),
  phone: z.string().trim().max(30).nullable().default(null),
  email: z.string().trim().max(254).nullable().default(null),
});
export type CompanyProfile = z.infer<typeof companyProfileSchema>;

async function readSetting(key: string, client: Queryable) {
  const row = await queryOne<{ value: unknown }>(`select value from website_settings where setting_key = $1`, [key], client);
  return row?.value ?? {};
}

export async function getBusinessRules(client: Queryable = pool): Promise<BusinessRules> {
  const parsed = businessRulesSchema.safeParse(await readSetting('business_rules', client));
  return parsed.success ? parsed.data : businessRulesSchema.parse({});
}

export async function getCompanyProfile(client: Queryable = pool): Promise<CompanyProfile> {
  const parsed = companyProfileSchema.safeParse(await readSetting('company_profile', client));
  return parsed.success ? parsed.data : companyProfileSchema.parse({});
}

export async function saveSetting(key: string, value: unknown, userId: string, client: Queryable = pool) {
  await queryOne(
    `insert into website_settings (setting_key, value, updated_by) values ($1, $2, $3)
     on conflict (setting_key) do update set value = excluded.value, updated_by = excluded.updated_by`,
    [key, JSON.stringify(value), userId],
    client,
  );
}
