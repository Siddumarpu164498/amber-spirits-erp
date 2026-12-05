import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parse } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import {
  cleanupJobFile,
  DEPOT_BULK_UPLOAD_DIR,
  ensureUploadDir,
  FIELD_DEFS,
  getJob,
  listSheetNames,
  previewSheet,
  progressOf,
  startJobProcessing,
  analyzeSheetLayout,
  mappingMeta,
  stripMappingMeta,
  suggestMapping,
  type ColumnMapping,
  type FieldKey,
} from './depot-outlet-bulk.js';

const router = Router();

const storage = multer.diskStorage({
  destination: async (_req, _file, cb) => {
    try {
      await ensureUploadDir();
      cb(null, DEPOT_BULK_UPLOAD_DIR);
    } catch (err) {
      cb(err as Error, DEPOT_BULK_UPLOAD_DIR);
    }
  },
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^\w.\-() ]+/g, '_').slice(0, 120);
    cb(null, `${Date.now()}-${randomUUID().slice(0, 8)}-${safe}`);
  },
});

const bulkUpload = multer({
  storage,
  limits: { fileSize: 512 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    const ok = /\.(xlsx|xls|csv)$/i.test(file.originalname);
    if (ok) callback(null, true);
    else callback(new Error('Upload an Excel (.xlsx/.xls) or CSV file'));
  },
});

const mappingSchema = z.record(z.string(), z.string().nullable()).optional();

router.get('/fields', requirePermission('depot_outlet.view'), (_req, res) => {
  res.json({
    data: FIELD_DEFS.map((f) => ({
      key: f.key,
      label: f.label,
      required: f.required,
      aliases: f.aliases,
    })),
  });
});

router.post(
  '/upload',
  requirePermission('depot_outlet.create'),
  bulkUpload.single('file'),
  async (req, res) => {
    const auth = getAuth(req);
    if (!req.file) throw badRequest('Choose an Excel file to upload', { file: 'Required' });

    const sheetName = typeof req.body.sheet_name === 'string' ? req.body.sheet_name.trim() : undefined;
    const force = req.body.force === 'true' || req.body.force === true;

    const hash = await new Promise<string>((resolve, reject) => {
      const h = createHash('sha256');
      const stream = createReadStream(req.file!.path);
      stream.on('data', (chunk) => h.update(chunk));
      stream.on('error', reject);
      stream.on('end', () => resolve(h.digest('hex')));
    });

    if (!force) {
      const prior = await queryOne<{ id: string; status: string; file_name: string }>(
        `select id, status, file_name from depot_outlet_import_jobs
          where file_hash = $1 and status in ('completed','partially_completed')
          order by completed_at desc limit 1`,
        [hash],
      );
      if (prior) {
        throw conflict(
          `This file was already imported (${prior.file_name}). Enable “Force re-import” to import again.`,
        );
      }
    }

    let preview;
    try {
      preview = await previewSheet(req.file.path, sheetName, 10);
    } catch (err) {
      await cleanupJobFile(req.file.path);
      throw badRequest(err instanceof Error ? err.message : 'Could not read Excel file');
    }

    const layout = await analyzeSheetLayout(req.file.path, preview.sheetName);
    const mapping = suggestMapping(preview.headers, layout);
    const id = randomUUID();
    const fileFormat = /\.csv$/i.test(req.file.originalname) ? 'csv' : 'xlsx';
    const spreadsheetId =
      typeof req.body.spreadsheet_id === 'string' && req.body.spreadsheet_id.trim()
        ? req.body.spreadsheet_id.trim()
        : 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001';

    await query(
      `insert into depot_outlet_import_jobs
        (id, spreadsheet_id, file_name, file_format, file_path, file_hash, file_size, sheet_name, status, column_mapping,
         preview_headers, preview_rows, force_reimport, batch_size, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,'previewed',$9,$10,$11,$12,5000,$13)`,
      [
        id,
        spreadsheetId,
        req.file.originalname,
        fileFormat,
        req.file.path,
        hash,
        req.file.size,
        preview.sheetName,
        JSON.stringify(mapping),
        JSON.stringify(preview.headers),
        JSON.stringify(preview.previewRows),
        Boolean(force),
        auth.user.id,
      ],
    );

    await logActivity(req, {
      userId: auth.user.id,
      action: 'depot_outlet.bulk_upload',
      entityType: 'depot_outlet_import',
      entityId: id,
      details: { file_name: req.file.originalname, sheet: preview.sheetName, bytes: req.file.size },
    });

    res.status(201).json({
      data: {
        job_id: id,
        file_name: req.file.originalname,
        file_size: req.file.size,
        sheet_name: preview.sheetName,
        sheet_names: preview.sheetNames,
        headers: preview.headers,
        preview_rows: preview.previewRows,
        suggested_mapping: mapping,
        import_mode: layout.importMode,
        header_row: layout.headerRow,
        fields: FIELD_DEFS.map((f) => ({ key: f.key, label: f.label, required: f.required })),
      },
    });
  },
);

function jobIdParam(raw: string | string[]): string {
  return Array.isArray(raw) ? raw[0]! : raw;
}

router.get('/jobs/:id', requirePermission('depot_outlet.view'), async (req, res) => {
  const job = await getJob(jobIdParam(req.params.id));
  if (!job) throw notFound('Import job not found');
  res.json({
    data: {
      ...job,
      progress: progressOf(job),
    },
  });
});

router.patch('/jobs/:id/sheet', requirePermission('depot_outlet.create'), async (req, res) => {
  const job = await getJob(jobIdParam(req.params.id));
  if (!job) throw notFound('Import job not found');
  if (!['uploaded', 'previewed'].includes(job.status)) {
    throw badRequest('Sheet can only be changed before import starts');
  }
  const body = parse(z.object({ sheet_name: z.string().trim().min(1).max(120) }), req.body);
  const names = await listSheetNames(job.file_path);
  if (!names.includes(body.sheet_name)) throw badRequest(`Sheet “${body.sheet_name}” not found`);

  const preview = await previewSheet(job.file_path, body.sheet_name, 10);
  const layout = await analyzeSheetLayout(job.file_path, preview.sheetName);
  const mapping = suggestMapping(preview.headers, layout);
  await query(
    `update depot_outlet_import_jobs
        set sheet_name = $2, column_mapping = $3, preview_headers = $4, preview_rows = $5, status = 'previewed'
      where id = $1`,
    [job.id, preview.sheetName, JSON.stringify(mapping), JSON.stringify(preview.headers), JSON.stringify(preview.previewRows)],
  );

  res.json({
    data: {
      job_id: job.id,
      sheet_name: preview.sheetName,
      sheet_names: preview.sheetNames,
      headers: preview.headers,
      preview_rows: preview.previewRows,
      suggested_mapping: mapping,
      import_mode: layout.importMode,
      header_row: layout.headerRow,
    },
  });
});

router.post('/jobs/:id/start', requirePermission('depot_outlet.create'), async (req, res) => {
  const auth = getAuth(req);
  const job = await getJob(jobIdParam(req.params.id));
  if (!job) throw notFound('Import job not found');
  if (!['previewed', 'uploaded', 'failed'].includes(job.status)) {
    throw badRequest(`Cannot start import while status is ${job.status}`);
  }

  const body = parse(
    z.object({
      column_mapping: mappingSchema,
      duplicate_policy: z.enum(['skip', 'insert']).default('skip'),
      sync_products: z.boolean().default(true),
      batch_size: z.coerce.number().int().min(500).max(10000).default(5000),
      resume: z.boolean().default(false),
    }),
    req.body,
  );

  const mapping = (body.column_mapping ?? job.column_mapping ?? {}) as ColumnMapping;
  const meta = mappingMeta(mapping);
  const dataMapping = stripMappingMeta(mapping);
  for (const field of FIELD_DEFS) {
    if (field.required && !dataMapping[field.key as FieldKey]) {
      throw badRequest(`Map the required column: ${field.label}`, { [field.key]: 'Required' });
    }
  }
  if (meta.importMode === 'segment_matrix' && meta.brandColumns.length < 1) {
    throw badRequest('This sheet looks like segment sales (brands in columns). Re-upload or pick a sheet with a header row.');
  }

  const resume = body.resume && job.status === 'failed' && job.processed_rows > 0;
  await query(
    `update depot_outlet_import_jobs
        set column_mapping = $2, duplicate_policy = $3, sync_products = $4, batch_size = $5, status = 'queued',
            processed_rows = $6, resume_from_row = $6,
            success_rows = $7, duplicate_rows = $8, failed_rows = $9,
            products_created = $10, products_skipped = $11,
            error_message = null, completed_at = null
      where id = $1`,
    [
      job.id,
      JSON.stringify(mapping),
      body.duplicate_policy,
      body.sync_products ? 1 : 0,
      body.batch_size,
      resume ? job.processed_rows : 0,
      resume ? job.success_rows : 0,
      resume ? job.duplicate_rows : 0,
      resume ? job.failed_rows : 0,
      resume ? job.products_created : 0,
      resume ? job.products_skipped : 0,
    ],
  );

  await logActivity(req, {
    userId: auth.user.id,
    action: 'depot_outlet.bulk_start',
    entityType: 'depot_outlet_import',
    entityId: job.id,
    details: { duplicate_policy: body.duplicate_policy, sync_products: body.sync_products },
  });

  startJobProcessing(job.id);
  const fresh = await getJob(job.id);
  res.json({ data: { ...fresh, progress: fresh ? progressOf(fresh) : null } });
});

router.get('/jobs', requirePermission('depot_outlet.view'), async (req, res) => {
  const filters = parse(
    z.object({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    }),
    req.query,
  );
  const offset = (filters.page - 1) * filters.pageSize;
  const rows = await query(
    `select id, file_name, file_format, file_size, sheet_name, status, duplicate_policy, batch_size,
            total_rows, processed_rows, success_rows, duplicate_rows, failed_rows,
            products_created, products_skipped, error_message, created_at, started_at, completed_at
       from depot_outlet_import_jobs
      order by created_at desc
      limit $1 offset $2`,
    [filters.pageSize, offset],
  );
  const total = await queryOne<{ n: number }>(`select cast(count(*) as bigint) as n from depot_outlet_import_jobs`);
  res.json({
    data: rows.map((job) => ({ ...job, progress: progressOf(job as never) })),
    pagination: { page: filters.page, pageSize: filters.pageSize, total: Number(total?.n ?? 0) },
  });
});

router.post('/jobs/:id/resume', requirePermission('depot_outlet.create'), async (req, res) => {
  const auth = getAuth(req);
  const job = await getJob(jobIdParam(req.params.id));
  if (!job) throw notFound('Import job not found');
  if (job.status !== 'failed' && job.status !== 'cancelled') {
    throw badRequest('Only failed/cancelled jobs can be resumed');
  }
  await query(
    `update depot_outlet_import_jobs set status = 'queued', error_message = null, completed_at = null where id = $1`,
    [job.id],
  );
  await logActivity(req, {
    userId: auth.user.id,
    action: 'depot_outlet.bulk_resume',
    entityType: 'depot_outlet_import',
    entityId: job.id,
    details: { resume_from_row: job.processed_rows },
  });
  startJobProcessing(job.id);
  const fresh = await getJob(job.id);
  res.json({ data: { ...fresh, progress: fresh ? progressOf(fresh) : null } });
});

router.get('/jobs/:id/errors.csv', requirePermission('depot_outlet.view'), async (req, res) => {
  const job = await getJob(jobIdParam(req.params.id));
  if (!job) throw notFound('Import job not found');
  const rows = await query<{ excel_row: number; error_reason: string; raw_json: unknown }>(
    `select excel_row, error_reason, raw_json from depot_outlet_import_errors where job_id = $1 order by excel_row limit 100000`,
    [job.id],
  );

  const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const lines = ['excel_row,error_reason,raw_json'];
  for (const row of rows) {
    const raw = typeof row.raw_json === 'string' ? row.raw_json : JSON.stringify(row.raw_json ?? {});
    lines.push([row.excel_row, escape(row.error_reason), escape(raw)].join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="depot-outlet-import-errors-${job.id.slice(0, 8)}.csv"`);
  res.send(lines.join('\n'));
});

export default router;
