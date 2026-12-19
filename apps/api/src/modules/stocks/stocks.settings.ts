import { z } from 'zod';
import { pool, queryOne, type Queryable } from '../../db/pool.js';
import { saveSetting } from '../../services/settings.service.js';
import { DEFAULT_AUTO_PO_SETTINGS, type AutoPoSettings } from './stocks.calc.js';

/** `website_settings` key holding the auto-PO agent settings (the same store as the business rules). */
const KEY = 'stock_auto_po';
const d = DEFAULT_AUTO_PO_SETTINGS;
const count = (fallback: number) => z.coerce.number().int('Enter a whole number').min(1, 'Must be at least 1').max(100_000_000).default(fallback);
const rate = (fallback: number) => z.coerce.number().finite().min(0, 'Cannot be negative').max(1_000_000).default(fallback);

export const autoPoSettingsSchema = z.object({
  low_stock_bottles: count(d.low_stock_bottles),
  low_stock_cases: count(d.low_stock_cases),
  order_bottles: count(d.order_bottles),
  order_cases: count(d.order_cases),
  gst_rate: z.coerce.number().finite().min(0).max(100).default(d.gst_rate),
  rates: z.object({
    label_large: rate(d.rates.label_large),
    label_small: rate(d.rates.label_small),
    cap: rate(d.rates.cap),
    cc_box: rate(d.rates.cc_box),
    monocarton: rate(d.rates.monocarton),
    glass_bottle: rate(d.rates.glass_bottle),
    pet_bottle: rate(d.rates.pet_bottle),
  }).default(d.rates),
});

/** Saved settings merged over the defaults; a missing or unreadable row falls back to the defaults. */
export async function getAutoPoSettings(client: Queryable = pool): Promise<AutoPoSettings> {
  const row = await queryOne<{ value: unknown }>(`select value from website_settings where setting_key = $1`, [KEY], client);
  const parsed = autoPoSettingsSchema.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : DEFAULT_AUTO_PO_SETTINGS;
}

export async function saveAutoPoSettings(value: AutoPoSettings, userId: string, client: Queryable = pool) {
  await saveSetting(KEY, value, userId, client);
}
