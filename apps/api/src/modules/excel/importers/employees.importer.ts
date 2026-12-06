import { query, queryOne } from '../../../db/pool.js';
import { conflict, forbidden } from '../../../lib/errors.js';
import { hasPermission } from '../../../services/access.service.js';
import { fail, markDuplicate, notInFuture, num, str, type Importer } from '../excel.importer-kit.js';

/**
 * Employees of the selected branch. Mirrors POST /employees (same columns and rules: code 2-20
 * letters/digits/hyphens, person-name and phone rules, salary ≥ 0, shift must be active for the branch).
 * Employee codes are unique company-wide; an existing code at this branch is only updated with confirmation.
 */

const CODE = /^[A-Z0-9-]{2,20}$/;
const PERSON_NAME = /^[\p{L}\p{M}\s.'-]+$/u;
const validPhone = (value: string) => /^\+?[0-9\s()-]+$/.test(value) && (value.replace(/\D/g, '').length >= 7 && value.replace(/\D/g, '').length <= 15);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const employeesImporter: Importer = {
  type: 'employees',
  label: 'Employees',
  description: 'Staff of the selected branch, matched by employee code. Existing employees of this branch are only updated with confirmation; codes used at another branch are rejected.',
  branchRequired: true,
  supportsUpdate: true,
  fields: [
    { key: 'employee_code', label: 'Employee code', type: 'text', required: true, aliases: ['emp code', 'employee id', 'emp id', 'code', 'staff id'], maxLength: 20, help: '2-20 letters, numbers or hyphens' },
    { key: 'full_name', label: 'Full name', type: 'text', required: true, aliases: ['name', 'employee', 'employee name', 'staff name'], maxLength: 150 },
    { key: 'phone', label: 'Phone', type: 'text', aliases: ['mobile', 'contact number', 'phone number'], maxLength: 20, help: '7-15 digits' },
    { key: 'email', label: 'Email', type: 'text', aliases: ['email id', 'mail'], maxLength: 150 },
    { key: 'designation', label: 'Designation', type: 'text', aliases: ['role', 'position', 'title', 'job title'], maxLength: 80 },
    { key: 'department', label: 'Department', type: 'text', aliases: ['dept'], maxLength: 80 },
    { key: 'date_of_joining', label: 'Date of joining', type: 'date', aliases: ['joining date', 'doj', 'joined on', 'join date'] },
    { key: 'monthly_salary', label: 'Monthly salary', type: 'number', required: true, min: 0, max: 99_999_999, aliases: ['salary', 'pay', 'monthly pay', 'gross salary'] },
    { key: 'address', label: 'Address', type: 'text', maxLength: 500 },
    { key: 'emergency_contact', label: 'Emergency contact', type: 'text', aliases: ['emergency', 'emergency phone'], maxLength: 150 },
    { key: 'shift', label: 'Shift', type: 'text', aliases: ['shift name', 'work shift'], maxLength: 100, help: 'Name of an active shift of this branch' },
  ],
  async check(ctx, rows) {
    const seen = new Map<string, number>();
    for (const row of rows) {
      const code = str(row, 'employee_code')?.toUpperCase() ?? null;
      if (code) row.values.employee_code = code;
      if (code && !CODE.test(code)) fail(row, `Employee code "${code}" must be 2-20 letters, numbers or hyphens`);
      const name = str(row, 'full_name');
      if (name && name.length < 2) fail(row, 'Full name must be at least 2 characters');
      else if (name && !PERSON_NAME.test(name)) fail(row, `Full name "${name}" can only contain letters, spaces, dots, apostrophes or hyphens`);
      const phone = str(row, 'phone');
      if (phone && !validPhone(phone)) fail(row, `Phone "${phone}" is not valid (7-15 digits)`);
      const email = str(row, 'email');
      if (email && !EMAIL.test(email)) fail(row, `Email "${email}" is not valid`);
      notInFuture(row, 'date_of_joining', 'Date of joining');
      if (!code) continue;
      if (seen.has(code)) fail(row, `Same employee code as row ${seen.get(code)}`);
      else seen.set(code, row.rowNumber);
    }
    const shiftNames = [...new Set(rows.map((r) => str(r, 'shift')?.toLowerCase()).filter(Boolean))] as string[];
    const [existing, shifts] = await Promise.all([
      seen.size
        ? query<{ id: string; code: string; branch_id: string; full_name: string; date_of_leaving: string | null }>(
          `select id, upper(employee_code) as code, branch_id, full_name, date_of_leaving from employees where upper(employee_code) = any($1)`,
          [[...seen.keys()]],
        )
        : Promise.resolve([]),
      shiftNames.length
        ? query<{ id: string; name: string; branch_id: string | null }>(
          `select id, lower(name) as name, branch_id from shifts where is_active and (branch_id is null or branch_id = $1) and lower(name) = any($2)`,
          [ctx.branchId, shiftNames],
        )
        : Promise.resolve([]),
    ]);
    for (const row of rows) {
      const shiftName = str(row, 'shift');
      if (shiftName) {
        const matches = shifts.filter((s) => s.name === shiftName.toLowerCase());
        // Prefer the branch's own shift over a company-wide one with the same name.
        const shift = matches.find((s) => s.branch_id === ctx.branchId) ?? matches[0];
        if (!shift) fail(row, `No active shift named "${shiftName}" for this branch`);
        else row.meta.shiftId = shift.id;
      }
      const match = existing.find((e) => e.code === str(row, 'employee_code'));
      if (!match) continue;
      if (match.branch_id !== ctx.branchId) { fail(row, `Employee code ${match.code} is already used by an employee of another branch`); continue; }
      const joining = str(row, 'date_of_joining');
      if (joining && match.date_of_leaving && joining > match.date_of_leaving) fail(row, `Date of joining cannot be after the leaving date ${match.date_of_leaving}`);
      row.meta.existingId = match.id;
      markDuplicate(row, `Employee ${match.code} (${match.full_name}) already exists; updating will replace their details and salary`);
    }
  },
  async run(client, ctx, rows, mode) {
    const row = rows[0]!;
    const values = [str(row, 'phone'), str(row, 'email'), str(row, 'designation'), str(row, 'department'), str(row, 'date_of_joining'),
      num(row, 'monthly_salary'), str(row, 'address'), str(row, 'emergency_contact'), (row.meta.shiftId as string | undefined) ?? null];
    try {
      if (mode === 'update' && row.meta.existingId) {
        if (!hasPermission(ctx.auth, 'employees.update')) throw forbidden('Updating existing employees needs the employees.update permission');
        const updated = await queryOne<{ id: string }>(
          `update employees set full_name = $3, phone = coalesce($4, phone), email = coalesce($5, email), designation = coalesce($6, designation),
                  department = coalesce($7, department), date_of_joining = coalesce($8::date, date_of_joining), monthly_salary = $9,
                  address = coalesce($10, address), emergency_contact = coalesce($11, emergency_contact), shift_id = coalesce($12, shift_id)
            where id = $1 and branch_id = $2 returning id`,
          [row.meta.existingId, ctx.branchId, str(row, 'full_name'), ...values],
          client,
        );
        if (!updated) throw conflict('The employee was removed or moved to another branch after validation; re-validate the file');
        return { entityId: updated.id, status: 'updated' };
      }
      const inserted = await queryOne<{ id: string }>(
        `insert into employees (branch_id, employee_code, full_name, phone, email, designation, department, date_of_joining,
                                monthly_salary, address, emergency_contact, shift_id, user_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,null) returning id`,
        [ctx.branchId, str(row, 'employee_code'), str(row, 'full_name'), ...values],
        client,
      );
      return { entityId: inserted!.id, status: 'imported' };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw conflict('This employee code is already in use; re-validate the file');
      throw error;
    }
  },
};
