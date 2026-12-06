import { query, queryOne } from '../../../db/pool.js';
import { businessToday } from '../../../lib/dates.js';
import { conflict, forbidden } from '../../../lib/errors.js';
import { hasPermission } from '../../../services/access.service.js';
import { fail, markDuplicate, num, str, type Importer } from '../excel.importer-kit.js';

/**
 * Customers of the selected branch. Mirrors POST /customers (same columns, name/phone/email rules,
 * credit limit ≥ 0). Duplicates: same phone in the branch, or — for rows without a phone — the same
 * name in the branch. Existing customers are only updated with confirmation.
 */

/** Same rule as `personName` in lib/validation.ts. */
const PERSON_NAME = /^[\p{L}\p{M}\s.'-]+$/u;
/** Same rule as `phoneSchema` in lib/validation.ts. */
const validPhone = (value: string) => /^\+?[0-9\s()-]+$/.test(value) && (value.replace(/\D/g, '').length >= 7 && value.replace(/\D/g, '').length <= 15);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const digits = (value: string) => value.replace(/\D/g, '');

export const customersImporter: Importer = {
  type: 'customers',
  label: 'Customers',
  description: 'Customers of the selected branch. Rows with a phone already used at the branch (or, without a phone, the same name) are only updated with confirmation.',
  branchRequired: true,
  supportsUpdate: true,
  fields: [
    { key: 'full_name', label: 'Full name', type: 'text', required: true, aliases: ['name', 'customer', 'customer name'], maxLength: 150 },
    { key: 'phone', label: 'Phone', type: 'text', aliases: ['mobile', 'contact number', 'phone number', 'mobile number'], maxLength: 20, help: '7-15 digits' },
    { key: 'email', label: 'Email', type: 'text', aliases: ['email id', 'mail'], maxLength: 150 },
    { key: 'address', label: 'Address', type: 'text', maxLength: 400 },
    { key: 'date_of_birth', label: 'Date of birth', type: 'date', aliases: ['dob', 'birthday', 'birth date'] },
    { key: 'credit_limit', label: 'Credit limit', type: 'number', min: 0, max: 99_999_999, aliases: ['credit', 'limit'], help: 'Defaults to 0' },
    { key: 'status', label: 'Status', type: 'enum', options: { active: 'active', inactive: 'inactive', blocked: 'blocked' }, help: 'active (default), inactive or blocked' },
    { key: 'notes', label: 'Notes', type: 'text', aliases: ['remarks'], maxLength: 1000 },
  ],
  async check(ctx, rows) {
    const today = businessToday();
    const seen = new Map<string, number>();
    for (const row of rows) {
      const name = str(row, 'full_name');
      if (name && name.length < 2) fail(row, 'Full name must be at least 2 characters');
      else if (name && !PERSON_NAME.test(name)) fail(row, `Full name "${name}" can only contain letters, spaces, dots, apostrophes or hyphens`);
      const phone = str(row, 'phone');
      if (phone && !validPhone(phone)) fail(row, `Phone "${phone}" is not valid (7-15 digits)`);
      const email = str(row, 'email');
      if (email && !EMAIL.test(email)) fail(row, `Email "${email}" is not valid`);
      const dob = str(row, 'date_of_birth');
      if (dob && dob > today) fail(row, 'Date of birth cannot be in the future');
      const key = phone ? `phone:${digits(phone)}` : name ? `name:${name.toLowerCase().replace(/\s+/g, ' ')}` : null;
      row.meta.key = key;
      if (!key) continue;
      if (seen.has(key)) fail(row, phone ? `Same phone as row ${seen.get(key)}` : `Same customer name (without phone) as row ${seen.get(key)}`);
      else seen.set(key, row.rowNumber);
    }
    const phoneDigits = [...seen.keys()].filter((k) => k.startsWith('phone:')).map((k) => k.slice(6));
    const names = [...seen.keys()].filter((k) => k.startsWith('name:')).map((k) => k.slice(5));
    const [byPhone, byName] = await Promise.all([
      phoneDigits.length
        ? query<{ id: string; digits: string; full_name: string }>(
          `select id, regexp_replace(phone, '\\D', '', 'g') as digits, full_name from customers
            where branch_id = $1 and phone is not null and regexp_replace(phone, '\\D', '', 'g') = any($2)`,
          [ctx.branchId, phoneDigits],
        )
        : Promise.resolve([]),
      names.length
        ? query<{ id: string; name: string }>(
          `select id, lower(regexp_replace(trim(full_name), '\\s+', ' ', 'g')) as name from customers
            where branch_id = $1 and lower(regexp_replace(trim(full_name), '\\s+', ' ', 'g')) = any($2)`,
          [ctx.branchId, names],
        )
        : Promise.resolve([]),
    ]);
    for (const row of rows) {
      const key = row.meta.key as string | null;
      if (!key) continue;
      if (key.startsWith('phone:')) {
        const match = byPhone.filter((c) => c.digits === key.slice(6));
        if (match.length > 1) { fail(row, `Several customers at this branch already use phone ${str(row, 'phone')}`); continue; }
        if (match[0]) { row.meta.existingId = match[0].id; markDuplicate(row, `Phone already used by customer "${match[0].full_name}"; updating will replace their details`); }
      } else {
        const match = byName.filter((c) => c.name === key.slice(5));
        if (match.length > 1) { fail(row, `Several customers named "${str(row, 'full_name')}" exist at this branch; add the phone number`); continue; }
        if (match[0]) { row.meta.existingId = match[0].id; markDuplicate(row, 'A customer with this name already exists at this branch; updating will replace their details'); }
      }
    }
  },
  async run(client, ctx, rows, mode) {
    const row = rows[0]!;
    const values = [str(row, 'phone'), str(row, 'email'), str(row, 'address'), str(row, 'date_of_birth'), num(row, 'credit_limit'), str(row, 'notes'), str(row, 'status')];
    try {
      if (mode === 'update' && row.meta.existingId) {
        if (!hasPermission(ctx.auth, 'customers.update')) throw forbidden('Updating existing customers needs the customers.update permission');
        const updated = await queryOne<{ id: string }>(
          `update customers set full_name = $3, phone = coalesce($4, phone), email = coalesce($5, email), address = coalesce($6, address),
                  date_of_birth = coalesce($7::date, date_of_birth), credit_limit = coalesce($8, credit_limit), notes = coalesce($9, notes),
                  status = coalesce($10, status)
            where id = $1 and branch_id = $2 returning id`,
          [row.meta.existingId, ctx.branchId, str(row, 'full_name'), ...values],
          client,
        );
        if (!updated) throw conflict('The customer was removed or moved after validation; re-validate the file');
        return { entityId: updated.id, status: 'updated' };
      }
      const inserted = await queryOne<{ id: string }>(
        `insert into customers (branch_id, full_name, phone, email, address, date_of_birth, credit_limit, notes, status)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
        [ctx.branchId, str(row, 'full_name'), values[0], values[1], values[2], values[3], values[4] ?? 0, values[5], values[6] ?? 'active'],
        client,
      );
      return { entityId: inserted!.id, status: 'imported' };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw conflict('A customer with this phone already exists at this branch; re-validate the file');
      throw error;
    }
  },
};
