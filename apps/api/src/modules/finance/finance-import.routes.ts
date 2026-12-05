import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { badRequest } from '../../lib/errors.js';
import { parse } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { listFinanceRules, ruleWarnings } from './finance-rules.service.js';
import { privateUploadsDir } from '../../config/paths.js';

/** Finance Excel imports use `excel_imports` for audit; commit mapping disabled until rules confirmed. */
const router = Router();

const UPLOAD_DIR = path.join(privateUploadsDir, 'finance-imports');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 512 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/\.(xlsx|xls)$/i.test(file.originalname)) cb(null, true);
    else cb(new Error('Upload an Excel (.xlsx/.xls) file'));
  },
});

const previewSchema = z.object({
  target: z.enum(['material_stock', 'cost_sheet']),
  unit_id: z.uuid().optional().nullable(),
});

router.get('/status', requirePermission('finance.view'), async (_req, res) => {
  const rules = await listFinanceRules();
  const warnings = ruleWarnings(rules);
  res.json({
    data: {
      import_enabled: false,
      reason: 'Production Excel mapping is disabled until the five business rules are confirmed.',
      targets: ['material_stock', 'cost_sheet'],
      source_files: [
        'data/source-excel/AP-STOCK-WORKING-1.xlsx',
        'data/source-excel/wens-cc-Latest-Copy-3.xlsx',
      ],
    },
    warnings,
  });
});

router.post(
  '/preview',
  requirePermission('materials.import'),
  upload.single('file'),
  async (req, res) => {
    const auth = getAuth(req);
    if (!req.file) throw badRequest('Choose an Excel file', { file: 'Required' });
    parse(previewSchema, req.body);

    const rules = await listFinanceRules();
    const warnings = [
      ...ruleWarnings(rules),
      'Import preview only. Rows are NOT written to material or cost sheet tables until mapping is approved.',
    ];

    const hash = createHash('sha256').update(req.file.buffer).digest('hex');
    await mkdir(UPLOAD_DIR, { recursive: true });
    const stored = `${Date.now()}-${randomUUID().slice(0, 8)}-${req.file.originalname.replace(/[^\w.\-() ]+/g, '_').slice(0, 100)}`;
    const storedPath = path.join(UPLOAD_DIR, stored);
    await writeFile(storedPath, req.file.buffer);

    // Stub record hook for future excel_imports integration (no rows committed).
    const importId = randomUUID();

    res.status(202).json({
      data: {
        import_id: importId,
        file_name: req.file.originalname,
        file_hash: hash,
        stored_path: stored,
        sheets_detected: [],
        mapping_ready: false,
        commit_allowed: false,
        imported_by: auth.user.id,
      },
      warnings,
    });
  },
);

router.post('/:importId/commit', requirePermission('materials.import'), async (_req, _res) => {
  const rules = await listFinanceRules();
  if (ruleWarnings(rules).length > 0) {
    throw badRequest('Cannot commit import while business rules are unconfirmed.');
  }
  throw badRequest('Finance Excel commit is not enabled in this phase.');
});

export default router;