import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requireAnyPermission, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import { recalcPackingPmLine } from './packing-pm-calc.js';
import { parsePackingPmWorkbook, type PackingPmLine } from './packing-pm-import.js';
import { assertPeriodEditable } from './packing-shared.js';

const router = Router();

const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
});

const SEED_FILES = [
  {
    key: 'dec-p-26',
    filename: 'DEC-P-26.xlsx',
    period_end: '2026-12-31',
    label: 'DEC-P-26 · December 2026 Packing Material Statement',
  },
  {
    key: 'novm-p-26',
    filename: 'novm-p-26.xlsx',
    period_end: '2026-11-30',
    label: 'NOVM-P-26 · November 2026 Packing Material Statement',
  },
] as const;

function sourceExcelPath(filename: string): string | null {
  const candidates = [
    join(process.cwd(), '..', 'frontend', 'public', 'data', filename),
    join(process.cwd(), '..', 'data', 'source-excel', filename),
    join(process.cwd(), 'data', filename),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

async function categoryIdForCode(code: string | null): Promise<string | null> {
  if (!code) return null;
  const row = await queryOne<{ id: string }>(
    `select id from finance_material_categories where code = $1`,
    [code],
  );
  return row?.id ?? null;
}

export async function insertPackingLines(
  client: Parameters<Parameters<typeof withTransaction>[0]>[0],
  periodId: string,
  lines: PackingPmLine[],
  userId: string,
  replace: boolean,
) {
  if (replace) {
    await client.query(`delete from finance_material_stock_lines where period_id = $1`, [periodId]);
  }
  let rowOrd = replace
    ? 0
    : Number(
        (
          await queryOne<{ n: number }>(
            `select cast(coalesce(max(row_ord), 0) as signed) as n from finance_material_stock_lines where period_id = $1`,
            [periodId],
            client,
          )
        )?.n ?? 0,
      );

  const warningsJson = JSON.stringify(['Imported from PM sheet. Totals match Excel cached values where present.']);
  for (const raw of lines) {
    const calc = recalcPackingPmLine({
      opening_stock: raw.opening_stock,
      soa_cont_qty: raw.soa_cont_qty,
      received_qty: raw.received_qty,
      total_qty: raw.total_qty,
      consumed_qty: raw.consumed_qty,
      wastage_pct: raw.wastage_pct,
      wastage_qty: raw.wastage_qty,
      transfer_qty: raw.transfer_qty,
      closing_stock: raw.closing_stock,
      rate: raw.rate,
    });
    rowOrd += 1;
    const catId = await categoryIdForCode(raw.category_code);
    const id = randomUUID();
    await client.query(
      `insert into finance_material_stock_lines (
         id, period_id, material_id, material_name, material_code, category_id, brand, bottle_size_ml, uom,
         opening_stock, soa_cont_qty, received_qty, total_qty, production_qty, consumed_qty, transfer_qty,
         wastage_qty, wastage_pct, previous_wastage_pct, closing_stock, cases_qty, rate, basic_amount, gst_pct, gst_amount, freight_amount, total_amount,
         supplier_name, invoice_number, invoice_date, remarks, value_source, calc_warnings, row_ord, created_by
       ) values (
         $1,$2,null,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,null,null,null,null,null,null,null,null,null,'import',$22,$23,$24
       )`,
      [
        id,
        periodId,
        raw.material_name,
        raw.material_code,
        catId,
        raw.brand,
        raw.bottle_size_ml,
        raw.uom || 'Nos',
        calc.opening_stock,
        calc.soa_cont_qty ?? raw.soa_cont_qty,
        calc.received_qty ?? raw.received_qty,
        calc.total_qty ?? raw.total_qty,
        raw.production_qty,
        calc.consumed_qty ?? raw.consumed_qty,
        raw.transfer_qty,
        calc.wastage_qty ?? raw.wastage_qty,
        raw.wastage_pct,
        raw.previous_wastage_pct,
        calc.closing_stock ?? raw.closing_stock,
        raw.cases_qty,
        raw.rate,
        warningsJson,
        rowOrd,
        userId,
      ],
    );
  }
  return rowOrd;
}

router.get('/periods', requirePermission('materials.view'), async (req, res) => {
  const filters = parse(
    paginationSchema.extend({
      search: z.string().trim().max(120).optional(),
    }),
    req.query,
  );
  const result = await pagedQuery({
    select: `p.id, p.statement_label, p.period_end, p.period_start, p.status, p.statement_type, p.created_at`,
    from: `from finance_material_stock_periods p
           where p.statement_type = 'packing_pm'
             and ($1::text is null or p.statement_label like concat('%', $1, '%'))`,
    orderBy: 'p.period_end desc',
    params: [filters.search || null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

router.get('/summary', requirePermission('materials.view'), async (req, res) => {
  const q = parse(
    z.object({
      period_id: z.uuid(),
      brand: z.string().trim().max(40).optional(),
      category_id: z.uuid().optional(),
      bottle_size_ml: z.coerce.number().int().optional(),
      search: z.string().trim().max(120).optional(),
      material_code: z.string().trim().max(80).optional(),
    }),
    req.query,
  );

  const where = `
    where l.period_id = $1
      and ($2::text is null or l.brand = $2)
      and ($3::char(36) is null or l.category_id = $3)
      and ($4::int is null or l.bottle_size_ml = $4)
      and ($5::text is null or l.material_name like concat('%', $5, '%') or l.material_code like concat('%', $5, '%'))
      and ($6::text is null or l.material_code like concat('%', $6, '%'))`;

  const params = [
    q.period_id,
    q.brand || null,
    q.category_id ?? null,
    q.bottle_size_ml ?? null,
    q.search || null,
    q.material_code || null,
  ];

  const summary = await queryOne<{
    line_count: number;
    opening: number;
    receipts: number;
    soa: number;
    consumption: number;
    closing: number;
    stock_value: number;
  }>(
    `select
       count(*)::int as line_count,
       coalesce(sum(l.opening_stock), 0) as opening,
       coalesce(sum(l.received_qty), 0) as receipts,
       coalesce(sum(l.soa_cont_qty), 0) as soa,
       coalesce(sum(l.consumed_qty), 0) as consumption,
       coalesce(sum(l.closing_stock), 0) as closing,
       coalesce(sum(l.closing_stock * coalesce(l.rate, 0)), 0) as stock_value
     from finance_material_stock_lines l
     ${where}`,
    params,
  );

  res.json({ data: summary });
});

const packingLinesPageSchema = paginationSchema.extend({
  pageSize: z.coerce.number().int().min(1).max(500).default(100),
});

router.get('/lines', requirePermission('materials.view'), async (req, res) => {
  const filters = parse(
    packingLinesPageSchema.extend({
      period_id: z.uuid(),
      brand: z.string().trim().max(40).optional(),
      category_id: z.uuid().optional(),
      bottle_size_ml: z.coerce.number().int().optional(),
      search: z.string().trim().max(120).optional(),
      material_code: z.string().trim().max(80).optional(),
      year: z.coerce.number().int().optional(),
      month: z.coerce.number().int().min(1).max(12).optional(),
    }),
    req.query,
  );

  const result = await pagedQuery({
    select: `l.*, c.name as category_name, c.code as category_code`,
    from: `from finance_material_stock_lines l
           join finance_material_stock_periods p on p.id = l.period_id
           left join finance_material_categories c on c.id = l.category_id
           where l.period_id = $1
             and ($2::text is null or l.brand = $2)
             and ($3::char(36) is null or l.category_id = $3)
             and ($4::int is null or l.bottle_size_ml = $4)
             and ($5::text is null or l.material_name like concat('%', $5, '%') or l.material_code like concat('%', $5, '%'))
             and ($6::text is null or l.material_code like concat('%', $6, '%'))
             and ($7::int is null or year(p.period_end) = $7)
             and ($8::int is null or month(p.period_end) = $8)`,
    orderBy: 'l.row_ord asc',
    params: [
      filters.period_id,
      filters.brand || null,
      filters.category_id ?? null,
      filters.bottle_size_ml ?? null,
      filters.search || null,
      filters.material_code || null,
      filters.year ?? null,
      filters.month ?? null,
    ],
    page: filters.page,
    pageSize: Math.min(filters.pageSize, 500),
  });
  res.json(result);
});

router.post(
  '/preview-import',
  requireAnyPermission('materials.import', 'materials.create', 'materials.update'),
  excelUpload.single('file'),
  async (req, res) => {
    if (!req.file?.buffer?.length) throw badRequest('Choose an Excel file', { file: 'Required' });
    const parsed = await parsePackingPmWorkbook(req.file.buffer);
    const dupNames = new Set<string>();
    const duplicates: string[] = [];
    for (const line of parsed.lines) {
      const key = `${line.brand ?? ''}|${line.bottle_size_ml ?? ''}|${line.material_name}`;
      if (dupNames.has(key)) duplicates.push(line.material_name);
      dupNames.add(key);
    }
    res.json({
      data: {
        filename: req.file.originalname,
        sheet_name: parsed.sheet_name,
        statement_label: parsed.statement_label,
        period_month: parsed.period_month,
        column_sample: [
          'Brand',
          'Bottle size',
          'Material',
          'Opening',
          'SOA/Conti',
          'Receipts',
          'Total',
          'Utilized',
          'Wastage',
          'Wastage %',
          'Transfer',
          'Closing',
          'Cases',
          'Production',
        ],
        row_count: parsed.lines.length,
        preview_rows: parsed.lines.slice(0, 15),
        duplicate_materials: [...new Set(duplicates)],
        errors: duplicates.length
          ? [`${duplicates.length} duplicate material row(s) detected in the file.`]
          : [],
      },
    });
  },
);

router.post(
  '/import',
  requireAnyPermission('materials.import', 'materials.create', 'materials.update'),
  excelUpload.single('file'),
  async (req, res) => {
    const auth = getAuth(req);
    if (!req.file?.buffer?.length) throw badRequest('Choose an Excel file', { file: 'Required' });
    const replace = String(req.body?.replace ?? 'true').toLowerCase() !== 'false';
    const rawPeriodId = typeof req.body?.period_id === 'string' ? req.body.period_id.trim() : '';
    const parsed = await parsePackingPmWorkbook(req.file.buffer);

    const result = await withTransaction(async (client) => {
      let periodId = rawPeriodId;
      let period_created = false;
      if (periodId) {
        parse(uuidParam, periodId);
        await assertPeriodEditable(periodId);
        await client.query(
          `update finance_material_stock_periods set statement_type = 'packing_pm' where id = $1`,
          [periodId],
        );
      } else {
        periodId = randomUUID();
        period_created = true;
        const end =
          parsed.period_month?.startsWith('DEC') ? '2026-12-31' : parsed.period_month?.startsWith('NOV') ? '2026-11-30' : new Date().toISOString().slice(0, 10);
        await client.query(
          `insert into finance_material_stock_periods (
             id, brand_section, period_end, statement_label, statement_type, status, created_by
           ) values ($1,$2,$3,$4,'packing_pm','draft',$5)`,
          [periodId, 'Packing Material Statement', end, parsed.statement_label, auth.user.id],
        );
      }
      const imported = await insertPackingLines(client, periodId, parsed.lines, auth.user.id, replace);
      await client.query(
        `update finance_material_stock_periods set statement_label = coalesce($2, statement_label), updated_at = current_timestamp(3) where id = $1`,
        [periodId, parsed.statement_label],
      );
      return { period_id: periodId, period_created, imported: parsed.lines.length, replaced: replace };
    });

    await logActivity(req, {
      userId: auth.user.id,
      action: 'finance_packing.pm_import',
      entityType: 'finance_material_stock_period',
      entityId: result.period_id,
      details: { filename: req.file.originalname, ...result },
    });

    res.json({ data: result });
  },
);

router.post('/ensure-seeded', requirePermission('materials.view'), async (req, res) => {
  const auth = getAuth(req);
  const seeded: Array<{ key: string; period_id: string; imported: number; created: boolean }> = [];

  for (const spec of SEED_FILES) {
    const existing = await queryOne<{ id: string }>(
      `select id from finance_material_stock_periods where statement_type = 'packing_pm' and statement_label like $1 limit 1`,
      [`%${spec.key}%`],
    );
    if (existing) {
      seeded.push({ key: spec.key, period_id: existing.id, imported: 0, created: false });
      continue;
    }

    const path = sourceExcelPath(spec.filename);
    if (!path) {
      seeded.push({ key: spec.key, period_id: '', imported: 0, created: false });
      continue;
    }

    const buffer = readFileSync(path);
    const parsed = await parsePackingPmWorkbook(buffer);
    const periodId = randomUUID();
    await withTransaction(async (client) => {
      await client.query(
        `insert into finance_material_stock_periods (
           id, brand_section, period_start, period_end, statement_label, statement_type, status, created_by
         ) values ($1,$2,null,$3,$4,'packing_pm','draft',$5)`,
        [periodId, 'Packing Material Statement', spec.period_end, spec.label, auth.user.id],
      );
      await insertPackingLines(client, periodId, parsed.lines, auth.user.id, true);
    });
    seeded.push({ key: spec.key, period_id: periodId, imported: parsed.lines.length, created: true });
  }

  res.json({ data: seeded });
});

router.get('/export', requirePermission('materials.view'), async (req, res) => {
  const q = parse(
    z.object({
      period_id: z.uuid(),
      brand: z.string().optional(),
      category_id: z.uuid().optional(),
      bottle_size_ml: z.coerce.number().int().optional(),
      search: z.string().optional(),
    }),
    req.query,
  );

  const rows = await query<Record<string, unknown>>(
    `select l.brand, l.bottle_size_ml, l.material_code, l.material_name, c.name as category,
            l.opening_stock, l.soa_cont_qty, l.received_qty, l.total_qty, l.production_qty,
            l.consumed_qty, l.wastage_qty, l.wastage_pct, l.transfer_qty, l.closing_stock, l.cases_qty, l.rate,
            (l.closing_stock * coalesce(l.rate, 0)) as stock_value
     from finance_material_stock_lines l
     left join finance_material_categories c on c.id = l.category_id
     where l.period_id = $1
       and ($2::text is null or l.brand = $2)
       and ($3::char(36) is null or l.category_id = $3)
       and ($4::int is null or l.bottle_size_ml = $4)
       and ($5::text is null or l.material_name like concat('%', $5, '%'))
     order by l.row_ord asc`,
    [q.period_id, q.brand || null, q.category_id ?? null, q.bottle_size_ml ?? null, q.search || null],
  );

  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('PM Statement');
  ws.addRow([
    'Brand',
    'Bottle size (ml)',
    'Material code',
    'Material',
    'Category',
    'Opening',
    'SOA / Conti',
    'Receipts',
    'Total',
    'Production',
    'Utilized',
    'Wastage',
    'Wastage %',
    'Transfer',
    'Closing',
    'Cases',
    'Rate',
    'Stock value',
  ]);
  for (const r of rows) {
    ws.addRow([
      r.brand,
      r.bottle_size_ml,
      r.material_code,
      r.material_name,
      r.category,
      r.opening_stock,
      r.soa_cont_qty,
      r.received_qty,
      r.total_qty,
      r.production_qty,
      r.consumed_qty,
      r.wastage_qty,
      r.wastage_pct,
      r.transfer_qty,
      r.closing_stock,
      r.cases_qty,
      r.rate,
      r.stock_value,
    ]);
  }
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="packing-material-statement.xlsx"');
  res.send(buf);
});

export default router;