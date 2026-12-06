import { query, queryOne } from '../../../db/pool.js';
import { conflict } from '../../../lib/errors.js';
import { fail, markDuplicate, num, str, usable, type Importer, type WorkRow } from '../excel.importer-kit.js';

/**
 * Monthly depot case targets (depot_sales_targets). Mirrors POST /sales-targets/targets: depot required,
 * brand and sales person optional, target > 0, one target per month × depot × sales person × brand.
 * An existing target for the same scope is only overwritten with confirmation.
 */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Accepts 1-12, "Jan"/"January", or a date-like "2026-12" / "12/2026" (month part only). */
function parseMonth(value: string | null): number | null {
  if (!value) return null;
  const text = value.trim().toLowerCase();
  if (/^\d{1,2}$/.test(text)) {
    const month = Number(text);
    return month >= 1 && month <= 12 ? month : null;
  }
  const dated = /^\d{4}-(\d{2})(-\d{2})?$/.exec(text) ?? /^(\d{1,2})[/-]\d{4}$/.exec(text);
  if (dated) {
    const month = Number(dated[1]);
    return month >= 1 && month <= 12 ? month : null;
  }
  const named = MONTHS.findIndex((m) => text.startsWith(m));
  if (named >= 0 && /^[a-z]+$/.test(text)) return named + 1;
  return null;
}

interface Ref { id: string; name: string; code: string; is_active: boolean }

/** Matches by code first (unique), then by name (may be ambiguous). */
function resolveRef(refs: Ref[], value: string): Ref | 'ambiguous' | null {
  const key = value.trim().toLowerCase();
  const byCode = refs.find((r) => r.code.toLowerCase() === key);
  if (byCode) return byCode;
  const byName = refs.filter((r) => r.name.toLowerCase() === key);
  if (byName.length > 1) return 'ambiguous';
  return byName[0] ?? null;
}

const scopeKey = (row: WorkRow) =>
  `${num(row, 'period_year')}|${row.meta.month}|${row.meta.depotId}|${row.meta.userId ?? ''}|${row.meta.brandId ?? ''}`;

export const salesTargetsImporter: Importer = {
  type: 'sales_targets',
  label: 'Sales targets',
  description: 'Monthly case targets per government depot, optionally per brand and/or sales person. An existing target for the same month, depot, sales person and brand is only overwritten with confirmation.',
  branchRequired: false,
  supportsUpdate: true,
  fields: [
    { key: 'period_year', label: 'Year', type: 'integer', required: true, min: 2000, max: 2100, aliases: ['target year'] },
    { key: 'period_month', label: 'Month', type: 'text', required: true, aliases: ['target month'], maxLength: 20, help: '1-12 or month name (Jan, February, …)' },
    { key: 'depot', label: 'Depot', type: 'text', required: true, aliases: ['depot name', 'depot code', 'government depot'], maxLength: 150, help: 'Depot name or code' },
    { key: 'brand', label: 'Brand', type: 'text', aliases: ['brand name', 'brand code'], maxLength: 150, help: 'Leave empty for an all-brands target' },
    { key: 'sales_person', label: 'Sales person username', type: 'text', aliases: ['sales person', 'salesperson', 'username', 'user', 'executive'], maxLength: 40, help: 'Login username; leave empty for a depot-level target' },
    { key: 'target_cases', label: 'Target cases', type: 'number', required: true, min: 0.01, max: 9_999_999_999, aliases: ['target', 'cases', 'target qty'] },
    { key: 'notes', label: 'Notes', type: 'text', aliases: ['remarks'], maxLength: 1000 },
  ],
  async check(ctx, rows) {
    const depotKeys = [...new Set(rows.map((r) => str(r, 'depot')?.toLowerCase()).filter(Boolean))] as string[];
    const brandKeys = [...new Set(rows.map((r) => str(r, 'brand')?.toLowerCase()).filter(Boolean))] as string[];
    const usernames = [...new Set(rows.map((r) => str(r, 'sales_person')?.toLowerCase()).filter(Boolean))] as string[];
    const [depots, brands, users, visible] = await Promise.all([
      depotKeys.length
        ? query<Ref>(`select id, name, code, is_active from government_depots where lower(name) = any($1) or lower(code) = any($1)`, [depotKeys])
        : Promise.resolve([]),
      brandKeys.length
        ? query<Ref>(`select id, name, code, is_active from government_brands where lower(name) = any($1) or lower(code) = any($1)`, [brandKeys])
        : Promise.resolve([]),
      usernames.length
        ? query<{ id: string; username: string; is_active: boolean }>(`select id, lower(username) as username, is_active from users where lower(username) = any($1)`, [usernames])
        : Promise.resolve([]),
      // Branch-scoped managers may only assign targets to people sharing one of their branches (same as the route).
      ctx.auth.isCompanyWide
        ? Promise.resolve(null)
        : query<{ user_id: string }>(`select distinct user_id from user_branches where branch_id = any($1::uuid[])`, [ctx.auth.branches.map((b) => b.id)])
          .then((list) => new Set([ctx.auth.user.id, ...list.map((u) => u.user_id)])),
    ]);

    for (const row of rows) {
      const month = parseMonth(str(row, 'period_month'));
      if (str(row, 'period_month') && month === null) fail(row, `Month "${str(row, 'period_month')}" is not valid (use 1-12 or a month name)`);
      row.meta.month = month;

      const depotValue = str(row, 'depot');
      if (depotValue) {
        const depot = resolveRef(depots, depotValue);
        if (depot === 'ambiguous') fail(row, `Several depots are named "${depotValue}"; use the depot code`);
        else if (!depot) fail(row, `No government depot with name or code "${depotValue}"`);
        else if (!depot.is_active) fail(row, `Depot "${depot.name}" is inactive`);
        else row.meta.depotId = depot.id;
      }
      const brandValue = str(row, 'brand');
      if (brandValue) {
        const brand = resolveRef(brands, brandValue);
        if (brand === 'ambiguous') fail(row, `Several brands are named "${brandValue}"; use the brand code`);
        else if (!brand) fail(row, `No government brand with name or code "${brandValue}"`);
        else if (!brand.is_active) fail(row, `Brand "${brand.name}" is inactive`);
        else row.meta.brandId = brand.id;
      }
      const username = str(row, 'sales_person');
      if (username) {
        const user = users.find((u) => u.username === username.toLowerCase());
        if (!user) fail(row, `No user with username "${username}"`);
        else if (!user.is_active) fail(row, `User "${username}" is inactive`);
        else if (visible && !visible.has(user.id)) fail(row, `You do not have access to sales person "${username}"`);
        else row.meta.userId = user.id;
      }
    }

    const seen = new Map<string, number>();
    for (const row of rows) {
      if (!usable(row)) continue;
      const key = scopeKey(row);
      if (seen.has(key)) fail(row, `Same month, depot, sales person and brand as row ${seen.get(key)}`);
      else seen.set(key, row.rowNumber);
    }

    const candidates = rows.filter(usable);
    const existing = candidates.length
      ? await query<{ id: string; period_year: number; period_month: number; depot_id: string; user_id: string | null; brand_id: string | null; target_cases: number }>(
        `select id, period_year, period_month, depot_id, user_id, brand_id, target_cases from depot_sales_targets
          where depot_id = any($1::uuid[]) and period_year = any($2::int[])`,
        [[...new Set(candidates.map((r) => r.meta.depotId as string))], [...new Set(candidates.map((r) => num(r, 'period_year')!))]],
      )
      : [];
    for (const row of candidates) {
      const key = scopeKey(row);
      const match = existing.find((e) => `${e.period_year}|${e.period_month}|${e.depot_id}|${e.user_id ?? ''}|${e.brand_id ?? ''}` === key);
      if (match) {
        row.meta.existingId = match.id;
        markDuplicate(row, `A target of ${match.target_cases} cases already exists for this scope; updating will replace it with ${num(row, 'target_cases')}`);
      }
    }
  },
  async run(client, ctx, rows, mode) {
    const row = rows[0]!;
    if (mode === 'update' && row.meta.existingId) {
      const updated = await queryOne<{ id: string }>(
        `update depot_sales_targets set target_cases = $2, notes = coalesce($3, notes), updated_at = now() where id = $1 returning id`,
        [row.meta.existingId, num(row, 'target_cases'), str(row, 'notes')],
        client,
      );
      if (!updated) throw conflict('The target was deleted after validation; re-validate the file');
      return { entityId: updated.id, status: 'updated' };
    }
    try {
      const inserted = await queryOne<{ id: string }>(
        `insert into depot_sales_targets (period_year, period_month, user_id, depot_id, brand_id, target_cases, notes, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
        [num(row, 'period_year'), row.meta.month, row.meta.userId ?? null, row.meta.depotId, row.meta.brandId ?? null,
          num(row, 'target_cases'), str(row, 'notes'), ctx.userId],
        client,
      );
      return { entityId: inserted!.id, status: 'imported' };
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw conflict('A target for this month, depot, sales person and brand was added after validation; re-validate the file');
      throw error;
    }
  },
};
