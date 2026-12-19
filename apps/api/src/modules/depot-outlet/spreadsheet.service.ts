import { createHash, randomUUID } from 'node:crypto';
import { parseProductCodeCategoryFilter } from '../../lib/product-code-category.js';
import {
  SIZE_PACK_FILTER_KEY,
  packFilterValues,
  parseSizePackFilter,
  sqlPackLetterMatch,
} from '../../lib/pack-size.js';
import { query, queryOne, withTransaction, type PoolClient } from '../../db/pool.js';

const PRODUCT_CODE_CATEGORY_FILTER_KEY = 'product_code_category';

export const COMPETITORS_SHEET_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001';

/** Not shown on Competitors sheet (bulk template has no Brand/Category). */
export const COMPETITORS_HIDDEN_COL_KEYS = new Set(['brand_name', 'category']);
const COMPETITORS_HIDDEN_LABELS = new Set(['brand name', 'category']);

export function isCompetitorsHiddenColumn(sheetId: string, col: { col_key: string; label: string }) {
  if (sheetId !== COMPETITORS_SHEET_ID) return false;
  if (col.col_key && COMPETITORS_HIDDEN_COL_KEYS.has(col.col_key)) return true;
  return COMPETITORS_HIDDEN_LABELS.has(col.label.trim().toLowerCase());
}

export type Spreadsheet = {
  id: string;
  name: string;
  kind: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type SpreadsheetColumn = {
  id: string;
  spreadsheet_id: string;
  col_key: string;
  label: string;
  data_type: string;
  position: number;
  width_px: number;
  indexed: number | boolean;
  native_field: string | null;
  role: string | null;
  required: number | boolean;
};

export type SpreadsheetRow = {
  id: string;
  spreadsheet_id: string;
  row_ord: number;
  cells: Record<string, unknown>;
  row_fingerprint: string | null;
  updated_at: string;
};

export function colLetter(position: number): string {
  let n = position + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function fingerprintCells(cells: Record<string, unknown>): string {
  const keys = Object.keys(cells).sort();
  const payload = keys.map((k) => `${k}=${cells[k] ?? ''}`).join('|');
  return createHash('sha256').update(payload).digest('hex');
}

function parseCells(raw: unknown): Record<string, unknown> {
  if (raw == null) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  return {};
}

export function indexParts(dataType: string, raw: unknown) {
  let vText: string | null = null;
  let vNum: number | null = null;
  let vDate: string | null = null;
  if (raw == null || raw === '') return { vText, vNum, vDate };
  if (dataType === 'number') {
    const n = Number(raw);
    vNum = Number.isFinite(n) ? n : null;
    vText = vNum == null ? null : String(vNum);
  } else if (dataType === 'date') {
    vDate = String(raw).slice(0, 10);
    vText = vDate;
  } else {
    vText = String(raw).slice(0, 512);
  }
  return { vText, vNum, vDate };
}

export async function listSheets() {
  return query<Spreadsheet>(`select id, name, kind, sort_order, created_at, updated_at from spreadsheets order by sort_order, name`);
}

export async function getSheet(id: string) {
  return queryOne<Spreadsheet>(`select id, name, kind, sort_order, created_at, updated_at from spreadsheets where id = $1`, [id]);
}

export async function createSheet(name: string, createdBy: string | null) {
  const id = randomUUID();
  const maxSort = await queryOne<{ n: number }>(`select cast(coalesce(max(sort_order), -1) as bigint) as n from spreadsheets`);
  const sort = Number(maxSort?.n ?? -1) + 1;
  await query(
    `insert into spreadsheets (id, name, kind, sort_order, created_by) values ($1,$2,'custom',$3,$4)`,
    [id, name.slice(0, 160), sort, createdBy],
  );
  // Seed a few blank columns A–C so the grid is usable immediately.
  const seeds = [
    { key: 'col_a', label: 'Column A', pos: 0 },
    { key: 'col_b', label: 'Column B', pos: 1 },
    { key: 'col_c', label: 'Column C', pos: 2 },
  ];
  for (const s of seeds) {
    await query(
      `insert into spreadsheet_columns (id, spreadsheet_id, col_key, label, data_type, position, width_px, indexed)
       values ($1,$2,$3,$4,'text',$5,140,0)`,
      [randomUUID(), id, s.key, s.label, s.pos],
    );
  }
  return getSheet(id);
}

export async function listColumns(spreadsheetId: string) {
  const rows = await query<SpreadsheetColumn>(
    `select id, spreadsheet_id, col_key, label, data_type, position, width_px, indexed, native_field, role, required
       from spreadsheet_columns where spreadsheet_id = $1 order by position, col_key`,
    [spreadsheetId],
  );
  const visible = rows.filter((c) => !isCompetitorsHiddenColumn(spreadsheetId, c));
  return visible.map((c, i) => ({ ...c, letter: colLetter(i) }));
}

export async function upsertIndexForRow(
  client: PoolClient,
  rowId: string,
  columns: SpreadsheetColumn[],
  cells: Record<string, unknown>,
) {
  for (const col of columns) {
    if (!col.indexed) continue;
    const raw = cells[col.col_key];
    const { vText, vNum, vDate } = indexParts(col.data_type, raw);
      await query(
        `insert into spreadsheet_index_values (row_id, column_id, v_text, v_num, v_date)
         values ($1,$2,$3,$4,$5)
         on conflict (row_id, column_id) do update set v_text = excluded.v_text, v_num = excluded.v_num, v_date = excluded.v_date`,
        [rowId, col.id, vText, vNum, vDate],
        client,
      );
  }
}

export function mrpNearBand(target: number, pct = 50) {
  const fraction = Math.max(0.01, Math.min(1, pct / 100));
  const min = Math.round(target * (1 - fraction) * 100) / 100;
  const max = Math.round(target * (1 + fraction) * 100) / 100;
  return { min, max, pct };
}

type ListRowsParams = {
  spreadsheetId: string;
  afterOrd?: number;
  limit?: number;
  search?: string;
  sortCol?: string;
  sortDir?: 'asc' | 'desc';
  mrpNear?: number;
  mrpNearPct?: number;
  filters?: Record<string, string>;
};

export async function listRows(params: ListRowsParams) {
  const limit = Math.min(1000, Math.max(1, params.limit ?? 200));
  const afterOrd = params.afterOrd ?? 0;
  const columns = await listColumns(params.spreadsheetId);
  const colByKey = new Map(columns.map((c) => [c.col_key, c]));
  const mrpCol = columns.find((c) => c.role === 'mrp' || c.col_key === 'mrp');

  const filterJoins: string[] = [];
  const filterWhere: string[] = ['r.spreadsheet_id = $1'];
  const filterValues: unknown[] = [params.spreadsheetId];
  let p = 2;

  const joins: string[] = [];
  const where: string[] = [...filterWhere, `r.row_ord > $${p}`];
  const values: unknown[] = [...filterValues, afterOrd];
  p += 1;

  const pushFilter = (joinClause: string | null, ...clauses: string[]) => {
    if (joinClause) {
      filterJoins.push(joinClause);
      joins.push(joinClause);
    }
    for (const clause of clauses) {
      filterWhere.push(clause);
      where.push(clause);
    }
  };

  if (params.search?.trim()) {
    pushFilter(null, `cast(r.cells as text) ilike $${p}`);
    const term = `%${params.search.trim()}%`;
    filterValues.push(term);
    values.push(term);
    p += 1;
  }

  if (params.mrpNear != null && mrpCol) {
    const band = mrpNearBand(params.mrpNear, params.mrpNearPct ?? 50);
    const alias = 'idx_mrp';
    const joinClause = `inner join spreadsheet_index_values ${alias} on ${alias}.row_id = r.id and ${alias}.column_id = $${p}`;
    pushFilter(
      joinClause,
      `${alias}.v_num between $${p + 1} and $${p + 2}`,
    );
    filterValues.push(mrpCol.id, band.min, band.max);
    values.push(mrpCol.id, band.min, band.max);
    p += 3;
  }

  const filters = params.filters ?? {};
  const productCodeCol = columns.find((c) => c.col_key === 'product_code');
  const categoryLetters = parseProductCodeCategoryFilter(filters[PRODUCT_CODE_CATEGORY_FILTER_KEY] ?? '');
  if (categoryLetters.length) {
    const colParam = p;
    p += 1;
    const letterParams = categoryLetters.map(() => `$${p++}`).join(', ');
    const fifthChar = (field: string) => `lower(substring(${field}, 5, 1)) in (${letterParams})`;
    if (productCodeCol) {
      const alias = 'idx_pcat';
      const joinClause = `left join spreadsheet_index_values ${alias} on ${alias}.row_id = r.id and ${alias}.column_id = $${colParam}`;
      const codeExpr = `coalesce(${alias}.v_text, r.cells->>'product_code')`;
      pushFilter(joinClause, fifthChar(codeExpr));
      filterValues.push(productCodeCol.id, ...categoryLetters);
      values.push(productCodeCol.id, ...categoryLetters);
    } else {
      pushFilter(null, fifthChar(`(r.cells->>'product_code')`));
      filterValues.push(...categoryLetters);
      values.push(...categoryLetters);
    }
  }

  const packLetters = parseSizePackFilter(filters[SIZE_PACK_FILTER_KEY] ?? '');
  if (packLetters.length) {
    const packParts: string[] = [];
    for (const letter of packLetters) {
      const { sql, nextP } = sqlPackLetterMatch(letter, p);
      packParts.push(sql);
      const packVals = packFilterValues(letter);
      filterValues.push(...packVals);
      values.push(...packVals);
      p = nextP;
    }
    pushFilter(null, `(${packParts.join(' or ')})`);
  }

  let fi = 0;
  for (const [key, raw] of Object.entries(filters)) {
    if (key === PRODUCT_CODE_CATEGORY_FILTER_KEY || key === SIZE_PACK_FILTER_KEY) continue;
    const val = raw?.trim();
    if (!val) continue;
    const col = colByKey.get(key);
    if (!col) continue;
    fi += 1;
    const alias = `idx_f${fi}`;
    if (col.indexed) {
      const joinClause = `inner join spreadsheet_index_values ${alias} on ${alias}.row_id = r.id and ${alias}.column_id = $${p}`;
      const colId = col.id;
      p += 1;
      if (col.data_type === 'number') {
        pushFilter(joinClause, `cast(${alias}.v_num as text) like $${p}`);
      } else if (col.data_type === 'date') {
        pushFilter(joinClause, `${alias}.v_date = $${p}`);
      } else {
        pushFilter(joinClause, `${alias}.v_text ilike $${p}`);
      }
      const filterVal = col.data_type === 'date' ? val : `%${val}%`;
      filterValues.push(colId, filterVal);
      values.push(colId, filterVal);
      p += 1;
    } else {
      pushFilter(null, `(r.cells->>($${p}::text)) ilike $${p + 1}`);
      filterValues.push(col.col_key, `%${val}%`);
      values.push(col.col_key, `%${val}%`);
      p += 2;
    }
  }

  let order = 'r.row_ord asc';
  if (params.sortCol) {
    const col = colByKey.get(params.sortCol);
    const dir = params.sortDir === 'desc' ? 'desc' : 'asc';
    if (col?.indexed) {
      // Sort join only — omit from COUNT so total stays fast.
      joins.push(
        `left join spreadsheet_index_values idx_sort on idx_sort.row_id = r.id and idx_sort.column_id = $${p}`,
      );
      values.push(col.id);
      p += 1;
      if (col.data_type === 'number') order = `idx_sort.v_num ${dir}, r.row_ord asc`;
      else if (col.data_type === 'date') order = `idx_sort.v_date ${dir}, r.row_ord asc`;
      else order = `idx_sort.v_text ${dir}, r.row_ord asc`;
    } else if (col) {
      // col_key comes from spreadsheet_columns; escape quotes so it can never break out of the literal.
      order = `(r.cells->>'${col.col_key.replaceAll("'", "''")}') ${dir}, r.row_ord asc`;
    }
  } else if (params.mrpNear != null && mrpCol) {
    order = `abs(coalesce(idx_mrp.v_num, 0) - ${Number(params.mrpNear)}) asc, r.row_ord asc`;
  }

  values.push(limit);
  const sql = `
    select r.id, r.spreadsheet_id, r.row_ord, r.cells, r.row_fingerprint, r.updated_at
      from spreadsheet_rows r
      ${joins.join('\n')}
     where ${where.join('\n       and ')}
     order by ${order}
     limit $${p}`;

  const rows = await query<{
    id: string;
    spreadsheet_id: string;
    row_ord: number;
    cells: unknown;
    row_fingerprint: string | null;
    updated_at: string;
  }>(sql, values);

  let total: number | null = null;
  if (afterOrd === 0) {
    // filterWhere[0] is the spreadsheet_id predicate; anything beyond it is a real filter.
    if (filterWhere.length === 1) {
      const quick = await queryOne<{ n: number }>(
        `select cast(count(*) as bigint) as n from spreadsheet_rows where spreadsheet_id = $1`,
        [params.spreadsheetId],
      );
      total = Number(quick?.n ?? 0);
    } else {
      // Filter placeholders were numbered for the row query, where $2 is the paging cursor.
      // Bind the same cursor here so every placeholder keeps its number and type.
      const totalRow = await queryOne<{ n: number }>(
        `select cast(count(*) as bigint) as n from spreadsheet_rows r ${filterJoins.join('\n')}
          where ${filterWhere.join(' and ')} and r.row_ord > $2::bigint`,
        [filterValues[0], afterOrd, ...filterValues.slice(1)],
      );
      total = Number(totalRow?.n ?? 0);
    }
  }

  const mapped: SpreadsheetRow[] = rows.map((r) => ({
    id: r.id,
    spreadsheet_id: r.spreadsheet_id,
    row_ord: Number(r.row_ord),
    cells: parseCells(r.cells),
    row_fingerprint: r.row_fingerprint,
    updated_at: r.updated_at,
  }));

  const nextOrd = mapped.length ? mapped[mapped.length - 1]!.row_ord : null;
  return {
    data: mapped,
    pagination: {
      limit,
      after_ord: afterOrd,
      next_ord: mapped.length === limit ? nextOrd : null,
      total,
    },
    mrp_near:
      params.mrpNear != null
        ? { ...mrpNearBand(params.mrpNear, params.mrpNearPct ?? 50), target: params.mrpNear }
        : null,
  };
}

export async function clearAllSheetRows(spreadsheetId: string) {
  const before = await queryOne<{ n: number }>(
    `select cast(count(*) as bigint) as n from spreadsheet_rows where spreadsheet_id = $1`,
    [spreadsheetId],
  );
  await query(`delete from spreadsheet_rows where spreadsheet_id = $1`, [spreadsheetId]);
  return { deleted: Number(before?.n ?? 0) };
}

export async function batchSave(
  spreadsheetId: string,
  body: {
    upserts?: Array<{ id?: string; row_ord?: number; cells: Record<string, unknown> }>;
    deletes?: string[];
  },
  userId: string | null,
) {
  const columns = await listColumns(spreadsheetId);
  const upserts = body.upserts ?? [];
  const deletes = body.deletes ?? [];

  return withTransaction(async (client) => {
    let saved = 0;
    let deleted = 0;

    if (deletes.length) {
      await query(
        `delete from spreadsheet_rows where spreadsheet_id = $1 and id in (${deletes.map((_, i) => `$${i + 2}`).join(',')})`,
        [spreadsheetId, ...deletes],
        client,
      );
      deleted = deletes.length;
    }

    let nextOrd =
      Number(
        (
          await queryOne<{ n: number }>(
            `select cast(coalesce(max(row_ord), 0) as bigint) as n from spreadsheet_rows where spreadsheet_id = $1`,
            [spreadsheetId],
            client,
          )
        )?.n ?? 0,
      ) || 0;

    for (const item of upserts) {
      const cells = item.cells ?? {};
      const fp = fingerprintCells(cells);
      if (item.id) {
        const existing = await queryOne<{ id: string; cells: unknown }>(
          `select id, cells from spreadsheet_rows where id = $1 and spreadsheet_id = $2`,
          [item.id, spreadsheetId],
          client,
        );
        if (!existing) continue;
        const merged = { ...parseCells(existing.cells), ...cells };
        await query(
          `update spreadsheet_rows set cells = $1, row_fingerprint = $2, updated_by = $3 where id = $4`,
          [JSON.stringify(merged), fingerprintCells(merged), userId, item.id],
          client,
        );
        await upsertIndexForRow(client, item.id, columns, merged);
        saved += 1;
      } else {
        nextOrd += 1;
        const id = randomUUID();
        const ord = item.row_ord && item.row_ord > 0 ? item.row_ord : nextOrd;
        if (ord > nextOrd) nextOrd = ord;
        await query(
          `insert into spreadsheet_rows (id, spreadsheet_id, row_ord, cells, row_fingerprint, updated_by)
           values ($1,$2,$3,$4,$5,$6)`,
          [id, spreadsheetId, ord, JSON.stringify(cells), fp, userId],
          client,
        );
        await upsertIndexForRow(client, id, columns, cells);
        saved += 1;
      }
    }

    return { saved, deleted };
  });
}
