import { query } from '../../db/pool.js';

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