-- Finance business rules confirmed by the company (Dec 2026). They can be changed later by an admin
-- through PATCH /api/finance/materials/rules/:key.
--   * Wastage % is calculated against consumption: wastage ÷ consumed quantity × 100.
--   * Closing stock stays manual (typed or imported); B Transfer has no automatic effect.
--   * Cost sheets: Finance/Admin approve; an approved sheet is locked (the designed workflow).
--   * Wens Roadlines freight import is not in use.
update finance_business_rules
   set value_json = (value_json - 'warning') || jsonb_build_object('mode', d.mode, 'enabled', d.enabled),
       confirmed_at = now()
  from (values
    ('wastage_percent_denominator', 'consumption',      true),
    ('closing_stock_formula',       'manual',           false),
    ('b_transfer_semantics',        'manual',           false),
    ('cost_sheet_approval_policy',  'approve_and_lock', true),
    ('wens_roadlines_import',       'disabled',         false)
  ) as d(rule_key, mode, enabled)
 where finance_business_rules.rule_key = d.rule_key;
