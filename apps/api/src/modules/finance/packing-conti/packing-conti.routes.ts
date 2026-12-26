import { Router } from 'express';
import { z } from 'zod';
import { parse, uuidParam } from '../../../lib/validation.js';
import { getAuth, requirePermission } from '../../../middleware/auth.js';
import { spreadsheetUpload } from '../../../middleware/upload.js';
import { logActivity } from '../../../services/activity.service.js';
import { badRequest, notFound } from '../../../lib/errors.js';
import { queryOne } from '../../../db/pool.js';
import {
  buildExportWorkbook,
  confirmImport,
  createImportPreview,
  getLatestSourceWorkbook,
  listAvailableMonths,
  listImportHistory,
  listLines,
  listProductionLines,
  monthSummary,
  softDeleteLine,
  updateLine,
  type DuplicatePolicy,
} from './packing-conti-import.service.js';
import type { ContiWorkbookPreview } from './packing-conti-parser.js';

const router = Router();

const confirmSchema = z.object({
  sheetNames: z.array(z.string().min(1)).min(1),
  duplicatePolicy: z.enum(['skip', 'update', 'new_version']),
});

const linePatchSchema = z.object({
  opening_balance: z.number().nullable().optional(),
  receipts: z.number().nullable().optional(),
  production_cases: z.number().nullable().optional(),
  consumption: z.number().nullable().optional(),
  wastage: z.number().nullable().optional(),
  wastage_pct: z.number().nullable().optional(),
  other_unit: z.number().nullable().optional(),
  total_utilized: z.number().nullable().optional(),
  closing_balance: z.number().nullable().optional(),
  stock_in_cases: z.number().nullable().optional(),
  remarks: z.string().nullable().optional(),
});

router.post(
  '/imports/upload',
  requirePermission('materials.import'),
  spreadsheetUpload.single('file'),
  async (req, res) => {
    if (!req.file?.buffer) throw badRequest('Excel file is required (field name: file)');
    const auth = getAuth(req);
    const result = await createImportPreview(
      Buffer.from(req.file.buffer),
      req.file.originalname,
      auth.user.id,
    );
    await logActivity(req, {
      userId: auth.user.id,
      action: 'finance.packing_conti.preview',
      entityType: 'finance_packing_import_batch',
      entityId: result.batchId,
      details: { filename: req.file.originalname, records: result.preview.totalRecords },
    });
    res.json({
      data: {
        batchId: result.batchId,
        preview: result.preview,
        existingMonths: result.existingMonths,
      },
    });
  },
);

router.get('/imports/:id/preview', requirePermission('materials.view'), async (req, res) => {
  const id = parse(uuidParam, req.params.id);
  const row = await queryOne<{ preview_payload: ContiWorkbookPreview | null; status: string }>(
    `select preview_payload, status from finance_packing_import_batches where id = $1`,
    [id],
  );
  if (!row) throw notFound();
  if (row.status !== 'preview' || !row.preview_payload) throw badRequest('Preview expired or already imported');
  res.json({ data: row.preview_payload });
});

router.post('/imports/:id/confirm', requirePermission('materials.import'), async (req, res) => {
  const id = parse(uuidParam, req.params.id);
  const body = parse(confirmSchema, req.body);
  const auth = getAuth(req);
  const stats = await confirmImport(id, auth.user.id, {
    sheetNames: body.sheetNames,
    duplicatePolicy: body.duplicatePolicy as DuplicatePolicy,
  });
  await logActivity(req, {
    userId: auth.user.id,
    action: 'finance.packing_conti.committed',
    entityType: 'finance_packing_import_batch',
    entityId: id,
    details: stats,
  });
  res.json({ data: stats });
});

router.get('/production-lines', requirePermission('materials.view'), async (req, res) => {
  const year = req.query.year ? Number(req.query.year) : undefined;
  const month = req.query.month ? Number(req.query.month) : undefined;
  const rows = await listProductionLines({ year, month });
  res.json({ data: rows });
});

router.get('/lines', requirePermission('materials.view'), async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 50), 500);
  const offset = Number(req.query.offset ?? 0);
  const year = req.query.year ? Number(req.query.year) : undefined;
  const month = req.query.month ? Number(req.query.month) : undefined;
  const brand = typeof req.query.brand === 'string' ? req.query.brand : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;
  const result = await listLines({ year, month, brand, q, limit, offset });
  res.json({ data: result.rows, meta: { total: result.total, limit, offset } });
});

router.get('/imports', requirePermission('materials.view'), async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 20), 100);
  const offset = Number(req.query.offset ?? 0);
  const result = await listImportHistory(limit, offset);
  res.json({ data: result.rows, meta: { total: result.total, limit, offset } });
});

router.get('/months', requirePermission('materials.view'), async (_req, res) => {
  const months = await listAvailableMonths();
  res.json({ data: months });
});

router.get('/month-summary', requirePermission('materials.view'), async (req, res) => {
  const year = Number(req.query.year);
  const month = Number(req.query.month);
  if (!year || !month) throw badRequest('year and month are required');
  const data = await monthSummary(year, month);
  res.json({ data });
});

router.get('/download-original', requirePermission('materials.view'), async (_req, res) => {
  const file = await getLatestSourceWorkbook();
  if (!file) throw notFound('No uploaded workbook is stored yet');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${file.filename.replace(/"/g, '')}"`);
  res.send(file.buffer);
});

router.get('/export.pdf', requirePermission('materials.view'), async (req, res) => {
  const year = req.query.year ? Number(req.query.year) : undefined;
  const month = req.query.month ? Number(req.query.month) : undefined;
  const { rows } = await listLines({ year, month, limit: 5000, offset: 0, q: undefined });
  const title = month && year ? `Packing Materials — ${month}/${year}` : 'Packing Materials Report';
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;padding:24px}table{border-collapse:collapse;width:100%;font-size:11px}
th,td{border:1px solid #ccc;padding:4px 6px}th{background:#f3f4f6;position:sticky;top:0}</style></head><body>
<h1>${title}</h1><table><thead><tr>
<th>Brand</th><th>Item</th><th>Opening</th><th>Receipts</th><th>Production</th><th>Consumption</th><th>Wastage</th><th>Closing</th><th>Stock cases</th>
</tr></thead><tbody>
${rows
  .map(
    (r) =>
      `<tr><td>${esc(r.brand_name)}</td><td>${esc(r.item_name)}</td><td>${r.opening_balance ?? ''}</td><td>${r.receipts ?? ''}</td><td>${r.production_cases ?? ''}</td><td>${r.consumption ?? ''}</td><td>${r.wastage ?? ''}</td><td>${r.closing_balance ?? ''}</td><td>${(r as { stock_in_cases?: number }).stock_in_cases ?? ''}</td></tr>`,
  )
  .join('')}
</tbody></table><script>window.onload=()=>window.print()</script></body></html>`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

function esc(s: string) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
}

router.get('/summary', requirePermission('materials.view'), async (_req, res) => {
  const row = await queryOne<{
    total_records: number;
    total_brands: number;
    total_items: number;
    latest_import: string | null;
  }>(
    `select
      (select count(*)::int from finance_packing_conti_lines where is_current and deleted_at is null) as total_records,
      (select count(distinct lower(brand_name))::int from finance_packing_conti_lines where is_current and deleted_at is null and brand_name <> '') as total_brands,
      (select count(distinct lower(item_name))::int from finance_packing_conti_lines where is_current and deleted_at is null) as total_items,
      (select max(committed_at) from finance_packing_import_batches where status = 'committed') as latest_import`,
  );
  res.json({ data: row });
});

router.patch('/lines/:id', requirePermission('materials.update'), async (req, res) => {
  const id = parse(uuidParam, req.params.id);
  const body = parse(linePatchSchema, req.body);
  const auth = getAuth(req);
  await updateLine(id, auth.user.id, body);
  await logActivity(req, { userId: auth.user.id, action: 'finance.packing_conti.line_updated', entityType: 'finance_packing_conti_line', entityId: id });
  res.json({ data: { ok: true } });
});

router.delete('/lines/:id', requirePermission('materials.update'), async (req, res) => {
  const id = parse(uuidParam, req.params.id);
  const auth = getAuth(req);
  await softDeleteLine(id, auth.user.id);
  await logActivity(req, { userId: auth.user.id, action: 'finance.packing_conti.line_deleted', entityType: 'finance_packing_conti_line', entityId: id });
  res.json({ data: { ok: true } });
});

router.get('/export.xlsx', requirePermission('materials.view'), async (req, res) => {
  const year = req.query.year ? Number(req.query.year) : undefined;
  const month = req.query.month ? Number(req.query.month) : undefined;
  const brand = typeof req.query.brand === 'string' ? req.query.brand : undefined;
  const ids = typeof req.query.ids === 'string' ? req.query.ids.split(',').filter(Boolean) : undefined;
  const buffer = await buildExportWorkbook({ year, month, brand, ids });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="packing-material-report.xlsx"');
  res.send(buffer);
});

router.get('/export.csv', requirePermission('materials.view'), async (req, res) => {
  const year = req.query.year ? Number(req.query.year) : undefined;
  const month = req.query.month ? Number(req.query.month) : undefined;
  const brand = typeof req.query.brand === 'string' ? req.query.brand : undefined;
  const { rows } = await listLines({ year, month, brand, limit: 50_000, offset: 0 });
  const header = [
    'reporting_year',
    'reporting_month',
    'brand_name',
    'item_name',
    'opening_balance',
    'receipts',
    'production_cases',
    'consumption',
    'wastage',
    'wastage_pct',
    'other_unit',
    'total_utilized',
    'closing_balance',
  ];
  const escape = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return s.includes(',') || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push(header.map((h) => escape((r as Record<string, unknown>)[h])).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="packing-material-report.csv"');
  res.send(lines.join('\n'));
});

export default router;