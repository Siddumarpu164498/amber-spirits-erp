import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import {
  computeClosingStock,
  computeWastagePct,
  FINANCE_RULE_KEYS,
  getRule,
  lineCalcWarnings,
  listFinanceRules,
  RULE_MODES,
  ruleWarnings,
} from './finance-rules.service.js';

const router = Router();

/** Stock quantities and money on a statement line are never negative (B Transfer may be signed). */
const quantity = z.coerce.number().min(0, 'Cannot be negative').max(1e12).optional().nullable();

const lineSchema = z.object({
  period_id: z.guid(),
  material_name: z.string().trim().min(1).max(255),
  category_id: z.guid().optional().nullable(),
  brand: nullableText(120),
  bottle_size_ml: z.coerce.number().int().min(0).max(10_000).optional().nullable(),
  uom: z.string().trim().max(40).default('Nos'),
  opening_stock: quantity,
  received_qty: quantity,
  total_qty: quantity,
  production_qty: quantity,
  consumed_qty: quantity,
  transfer_qty: z.coerce.number().min(-1e12).max(1e12).optional().nullable(),
  wastage_qty: quantity,
  wastage_pct: z.coerce.number().min(0, 'Cannot be negative').max(9999.9999, 'Wastage % looks wrong (over 9,999%)').optional().nullable(),
  closing_stock: quantity,
  rate: quantity,
  basic_amount: quantity,
  gst_pct: z.coerce.number().min(0, 'Cannot be negative').max(100, 'At most 100%').optional().nullable(),
  gst_amount: quantity,
  freight_amount: quantity,
  total_amount: quantity,
  supplier_name: nullableText(200),
  invoice_number: nullableText(120),
  invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  remarks: nullableText(2000),
});

const periodSchema = z.object({
  unit_id: z.guid().optional().nullable(),
  branch_id: z.guid().optional().nullable(),
  brand_section: nullableText(160),
  period_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  period_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  statement_label: nullableText(255),
}).refine((v) => !v.period_start || v.period_start <= v.period_end, { path: ['period_end'], message: 'The period end must be on or after the start' });

async function assertPeriodEditable(periodId: string) {
  const p = await queryOne<{ status: string }>(`select status from finance_material_stock_periods where id = $1`, [periodId]);
  if (!p) throw notFound('Stock period not found');
  if (p.status === 'locked' || p.status === 'approved') {
    throw conflict('This period is locked or approved and cannot be changed.');
  }
}

router.get('/rules', requirePermission('materials.view'), async (_req, res) => {
  const rules = await listFinanceRules();
  res.json({ data: rules, warnings: ruleWarnings(rules), modes: RULE_MODES });
});

/** Admins confirm or change a business rule (e.g. wastage % denominator) — no code change needed. */
router.patch('/rules/:key', requirePermission('settings.update'), async (req, res) => {
  const auth = getAuth(req);
  const key = parse(z.enum(FINANCE_RULE_KEYS), req.params.key);
  const { mode } = parse(z.object({ mode: z.string().trim() }), req.body);
  if (!RULE_MODES[key].includes(mode)) throw badRequest(`Unsupported mode for ${key}`, { mode: `Choose one of: ${RULE_MODES[key].join(', ')}` });
  const enabled = mode !== 'manual' && mode !== 'disabled';
  await query(
    `update finance_business_rules
        set value_json = (value_json - 'warning') || jsonb_build_object('mode', $2::text, 'enabled', $3::boolean),
            confirmed_at = now(), confirmed_by = $4
      where rule_key = $1`,
    [key, mode, enabled, auth.user.id],
  );
  await logActivity(req, { userId: auth.user.id, action: 'finance.rule_changed', entityType: 'finance_business_rule', entityId: null, details: { key, mode } });
  const rules = await listFinanceRules();
  res.json({ data: rules, warnings: ruleWarnings(rules) });
});

router.get('/categories', requirePermission('materials.view'), async (_req, res) => {
  const data = await query(`select id, code, name, sort_order from finance_material_categories order by sort_order, name`);
  res.json({ data });
});

router.get('/dashboard', requirePermission('materials.view'), async (_req, res) => {
  const [counts, rules] = await Promise.all([
    queryOne<{
      periods: number;
      line_count: number;
      draft_periods: number;
    }>(
      `select
         (select count(*) from finance_material_stock_periods) as periods,
         (select count(*) from finance_material_stock_lines) as line_count,
         (select count(*) from finance_material_stock_periods where status = 'draft') as draft_periods`,
    ),
    listFinanceRules(),
  ]);
  res.json({
    data: {
      ...counts,
      rules_unconfirmed: rules.filter((r) => !r.confirmed_at).length,
    },
    warnings: ruleWarnings(rules),
  });
});

router.get('/periods', requirePermission('materials.view'), async (req, res) => {
  const filters = parse(
    paginationSchema.extend({
      unit_id: z.guid().optional(),
      status: z.enum(['draft', 'reviewed', 'approved', 'locked']).optional(),
      search: z.string().trim().max(120).optional(),
    }),
    req.query,
  );
  const result = await pagedQuery({
    select: `p.id, p.unit_id, p.branch_id, p.brand_section, p.period_start, p.period_end, p.statement_label, p.status, p.created_at, p.updated_at,
             ub.name as unit_name, b.name as branch_name`,
    from: `from finance_material_stock_periods p
           left join units_branches ub on ub.id = p.unit_id
           left join branches b on b.id = p.branch_id
           where ($1::text is null or p.statement_label ilike concat('%', $1, '%') or p.brand_section ilike concat('%', $1, '%'))
             and ($2::uuid is null or p.unit_id = $2)
             and ($3::text is null or p.status = $3)`,
    orderBy: 'p.period_end desc, p.created_at desc',
    params: [filters.search || null, filters.unit_id ?? null, filters.status ?? null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  const rules = await listFinanceRules();
  res.json({ ...result, warnings: ruleWarnings(rules) });
});

router.post('/periods', requirePermission('materials.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(periodSchema, req.body);
  const id = randomUUID();
  await query(
    `insert into finance_material_stock_periods (id, unit_id, branch_id, brand_section, period_start, period_end, statement_label, status, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,'draft',$8)`,
    [id, body.unit_id ?? null, body.branch_id ?? null, body.brand_section ?? null, body.period_start ?? null, body.period_end, body.statement_label ?? null, auth.user.id],
  );
  await logActivity(req, {
    userId: auth.user.id,
    action: 'finance_material.period_created',
    entityType: 'finance_material_stock_period',
    entityId: id,
    details: { period_end: body.period_end },
  });
  res.status(201).json({ data: { id } });
});

router.get('/lines', requirePermission('materials.view'), async (req, res) => {
  const filters = parse(
    paginationSchema.extend({
      period_id: z.guid().optional(),
      search: z.string().trim().max(120).optional(),
      category_id: z.guid().optional(),
    }),
    req.query,
  );
  const result = await pagedQuery({
    select: `l.*, c.name as category_name, p.statement_label, p.period_end, p.status as period_status`,
    from: `from finance_material_stock_lines l
           join finance_material_stock_periods p on p.id = l.period_id
           left join finance_material_categories c on c.id = l.category_id
           where ($1::uuid is null or l.period_id = $1)
             and ($2::text is null or l.material_name ilike concat('%', $2, '%'))
             and ($3::uuid is null or l.category_id = $3)`,
    orderBy: 'l.row_ord asc, l.created_at desc',
    params: [filters.period_id ?? null, filters.search || null, filters.category_id ?? null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

router.post('/lines', requirePermission('materials.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(lineSchema, req.body);
  await assertPeriodEditable(body.period_id);

  const closingRule = await getRule('closing_stock_formula');
  const wastageRule = await getRule('wastage_percent_denominator');
  const warnings = lineCalcWarnings(closingRule, wastageRule);
  // Confirmed rule: wastage % is calculated, not typed (wastage ÷ consumption or production × 100).
  const autoPct = computeWastagePct(wastageRule, body);
  if (autoPct !== undefined) body.wastage_pct = autoPct;
  const autoClosing = computeClosingStock(closingRule, body);
  if (autoClosing !== undefined) body.closing_stock = autoClosing;

  const id = randomUUID();
  const maxOrd = await queryOne<{ n: number }>(
    `select cast(coalesce(max(row_ord), 0) as bigint) as n from finance_material_stock_lines where period_id = $1`,
    [body.period_id],
  );

  await query(
    `insert into finance_material_stock_lines (
       id, period_id, material_name, category_id, brand, bottle_size_ml, uom,
       opening_stock, received_qty, total_qty, production_qty, consumed_qty, transfer_qty,
       wastage_qty, wastage_pct, closing_stock, rate, basic_amount, gst_pct, gst_amount, freight_amount, total_amount,
       supplier_name, invoice_number, invoice_date, remarks, value_source, calc_warnings, row_ord, created_by
     ) values (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,'manual',$27,$28,$29
     )`,
    [
      id,
      body.period_id,
      body.material_name,
      body.category_id ?? null,
      body.brand ?? null,
      body.bottle_size_ml ?? null,
      body.uom,
      body.opening_stock ?? null,
      body.received_qty ?? null,
      body.total_qty ?? null,
      body.production_qty ?? null,
      body.consumed_qty ?? null,
      body.transfer_qty ?? null,
      body.wastage_qty ?? null,
      body.wastage_pct ?? null,
      body.closing_stock ?? null,
      body.rate ?? null,
      body.basic_amount ?? null,
      body.gst_pct ?? null,
      body.gst_amount ?? null,
      body.freight_amount ?? null,
      body.total_amount ?? null,
      body.supplier_name ?? null,
      body.invoice_number ?? null,
      body.invoice_date ?? null,
      body.remarks ?? null,
      JSON.stringify(warnings),
      Number(maxOrd?.n ?? 0) + 1,
      auth.user.id,
    ],
  );
  res.status(201).json({ data: { id }, warnings });
});

router.patch('/lines/:id', requirePermission('materials.update'), async (req, res) => {
  const id = parse(uuidParam, req.params.id);
  const existing = await queryOne<{ period_id: string }>(`select period_id from finance_material_stock_lines where id = $1`, [id]);
  if (!existing) throw notFound('Line not found');
  await assertPeriodEditable(existing.period_id);

  // `uom` has a create-time default; in an edit an omitted uom must stay unchanged, not reset to 'Nos'.
  const body = parse(
    lineSchema.omit({ period_id: true, uom: true }).partial().extend({ uom: z.string().trim().max(40).optional() }),
    req.body,
  );
  const sets: string[] = [];
  const vals: unknown[] = [];
  let p = 1;
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined) continue;
    sets.push(`${key} = $${p++}`);
    vals.push(value);
  }
  if (!sets.length) throw badRequest('No changes');

  // Recalculate wastage % and closing stock when any of their inputs change and the rule is confirmed.
  const wastageRule = await getRule('wastage_percent_denominator');
  const closingRule = await getRule('closing_stock_formula');
  const setComputed = (column: string, value: number | null) => {
    const index = sets.findIndex((set) => set.startsWith(`${column} =`));
    if (index >= 0) vals[index] = value;
    else {
      sets.push(`${column} = $${p++}`);
      vals.push(value);
    }
  };
  const wastageInputs = ['wastage_qty', 'consumed_qty', 'production_qty', 'wastage_pct'];
  const closingInputs = ['opening_stock', 'received_qty', 'total_qty', 'consumed_qty', 'wastage_qty', 'transfer_qty', 'closing_stock'];
  if ([...wastageInputs, ...closingInputs].some((key) => key in body)) {
    const current = await queryOne<Record<string, number | null>>(
      `select opening_stock, received_qty, total_qty, production_qty, consumed_qty, transfer_qty, wastage_qty
         from finance_material_stock_lines where id = $1`,
      [id],
    );
    const merged = { ...current, ...body };
    const autoPct = wastageInputs.some((key) => key in body) ? computeWastagePct(wastageRule, merged) : undefined;
    if (autoPct !== undefined) setComputed('wastage_pct', autoPct);
    const autoClosing = closingInputs.some((key) => key in body) ? computeClosingStock(closingRule, merged) : undefined;
    if (autoClosing !== undefined) setComputed('closing_stock', autoClosing);
  }

  const warnings = lineCalcWarnings(closingRule, wastageRule);
  const warnParam = p++;
  vals.push(JSON.stringify(warnings));
  vals.push(id);
  await query(
    `update finance_material_stock_lines set ${sets.join(', ')}, calc_warnings = $${warnParam} where id = $${p}`,
    vals,
  );
  res.json({ data: { updated: true }, warnings });
});

router.delete('/lines/:id', requirePermission('materials.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const existing = await queryOne<{ period_id: string }>(`select period_id from finance_material_stock_lines where id = $1`, [id]);
  if (!existing) throw notFound('Line not found');
  await assertPeriodEditable(existing.period_id);
  await query(`delete from finance_material_stock_lines where id = $1`, [id]);
  await logActivity(req, { userId: auth.user.id, action: 'finance_material.line_deleted', entityType: 'finance_material_stock_line', entityId: id });
  res.json({ data: { deleted: true } });
});

export default router;