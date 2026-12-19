import { Router } from 'express';
import { z } from 'zod';
import type { AuthContext } from '../../types/auth.js';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { businessToday } from '../../lib/dates.js';
import { conflict, forbidden, notFound, validationError } from '../../lib/errors.js';
import { pagedQuery } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import { removeObject } from '../../services/storage.service.js';

const router = Router();

export const COMPLIANCE_DOC_TYPES = [
  'excise_licence', 'bottling_licence', 'brand_label_registration', 'fssai', 'pollution_control',
  'factory_licence', 'trade_licence', 'gst', 'transport_permit', 'other',
] as const;
const STATUSES = ['valid', 'expiring', 'expired'] as const;

const emptyToNull = (value: unknown) => (value === '' || value === undefined ? null : value);
const optionalDate = (message = 'Use YYYY-MM-DD') => z.preprocess(emptyToNull, z.iso.date(message).nullable());

const documentSchema = z.object({
  branch_id: z.preprocess(emptyToNull, z.guid('Select a branch').nullable()),
  doc_type: z.enum(COMPLIANCE_DOC_TYPES, 'Select a document type'),
  title: z.string().trim().min(2, 'Enter a title').max(200),
  reference_number: nullableText(100),
  issuing_authority: nullableText(200),
  issued_on: optionalDate(),
  valid_from: optionalDate(),
  expires_on: optionalDate(),
  renewal_lead_days: z.coerce.number().int('Whole days only').min(1, 'At least 1 day').max(365, 'At most 365 days').default(30),
  notes: nullableText(2000),
});
type DocumentInput = z.infer<typeof documentSchema>;

const renewSchema = z.object({
  reference_number: nullableText(100),
  issuing_authority: nullableText(200),
  issued_on: optionalDate(),
  valid_from: optionalDate('Enter the new validity start date').refine((v) => v !== null, 'Enter the new validity start date'),
  expires_on: optionalDate(),
  renewal_lead_days: z.coerce.number().int().min(1).max(365).optional(),
  notes: nullableText(2000),
});

function assertDates(input: { valid_from?: string | null; expires_on?: string | null; issued_on?: string | null }) {
  if (input.valid_from && input.expires_on && input.expires_on < input.valid_from) {
    throw validationError({ expires_on: 'Expiry must be on or after the valid-from date' });
  }
}

/** Company-level rows (branch_id null) can only be changed by company-wide users. */
function assertWriteScope(auth: AuthContext, branchId: string | null) {
  if (branchId) assertBranchAccess(auth, branchId);
  else if (!auth.isCompanyWide) throw forbidden('Only company administrators can change company-level records');
}

// $1 is always the business "today" date.
const STATUS_SQL = `(case
    when c.expires_on is null then 'valid'
    when c.expires_on < $1::date then 'expired'
    when c.expires_on <= $1::date + c.renewal_lead_days then 'expiring'
    else 'valid' end)`;

const DOC_SELECT = `
  c.*, ${STATUS_SQL} as status,
  (case when c.expires_on is null then null else (c.expires_on - $1::date) end)::int as days_to_expiry,
  b.name as branch_name, cu.full_name as created_by_name,
  prev.title as renewed_from_title, prev.expires_on as renewed_from_expires_on,
  (select n.id from compliance_documents n where n.renewed_from_id = c.id order by n.created_at desc limit 1) as renewed_to_id,
  (select count(*)::int from documents d where d.entity_type = 'compliance_document' and d.entity_id = c.id) as document_count`;
const DOC_FROM = `
  from compliance_documents c
  left join branches b on b.id = c.branch_id
  left join users cu on cu.id = c.created_by
  left join compliance_documents prev on prev.id = c.renewed_from_id`;

/** Branch scope: rows of the permitted branches plus company-level rows. Parameter $2. */
const SCOPE_SQL = `($2::uuid[] is null or c.branch_id is null or c.branch_id = any($2))`;

router.get('/', requirePermission('compliance.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
    doc_type: z.preprocess(emptyToNull, z.enum(COMPLIANCE_DOC_TYPES).nullable()).optional(),
    status: z.preprocess(emptyToNull, z.enum(STATUSES).nullable()).optional(),
    include_archived: z.preprocess((v) => v === 'true' || v === '1' || v === true, z.boolean()).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const where = `
    where ${SCOPE_SQL}
      and ($3::text is null or c.title ilike '%' || $3 || '%' or c.reference_number ilike '%' || $3 || '%' or c.issuing_authority ilike '%' || $3 || '%')
      and ($4::text is null or c.doc_type = $4)
      and ($5::text is null or ${STATUS_SQL} = $5)
      and ($6::boolean or not c.is_archived)`;
  const params = [businessToday(), branchIds, filters.search || null, filters.doc_type ?? null, filters.status ?? null, filters.include_archived ?? false];
  const result = await pagedQuery({
    select: DOC_SELECT,
    from: `${DOC_FROM} ${where}`,
    orderBy: `c.is_archived, (case ${STATUS_SQL} when 'expired' then 0 when 'expiring' then 1 else 2 end), c.expires_on nulls last, c.title`,
    params, page: filters.page, pageSize: filters.pageSize,
  });
  res.json(result);
});

router.get('/summary', requirePermission('compliance.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(z.object({ branch_id: z.string().optional() }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const params = [businessToday(), branchIds];
  const [counts, upcoming] = await Promise.all([
    queryOne<{ valid: number; expiring: number; expired: number; total: number }>(
      `select count(*) filter (where ${STATUS_SQL} = 'valid')::int as valid,
              count(*) filter (where ${STATUS_SQL} = 'expiring')::int as expiring,
              count(*) filter (where ${STATUS_SQL} = 'expired')::int as expired,
              count(*)::int as total
         from compliance_documents c where ${SCOPE_SQL} and not c.is_archived`,
      params,
    ),
    query(
      `select ${DOC_SELECT} ${DOC_FROM}
        where ${SCOPE_SQL} and not c.is_archived and c.expires_on is not null and c.expires_on >= $1::date
        order by c.expires_on, c.title limit 5`,
      params,
    ),
  ]);
  res.json({ data: { valid: counts?.valid ?? 0, expiring: counts?.expiring ?? 0, expired: counts?.expired ?? 0, total: counts?.total ?? 0, upcoming } });
});

const load = (id: string) =>
  queryOne(`select ${DOC_SELECT} ${DOC_FROM} where c.id = $2`, [businessToday(), id]);

async function loadForChange(id: string) {
  const row = await queryOne<{
    id: string; branch_id: string | null; doc_type: DocumentInput['doc_type']; title: string; reference_number: string | null;
    issuing_authority: string | null; issued_on: string | null; valid_from: string | null; expires_on: string | null;
    renewal_lead_days: number; notes: string | null; renewed_from_id: string | null; is_archived: boolean;
  }>(
    `select id, branch_id, doc_type, title, reference_number, issuing_authority, issued_on, valid_from, expires_on,
            renewal_lead_days, notes, renewed_from_id, is_archived
       from compliance_documents where id = $1`,
    [id],
  );
  if (!row) throw notFound('Compliance record not found');
  return row;
}

router.get('/:id', requirePermission('compliance.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const row = await load(id);
  if (!row) throw notFound('Compliance record not found');
  if (row.branch_id) assertBranchAccess(auth, row.branch_id as string);
  // Renewal history (newest first), walking back through renewed_from_id.
  const history = await query(
    `with recursive chain as (
       select id, renewed_from_id, 0 as depth from compliance_documents where id = $2
       union all
       select p.id, p.renewed_from_id, chain.depth + 1 from compliance_documents p join chain on p.id = chain.renewed_from_id
        where chain.depth < 50
     )
     select c.id, c.title, c.reference_number, c.valid_from, c.expires_on, c.is_archived, ${STATUS_SQL} as status
       from chain join compliance_documents c on c.id = chain.id
      where chain.depth > 0 order by chain.depth`,
    [businessToday(), id],
  );
  res.json({ data: { ...row, history } });
});

router.post('/', requirePermission('compliance.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(documentSchema, req.body);
  assertDates(body);
  assertWriteScope(auth, body.branch_id);
  const row = await queryOne<{ id: string }>(
    `insert into compliance_documents (branch_id, doc_type, title, reference_number, issuing_authority, issued_on, valid_from,
       expires_on, renewal_lead_days, notes, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
    [body.branch_id, body.doc_type, body.title, body.reference_number ?? null, body.issuing_authority ?? null, body.issued_on,
      body.valid_from, body.expires_on, body.renewal_lead_days, body.notes ?? null, auth.user.id],
  );
  if (!row) throw new Error('Compliance record insert failed');
  await logActivity(req, {
    userId: auth.user.id, action: 'compliance.created', entityType: 'compliance_document', entityId: row.id, branchId: body.branch_id,
    details: { doc_type: body.doc_type, title: body.title, expires_on: body.expires_on },
  });
  res.status(201).json({ data: await load(row.id) });
});

router.patch('/:id', requirePermission('compliance.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const existing = await loadForChange(id);
  assertWriteScope(auth, existing.branch_id);
  if (existing.is_archived) throw conflict('This record is archived. Restore it, or edit the current renewal instead.');
  const patch = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  const merged: Record<string, unknown> = {
    branch_id: existing.branch_id, doc_type: existing.doc_type, title: existing.title, reference_number: existing.reference_number,
    issuing_authority: existing.issuing_authority, issued_on: existing.issued_on, valid_from: existing.valid_from,
    expires_on: existing.expires_on, renewal_lead_days: existing.renewal_lead_days, notes: existing.notes,
  };
  for (const key of Object.keys(merged)) if (key in patch) merged[key] = patch[key];
  const body = parse(documentSchema, merged);
  assertDates(body);
  if (body.branch_id !== existing.branch_id) assertWriteScope(auth, body.branch_id);
  await query(
    `update compliance_documents set branch_id=$2, doc_type=$3, title=$4, reference_number=$5, issuing_authority=$6, issued_on=$7,
            valid_from=$8, expires_on=$9, renewal_lead_days=$10, notes=$11 where id = $1`,
    [id, body.branch_id, body.doc_type, body.title, body.reference_number ?? null, body.issuing_authority ?? null, body.issued_on,
      body.valid_from, body.expires_on, body.renewal_lead_days, body.notes ?? null],
  );
  await logActivity(req, {
    userId: auth.user.id, action: 'compliance.updated', entityType: 'compliance_document', entityId: id, branchId: body.branch_id,
    details: { title: body.title, expires_on: { from: existing.expires_on, to: body.expires_on } },
  });
  res.json({ data: await load(id) });
});

router.post('/:id/renew', requirePermission('compliance.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(renewSchema, req.body);
  assertDates(body);
  const existing = await loadForChange(id);
  assertWriteScope(auth, existing.branch_id);
  if (existing.is_archived) throw conflict('This record is archived — renew the current version instead');
  if (existing.expires_on && body.expires_on && body.expires_on <= existing.expires_on) {
    throw validationError({ expires_on: `The new expiry must be after the current expiry (${existing.expires_on})` });
  }
  const newId = await withTransaction(async (client) => {
    await query(`select id from compliance_documents where id = $1 for update`, [id], client);
    const already = await queryOne(`select 1 from compliance_documents where renewed_from_id = $1 limit 1`, [id], client);
    if (already) throw conflict('This record has already been renewed');
    const row = await queryOne<{ id: string }>(
      `insert into compliance_documents (branch_id, doc_type, title, reference_number, issuing_authority, issued_on, valid_from,
         expires_on, renewal_lead_days, notes, renewed_from_id, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
      [existing.branch_id, existing.doc_type, existing.title,
        body.reference_number !== undefined ? body.reference_number : existing.reference_number,
        body.issuing_authority !== undefined ? body.issuing_authority : existing.issuing_authority,
        body.issued_on, body.valid_from, body.expires_on, body.renewal_lead_days ?? existing.renewal_lead_days,
        body.notes !== undefined ? body.notes : existing.notes, id, auth.user.id],
      client,
    );
    if (!row) throw new Error('Compliance renewal insert failed');
    await query(`update compliance_documents set is_archived = true where id = $1`, [id], client);
    return row.id;
  });
  await logActivity(req, {
    userId: auth.user.id, action: 'compliance.renewed', entityType: 'compliance_document', entityId: newId, branchId: existing.branch_id,
    details: { title: existing.title, renewed_from_id: id, previous_expiry: existing.expires_on, expires_on: body.expires_on },
  });
  res.status(201).json({ data: await load(newId) });
});

router.post('/:id/archive', requirePermission('compliance.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({ archived: z.boolean().default(true) }), req.body ?? {});
  const existing = await loadForChange(id);
  assertWriteScope(auth, existing.branch_id);
  if (!body.archived && await queryOne(`select 1 from compliance_documents where renewed_from_id = $1 limit 1`, [id])) {
    throw conflict('This record has been renewed — the renewal is the current version.');
  }
  await query(`update compliance_documents set is_archived = $2 where id = $1`, [id, body.archived]);
  await logActivity(req, {
    userId: auth.user.id, action: body.archived ? 'compliance.archived' : 'compliance.restored', entityType: 'compliance_document',
    entityId: id, branchId: existing.branch_id, details: { title: existing.title },
  });
  res.json({ data: await load(id) });
});

router.delete('/:id', requirePermission('compliance.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const existing = await loadForChange(id);
  assertWriteScope(auth, existing.branch_id);
  const renewal = await queryOne(`select 1 from compliance_documents where renewed_from_id = $1 limit 1`, [id]);
  if (renewal) throw conflict('This record has a renewal linked to it and cannot be deleted. Archive it instead.');
  const files = await withTransaction(async (client) => {
    await query(`delete from compliance_documents where id = $1`, [id], client);
    const removed = await query<{ file_path: string }>(
      `delete from documents where entity_type = 'compliance_document' and entity_id = $1 returning file_path`, [id], client,
    );
    // Deleting a renewal makes its predecessor the current version again.
    if (existing.renewed_from_id) {
      await query(`update compliance_documents set is_archived = false where id = $1`, [existing.renewed_from_id], client);
    }
    return removed;
  });
  await Promise.all(files.map((file) => removeObject(file.file_path).catch(() => undefined)));
  await logActivity(req, {
    userId: auth.user.id, action: 'compliance.deleted', entityType: 'compliance_document', entityId: id, branchId: existing.branch_id,
    details: { title: existing.title, doc_type: existing.doc_type },
  });
  res.json({ data: { id } });
});

export default router;
