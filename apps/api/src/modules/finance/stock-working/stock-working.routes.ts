import { Router, type Request } from 'express';
import { z } from 'zod';
import { badRequest, forbidden, notFound } from '../../../lib/errors.js';
import { paginationSchema, parse, uuidParam } from '../../../lib/validation.js';
import { getAuth, requirePermission } from '../../../middleware/auth.js';
import { spreadsheetUpload } from '../../../middleware/upload.js';
import { hasPermission } from '../../../services/access.service.js';
import { logActivity } from '../../../services/activity.service.js';
import { MAX_IMPORT_ROWS } from './stock-working.parser.js';
import { reportBySlug, type ReportDefinition } from './stock-working.reports.js';
import {
  analyseImport,
  buildExport,
  cancelImport,
  commitImport,
  createPreview,
  deleteImportData,
  importFile,
  listFacets,
  listImports,
  listRecords,
  saveRecords,
  sheetPreview,
  type ListFilters,
} from './stock-working.service.js';

const router = Router({ mergeParams: true });

function reportOf(req: Request): ReportDefinition {
  const report = reportBySlug(String((req.params as { report?: string }).report ?? ''));
  if (!report) throw notFound('Unknown stock working report');
  return report;
}

const isoDate = z.iso.date('Use YYYY-MM-DD');

const filtersSchema = z.object({
  search: z.string().trim().max(200).optional(),
  from: isoDate.optional().or(z.literal('').transform(() => undefined)),
  to: isoDate.optional().or(z.literal('').transform(() => undefined)),
  party: z.string().trim().max(500).optional(),
  brand: z.string().trim().max(500).optional(),
  sheet: z.string().trim().max(500).optional(),
  sort: z.string().trim().max(60).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
});

const cleanFilters = (raw: z.infer<typeof filtersSchema>): ListFilters =>
  Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== undefined && value !== '')) as ListFilters;

/** Grid can load the full register in one request (same ceiling as a single Excel import). */
const recordsPaginationSchema = paginationSchema.extend({
  pageSize: z.coerce.number().int().min(1).max(MAX_IMPORT_ROWS).default(20),
});

const mappingSchema = z.record(z.string().max(60), z.number().int().min(0).max(16_383).nullable());

const selectionSchema = z.object({
  index: z.number().int().min(0).max(1000),
  headerRow: z.number().int().min(1).max(1_048_576),
  mapping: mappingSchema,
  sheetDate: isoDate.nullable().optional(),
});

const sheetsSchema = z.array(selectionSchema).min(1, 'Select at least one sheet').max(1000);

const cellValue = z.union([z.string().max(1000), z.number(), z.null()]);
const saveSchema = z.object({
  upserts: z.array(z.object({
    key: z.string().min(1).max(80),
    id: z.guid().optional(),
    updated_at: z.string().max(40).nullable().optional(),
    values: z.record(z.string().max(60), cellValue),
  })).max(5000).default([]),
  deletes: z.array(z.object({ id: z.guid(), updated_at: z.string().max(40).nullable().optional() })).max(5000).default([]),
});

router.get('/records', requirePermission('stock_working.view'), async (req, res) => {
  const report = reportOf(req);
  const { page, pageSize } = parse(recordsPaginationSchema, req.query);
  const filters = cleanFilters(parse(filtersSchema, req.query));
  res.json(await listRecords(report, filters, page, pageSize));
});

router.get('/facets', requirePermission('stock_working.view'), async (req, res) => {
  res.json({ data: await listFacets(reportOf(req)) });
});

router.put('/records', requirePermission('stock_working.view'), async (req, res) => {
  const report = reportOf(req);
  const auth = getAuth(req);
  const body = parse(saveSchema, req.body);
  if (body.upserts.length === 0 && body.deletes.length === 0) throw badRequest('There are no changes to save');
  if (body.upserts.some((row) => !row.id) && !hasPermission(auth, 'stock_working.create')) throw forbidden('You cannot add records');
  if (body.upserts.some((row) => row.id) && !hasPermission(auth, 'stock_working.update')) throw forbidden('You cannot edit records');
  if (body.deletes.length && !hasPermission(auth, 'stock_working.delete')) throw forbidden('You cannot delete records');
  const result = await saveRecords(report, body, auth.user.id);
  await logActivity(req, {
    userId: auth.user.id, action: 'finance.stock_working.saved', entityType: report.table, details: { report: report.key, ...result },
  });
  res.json({ data: result });
});

router.post('/imports/preview', requirePermission('stock_working.create'), spreadsheetUpload.single('file'), async (req, res) => {
  const report = reportOf(req);
  if (!req.file?.buffer?.length) throw badRequest('Choose an Excel file (.xlsx or .xls)');
  const auth = getAuth(req);
  const preview = await createPreview(report, {
    buffer: Buffer.from(req.file.buffer), originalname: req.file.originalname, mimetype: req.file.mimetype,
  }, auth.user.id);
  res.status(201).json({ data: preview });
});

router.post('/imports/:id/sheet', requirePermission('stock_working.create'), async (req, res) => {
  const report = reportOf(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({ index: z.number().int().min(0), headerRow: z.number().int().min(1) }), req.body);
  res.json({ data: await sheetPreview(report, id, body.index, body.headerRow) });
});

router.post('/imports/:id/analyse', requirePermission('stock_working.create'), async (req, res) => {
  const report = reportOf(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({ sheets: sheetsSchema }), req.body);
  res.json({ data: await analyseImport(report, id, body.sheets) });
});

router.post('/imports/:id/commit', requirePermission('stock_working.create'), async (req, res) => {
  const report = reportOf(req);
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({
    sheets: sheetsSchema,
    mode: z.enum(['append', 'update', 'replace']).default('append'),
    confirmDuplicateFile: z.boolean().optional(),
    confirmOverwrite: z.boolean().optional(),
  }), req.body);
  if (body.mode === 'update' && !hasPermission(auth, 'stock_working.update')) throw forbidden('You cannot update saved records');
  if (body.mode === 'replace' && !hasPermission(auth, 'stock_working.delete')) throw forbidden('You cannot replace saved records');
  const result = await commitImport(report, id, body, auth.user.id);
  await logActivity(req, {
    userId: auth.user.id, action: 'finance.stock_working.imported', entityType: 'finance_stock_working_import', entityId: id,
    details: { report: report.key, mode: body.mode, ...result },
  });
  res.json({ data: result });
});

router.delete('/imports/:id', requirePermission('stock_working.create'), async (req, res) => {
  const report = reportOf(req);
  res.json({ data: await cancelImport(report, parse(uuidParam, req.params.id)) });
});

router.delete('/imports/:id/data', requirePermission('stock_working.delete'), async (req, res) => {
  const report = reportOf(req);
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const result = await deleteImportData(report, id, auth.user.id);
  await logActivity(req, {
    userId: auth.user.id,
    action: 'finance.stock_working.import_data_deleted',
    entityType: 'finance_stock_working_import',
    entityId: id,
    details: { report: report.key, ...result },
  });
  res.json({ data: result });
});

router.get('/imports', requirePermission('stock_working.view'), async (req, res) => {
  const { page, pageSize } = parse(paginationSchema, req.query);
  res.json(await listImports(reportOf(req), page, pageSize));
});

router.get('/imports/:id/file', requirePermission('stock_working.view'), async (req, res) => {
  const file = await importFile(reportOf(req), parse(uuidParam, req.params.id));
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  res.send(file.buffer);
});

router.get('/export.xlsx', requirePermission('stock_working.view'), async (req, res) => {
  const report = reportOf(req);
  const auth = getAuth(req);
  const scope = req.query.scope === 'all' ? 'all' : 'filtered';
  const filters = scope === 'all' ? { sort: undefined, dir: undefined } : parse(filtersSchema, req.query);
  const { buffer, count } = await buildExport(report, cleanFilters(filters));
  await logActivity(req, {
    userId: auth.user.id, action: 'finance.stock_working.exported', entityType: report.table, details: { report: report.key, scope, count },
  });
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${report.slug}-${scope}-${stamp}.xlsx"`);
  res.send(buffer);
});

const stockWorkingRoutes = Router();
stockWorkingRoutes.use('/:report', router);

export default stockWorkingRoutes;
