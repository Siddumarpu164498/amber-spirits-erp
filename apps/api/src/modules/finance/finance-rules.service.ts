import { query } from '../../db/pool.js';
import { closingStock, wastagePercent } from './finance.calc.js';

export const FINANCE_RULE_KEYS = [
  'closing_stock_formula',
  'wastage_percent_denominator',
  'b_transfer_semantics',
  'wens_roadlines_import',
  'cost_sheet_approval_policy',
] as const;

export type FinanceRuleKey = (typeof FINANCE_RULE_KEYS)[number];

export type FinanceRuleRow = {
  rule_key: string;
  label: string;
  value_json: {
    mode?: string;
    enabled?: boolean;
    warning?: string;
    [key: string]: unknown;
  };
  description: string | null;
  confirmed_at: string | null;
  confirmed_by: string | null;
};

export async function listFinanceRules(): Promise<FinanceRuleRow[]> {
  return query<FinanceRuleRow>(
    `select rule_key, label, value_json, description, confirmed_at, confirmed_by
       from finance_business_rules
      order by rule_key`,
  );
}

export function ruleWarnings(rules: FinanceRuleRow[]): string[] {
  const out: string[] = [];
  for (const rule of rules) {
    const v = rule.value_json ?? {};
    // A rule confirmed as "manual" or "off" is a deliberate business decision, not a pending question.
    if (rule.confirmed_at && (v.mode === 'manual' || v.mode === 'disabled')) continue;
    if (!rule.confirmed_at || v.enabled === false || v.mode === 'unconfirmed') {
      const msg = typeof v.warning === 'string' ? v.warning : `${rule.label} is not confirmed yet.`;
      out.push(msg);
    }
  }
  return out;
}

/** Returns false until business confirms the rule — never auto-calc financial fields when false. */
export function isRuleEnabled(rule: FinanceRuleRow | undefined): boolean {
  if (!rule?.confirmed_at) return false;
  const v = rule.value_json ?? {};
  return v.enabled === true && v.mode !== 'unconfirmed';
}

export async function getRule(key: FinanceRuleKey): Promise<FinanceRuleRow | null> {
  const rows = await query<FinanceRuleRow>(
    `select rule_key, label, value_json, description, confirmed_at, confirmed_by
       from finance_business_rules where rule_key = $1 limit 1`,
    [key],
  );
  return rows[0] ?? null;
}
/** Modes each rule may be set to from the admin screen. */
export const RULE_MODES: Record<FinanceRuleKey, readonly string[]> = {
  closing_stock_formula: ['manual', 'with_transfer', 'without_transfer'],
  wastage_percent_denominator: ['consumption', 'production', 'manual'],
  b_transfer_semantics: ['outward', 'manual'],
  wens_roadlines_import: ['disabled'],
  cost_sheet_approval_policy: ['approve_and_lock', 'disabled'],
};

/**
 * Wastage % per the confirmed denominator rule. Returns undefined when the rule is off/manual
 * (keep what the user typed) and null when it cannot be computed (no denominator).
 */
export function computeWastagePct(
  rule: FinanceRuleRow | null | undefined,
  line: { wastage_qty?: number | null; consumed_qty?: number | null; production_qty?: number | null },
): number | null | undefined {
  if (!isRuleEnabled(rule ?? undefined)) return undefined;
  const mode = rule!.value_json?.mode;
  if (mode !== 'consumption' && mode !== 'production') return undefined;
  const pct = wastagePercent(mode, line);
  // The column holds up to 9,999.9999%; anything larger means the quantities are inconsistent
  // (e.g. a side-calculation row imported as a stock line), so store no % rather than fail the save.
  return pct != null && Math.abs(pct) >= 10_000 ? null : pct;
}

/**
 * Closing stock per the confirmed formula rule. Returns undefined when the rule is manual/unconfirmed
 * (keep what the user typed or imported) and null when there is not enough data to compute it.
 */
export function computeClosingStock(
  rule: FinanceRuleRow | null | undefined,
  line: Parameters<typeof closingStock>[1],
): number | null | undefined {
  if (!isRuleEnabled(rule ?? undefined)) return undefined;
  const mode = rule!.value_json?.mode;
  if (mode !== 'with_transfer' && mode !== 'without_transfer') return undefined;
  return closingStock(mode, line);
}

/** Per-line notes shown next to a material line, reflecting which rules are active. */
export function lineCalcWarnings(closing: FinanceRuleRow | null, wastage: FinanceRuleRow | null): string[] {
  const out: string[] = [];
  const closingMode = closing?.confirmed_at ? closing.value_json?.mode : undefined;
  if (!closingMode || closingMode === 'unconfirmed') out.push('Closing stock formula not confirmed — value saved as entered only.');
  if (!wastage?.confirmed_at || wastage.value_json?.mode === 'unconfirmed') out.push('Wastage % is not auto-calculated.');
  return out;
}
