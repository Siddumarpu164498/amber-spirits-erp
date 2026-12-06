import { Router, type Request } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { assertBranchAccess } from '../../lib/branchScope.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { parse, uuidParam } from '../../lib/validation.js';
import { getAuth } from '../../middleware/auth.js';
import { documentUpload } from '../../middleware/upload.js';
import { hasPermission } from '../../services/access.service.js';
import { logActivity } from '../../services/activity.service.js';
import { readDocument, removeObject, uploadDocument } from '../../services/storage.service.js';

const router = Router();

const ENTITIES = {
  supplier: { table: 'suppliers', module: 'suppliers' },
  purchase: { table: 'purchases', module: 'purchases' },
  cheque: { table: 'cheques', module: 'cheques' },
  expense: { table: 'expenses', module: 'expenses' },
  vehicle: { table: 'vehicles', module: 'vehicles' },
  employee: { table: 'employees', module: 'employees' },
  receipt: { table: 'receipts', module: 'cheques' },
  payment: { table: 'payments', module: 'payments' },
  compliance_document: { table: 'compliance_documents', module: 'compliance' },
} as const;
type EntityType = keyof typeof ENTITIES;
const entityTypeSchema = z.enum(Object.keys(ENTITIES) as [EntityType, ...EntityType[]]);

/** Loads the entity's branch and checks the caller may view (or modify) its documents. */
async function authorize(req: Request, entityType: EntityType, entityId: string, write: boolean) {
  const auth = getAuth(req);
  const { table, module } = ENTITIES[entityType];
  const allowed = write
    ? hasPermission(auth, `${module}.update`) || hasPermission(auth, `${module}.create`)
    : hasPermission(auth, `${module}.view`);
  if (!allowed) throw forbidden();
  const entity = await queryOne<{ branch_id: string | null }>(`select branch_id from ${table} where id = $1`, [entityId]);
  if (!entity) throw notFound('Record not found');
  if (entity.branch_id) assertBranchAccess(auth, entity.branch_id);
  else if (write && !auth.isCompanyWide) throw forbidden('Only company administrators can change company-wide records');
  return entity.branch_id;
}

const listSchema = z.object({ entity_type: entityTypeSchema, entity_id: uuidParam });

router.get('/', async (req, res) => {
  const filters = parse(listSchema, req.query);
  await authorize(req, filters.entity_type, filters.entity_id, false);
  const rows = await query(
    `select d.id, d.entity_type, d.entity_id, d.doc_type, d.file_name, d.mime_type, d.size_bytes, d.created_at,
            u.full_name as uploaded_by_name
       from documents d left join users u on u.id = d.uploaded_by
      where d.entity_type = $1 and d.entity_id = $2 order by d.created_at desc`,
    [filters.entity_type, filters.entity_id],
  );
  res.json({ data: rows });
});

const uploadSchema = z.object({
  entity_type: entityTypeSchema,
  entity_id: uuidParam,
  doc_type: z.string().trim().regex(/^[a-z_]{2,40}$/).default('other'),
});

router.post('/', documentUpload.single('file'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(uploadSchema, req.body);
  if (!req.file) throw badRequest('Choose a file to upload');
  const branchId = await authorize(req, body.entity_type, body.entity_id, true);
  const { path } = await uploadDocument(`${branchId ?? 'company'}/${body.entity_type}`, req.file);
  const doc = await queryOne<{ id: string }>(
    `insert into documents (branch_id, entity_type, entity_id, doc_type, file_name, file_path, mime_type, size_bytes, uploaded_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id, entity_type, entity_id, doc_type, file_name, mime_type, size_bytes, created_at`,
    [branchId, body.entity_type, body.entity_id, body.doc_type, req.file.originalname.slice(0, 200), path, req.file.mimetype, req.file.size, auth.user.id],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'document.uploaded', entityType: body.entity_type, entityId: body.entity_id, branchId,
    details: { file_name: req.file.originalname, doc_type: body.doc_type },
  });
  res.status(201).json({ data: doc });
});

async function loadDocument(id: string) {
  const doc = await queryOne<{ id: string; entity_type: EntityType; entity_id: string; file_path: string; file_name: string; mime_type: string | null }>(
    `select id, entity_type, entity_id, file_path, file_name, mime_type from documents where id = $1`,
    [id],
  );
  if (!doc) throw notFound('Document not found');
  return doc;
}

router.get('/:id/download', async (req, res) => {
  const doc = await loadDocument(parse(uuidParam, req.params.id));
  await authorize(req, doc.entity_type, doc.entity_id, false);
  const file = await readDocument(doc.file_path);
  res.setHeader('Content-Type', doc.mime_type ?? file.mimeType);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.file_name)}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(file.buffer);
});

router.delete('/:id', async (req, res) => {
  const auth = getAuth(req);
  const doc = await loadDocument(parse(uuidParam, req.params.id));
  const branchId = await authorize(req, doc.entity_type, doc.entity_id, true);
  await query(`delete from documents where id = $1`, [doc.id]);
  await removeObject(doc.file_path).catch(() => undefined);
  await logActivity(req, {
    userId: auth.user.id, action: 'document.deleted', entityType: doc.entity_type, entityId: doc.entity_id, branchId,
    details: { file_name: doc.file_name },
  });
  res.json({ data: { id: doc.id } });
});

export default router;
