import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import { lineValue } from './finance.calc.js';
import { isRuleEnabled, listFinanceRules, ruleWarnings } from './finance-rules.service.js';

const router = Router();

const SIZE_CODES = ['1000', '750', '375', '180', '90'] as const;

const sheetSchema = z.object({
  cost_sheet_number: nullableText(80),
  brand: z.string().trim().min(1).max(120),
  product_name: z.string().trim().min(1).max(255),
  mrp: z.coerce.number().positive().optional().nullable(),
  bottle_type: nullableText(80),
  effective_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});

const lineSchema = z.object({
  size_id: z.guid(),
  section: z.enum(['raw_material', 'packing', 'additional', 'tax', 'summary']),
  line_key: nullableText(80),
  material_name: z.string().trim().min(1).max(255),
  qty: z.coerce.number().min(0, 'Cannot be negative').max(1e9).optional().nullable(),
  rate: z.coerce.number().min(0, 'Cannot be negative').max(1e9).optional().nullable(),
  // Summary rows (gross / net margin) can be negative.
  value_entered: z.coerce.number().min(-1e12).max(1e12).optional().nullable(),
  sort_order: z.coerce.number().int().optional(),
});

async function assertSheetEditable(sheetId: string) {
  const row = await queryOne<{ status: string }>(`select status from finance_cost_sheets where id = $1`, [sheetId]);
  if (!row) throw notFound('Cost sheet not found');
  if (row.status === 'approved' || row.status === 'archived') {
    throw conflict(`This cost sheet is ${row.status} and cannot be modified.`);
  }
}

router.get('/dashboard', requirePermission('cost_sheets.view'), async (_req, res) => {
  const [stats, rules] = await Promise.all([
    queryOne<{
      total: number;
      draft: number;
      approved: number;
      pending_impacts: number;
    }>(
      `select
         (select count(*) from finance_cost_sheets) as total,
         (select count(*) from finance_cost_sheets where status = 'draft') as draft,
         (select count(*) from finance_cost_sheets where status = 'approved') as approved,
         (select count(*) from finance_cost_sheet_rate_impacts where status = 'pending') as pending_impacts`,
    ),
    listFinanceRules(),
  ]);
  res.json({ data: stats, warnings: ruleWarnings(rules) });
});

router.get('/', requirePermission('cost_sheets.view'), async (req, res) => {
  const filters = parse(
    paginationSchema.extend({
      status: z.enum(['draft', 'review', 'approved', 'archived']).optional(),
      search: z.string().trim().max(120).optional(),
    }),
    req.query,
  );
  const result = await pagedQuery({
    select: `cs.id, cs.cost_sheet_number, cs.brand, cs.product_name, cs.mrp, cs.bottle_type, cs.effective_date,
             cs.status, cs.version_no, cs.created_at, cs.approved_at`,
    from: `from finance_cost_sheets cs
           where ($1::text is null or cs.brand ilike concat('%', $1, '%') or cs.product_name ilike concat('%', $1, '%'))
             and ($2::text is null or cs.status = $2)`,
    orderBy: 'cs.effective_date desc, cs.created_at desc',
    params: [filters.search || null, filters.status ?? null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

router.get('/rate-impacts/list', requirePermission('cost_sheets.view'), async (req, res) => {
  const filters = parse(paginationSchema.extend({ status: z.enum(['pending', 'dismissed', 'approved']).optional() }), req.query);
  const result = await pagedQuery({
    select: `ri.*, cs.brand, cs.product_name, cs.cost_sheet_number`,
    from: `from finance_cost_sheet_rate_impacts ri
           join finance_cost_sheets cs on cs.id = ri.cost_sheet_id
           where ($1::text is null or ri.status = $1)`,
    orderBy: 'ri.created_at desc',
    params: [filters.status ?? null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

router.patch('/lines/:lineId', requirePermission('cost_sheets.update'), async (req, res) => {
  const lineId = parse(uuidParam, req.params.lineId);
  const existing = await queryOne<{ size_id: string; qty: number | null; rate: number | null }>(
    `select size_id, qty, rate from finance_cost_sheet_lines where id = $1`, [lineId],
  );
  if (!existing) throw notFound('Line not found');
  const size = await queryOne<{ cost_sheet_id: string }>(`select cost_sheet_id from finance_cost_sheet_sizes where id = $1`, [existing.size_id]);
  if (!size) throw notFound('Size not found');
  await assertSheetEditable(size.cost_sheet_id);

  const body = parse(lineSchema.omit({ size_id: true }).partial(), req.body);
  const sets: string[] = [];
  const vals: unknown[] = [];
  let p = 1;
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined) continue;
    sets.push(`${key} = $${p++}`);
    vals.push(value);
  }
  if (!sets.length) throw badRequest('No changes');
  // Qty × Rate is kept as a computed reference; the value typed by the user (value_entered) is never overwritten.
  const computed = lineValue(body.qty !== undefined ? body.qty : existing.qty, body.rate !== undefined ? body.rate : existing.rate);
  sets.push(`value_computed = $${p++}`);
  vals.push(computed);
  vals.push(lineId);
  await query(`update finance_cost_sheet_lines set ${sets.join(', ')}, updated_at = now() where id = $${p}`, vals);
  res.json({ data: { updated: true, value_computed: computed } });
});

router.get('/:id', requirePermission('cost_sheets.view'), async (req, res) => {
  const id = parse(uuidParam, req.params.id);
  const sheet = await queryOne(`select * from finance_cost_sheets where id = $1`, [id]);
  if (!sheet) throw notFound('Cost sheet not found');
  const sizes = await query(`select * from finance_cost_sheet_sizes where cost_sheet_id = $1 order by sort_order`, [id]);
  const lines =
    sizes.length > 0
      ? await query(
          `select l.* from finance_cost_sheet_lines l
             join finance_cost_sheet_sizes s on s.id = l.size_id
            where s.cost_sheet_id = $1
            order by s.sort_order, l.section, l.sort_order`,
          [id],
        )
      : [];
  const versions = await query(
    `select id, version_no, change_note, created_at from finance_cost_sheet_versions where cost_sheet_id = $1 order by version_no desc`,
    [id],
  );
  const warnings = ruleWarnings(await listFinanceRules());
  res.json({ data: { sheet, sizes, lines, versions }, warnings });
});

router.post('/', requirePermission('cost_sheets.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(sheetSchema, req.body);
  const id = randomUUID();
  const warnings = ruleWarnings(await listFinanceRules());
  await query(
    `insert into finance_cost_sheets (id, cost_sheet_number, brand, product_name, mrp, bottle_type, effective_date, status, calc_warnings, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,'draft',$8,$9)`,
    [
      id,
      body.cost_sheet_number ?? null,
      body.brand,
      body.product_name,
      body.mrp ?? null,
      body.bottle_type ?? null,
      body.effective_date ?? null,
      JSON.stringify(warnings),
      auth.user.id,
    ],
  );
  const sizeIds: Record<string, string> = {};
  for (let i = 0; i < SIZE_CODES.length; i++) {
    const code = SIZE_CODES[i]!;
    const sid = randomUUID();
    sizeIds[code] = sid;
    await query(
      `insert into finance_cost_sheet_sizes (id, cost_sheet_id, size_code, size_label, sort_order) values ($1,$2,$3,$4,$5)`,
      [sid, id, code, `${code}ML`, i],
    );
  }
  await logActivity(req, {
    userId: auth.user.id,
    action: 'cost_sheet.created',
    entityType: 'finance_cost_sheet',
    entityId: id,
    details: { brand: body.brand, product_name: body.product_name },
  });
  res.status(201).json({ data: { id, size_ids: sizeIds }, warnings });
});

router.patch('/:id', requirePermission('cost_sheets.update'), async (req, res) => {
  const id = parse(uuidParam, req.params.id);
  await assertSheetEditable(id);
  const body = parse(sheetSchema.partial(), req.body);
  const sets: string[] = [];
  const vals: unknown[] = [];
  let p = 1;
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined) continue;
    sets.push(`${key} = $${p++}`);
    vals.push(value);
  }
  if (!sets.length) throw badRequest('No changes');
  vals.push(id);
  await query(`update finance_cost_sheets set ${sets.join(', ')} where id = $${p}`, vals);
  res.json({ data: { updated: true }, warnings: ruleWarnings(await listFinanceRules()) });
});

router.post('/:id/lines', requirePermission('cost_sheets.update'), async (req, res) => {
  const auth = getAuth(req);
  const sheetId = parse(uuidParam, req.params.id);
  await assertSheetEditable(sheetId);
  const body = parse(lineSchema, req.body);
  const size = await queryOne<{ cost_sheet_id: string }>(
    `select cost_sheet_id from finance_cost_sheet_sizes where id = $1`,
    [body.size_id],
  );
  if (!size || size.cost_sheet_id !== sheetId) throw badRequest('Invalid size for this cost sheet');

  const valueComputed = lineValue(body.qty, body.rate);

  const id = randomUUID();
  await query(
    `insert into finance_cost_sheet_lines (
       id, size_id, section, line_key, material_name, qty, rate, value_entered, value_computed, formula_status, sort_order
     ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'unconfirmed',$10)`,
    [
      id,
      body.size_id,
      body.section,
      body.line_key ?? null,
      body.material_name,
      body.qty ?? null,
      body.rate ?? null,
      body.value_entered ?? null,
      valueComputed,
      body.sort_order ?? 0,
    ],
  );
  await logActivity(req, {
    userId: auth.user.id,
    action: 'cost_sheet.line_added',
    entityType: 'finance_cost_sheet',
    entityId: sheetId,
    details: { line_id: id, material_name: body.material_name },
  });
  res.status(201).json({ data: { id, value_computed: valueComputed } });
});

router.post('/:id/approve', requirePermission('cost_sheets.approve'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const sheet = await queryOne<{ status: string; version_no: number }>(`select status, version_no from finance_cost_sheets where id = $1`, [id]);
  if (!sheet) throw notFound('Cost sheet not found');
  if (sheet.status !== 'draft' && sheet.status !== 'review') throw conflict(`This cost sheet is already ${sheet.status}`);

  const approvalRule = (await listFinanceRules()).find((r) => r.rule_key === 'cost_sheet_approval_policy');
  // Approval needs the policy confirmed AND switched on (it can be confirmed as "disabled").
  if (!isRuleEnabled(approvalRule)) {
    throw conflict('Cost sheet approval is switched off in the finance rules. Sheets remain in draft.');
  }

  await query(
    `update finance_cost_sheets set status = 'approved', approved_at = now(), approved_by = $2 where id = $1`,
    [id, auth.user.id],
  );
  await logActivity(req, {
    userId: auth.user.id,
    action: 'cost_sheet.approved',
    entityType: 'finance_cost_sheet',
    entityId: id,
  });
  res.json({ data: { approved: true } });
});

export default router;