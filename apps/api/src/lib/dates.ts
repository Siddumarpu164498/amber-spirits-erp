import { z } from 'zod';
import { env } from '../config/env.js';
import { badRequest } from './errors.js';
import { parse } from './validation.js';

export const RANGE_PRESETS = [
  'today', 'yesterday', 'last_7_days', 'last_30_days', 'this_month', 'previous_month', 'this_year', 'custom',
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

const rangeSchema = z.object({
  range: z.enum(RANGE_PRESETS).optional(),
  from: z.iso.date('Use YYYY-MM-DD').optional(),
  to: z.iso.date('Use YYYY-MM-DD').optional(),
});

export interface DateRange {
  preset: RangePreset;
  /** Inclusive start date (YYYY-MM-DD, business timezone). */
  from: string;
  /** Inclusive end date (YYYY-MM-DD, business timezone). */
  to: string;
  days: number;
}

/** Today's date in the business timezone as YYYY-MM-DD. */
export function businessToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: env.BUSINESS_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
const monthEnd = (date: string) => addDays(monthStart(addDays(monthStart(date), 32)), -1);

/** Resolves `range`/`from`/`to` query parameters into an inclusive date window. */
export function resolveDateRange(input: unknown, fallback: RangePreset = 'this_month'): DateRange {
  const { range, from, to } = parse(rangeSchema, input ?? {});
  const preset: RangePreset = range ?? (from || to ? 'custom' : fallback);
  const today = businessToday();

  let window: { from: string; to: string };
  switch (preset) {
    case 'today': window = { from: today, to: today }; break;
    case 'yesterday': window = { from: addDays(today, -1), to: addDays(today, -1) }; break;
    case 'last_7_days': window = { from: addDays(today, -6), to: today }; break;
    case 'last_30_days': window = { from: addDays(today, -29), to: today }; break;
    case 'this_month': window = { from: monthStart(today), to: today }; break;
    case 'previous_month': {
      const start = monthStart(addDays(monthStart(today), -1));
      window = { from: start, to: monthEnd(start) };
      break;
    }
    case 'this_year': window = { from: `${today.slice(0, 4)}-01-01`, to: today }; break;
    case 'custom': {
      if (!from || !to) throw badRequest('Choose both a start and an end date for a custom range');
      window = { from, to };
      break;
    }
  }

  if (window.from > window.to) throw badRequest('The start date must be on or before the end date');
  const days = daysBetween(window.from, window.to);
  if (days > 3660) throw badRequest('Date ranges are limited to 10 years');
  return { preset, ...window, days };
}

/** The window immediately before `range` with the same length, for period-over-period comparisons. */
export function previousWindow(range: DateRange): { from: string; to: string } {
  if (range.preset === 'this_month' || range.preset === 'previous_month') {
    const start = monthStart(addDays(range.from, -1));
    const end = range.preset === 'this_month' ? addDays(start, range.days - 1) : monthEnd(start);
    return { from: start, to: end < monthEnd(start) ? end : monthEnd(start) };
  }
  return { from: addDays(range.from, -range.days), to: addDays(range.from, -1) };
}

/** Current period label (YYMM) used in document numbers. */
export function businessPeriod(): string {
  const today = businessToday();
  return today.slice(2, 4) + today.slice(5, 7);
}
