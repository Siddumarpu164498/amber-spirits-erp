import type { Response } from 'express';
import { pool, query, queryOne, type Queryable } from '../db/pool.js';
import { paginate } from './validation.js';

interface PagedQuery {
  /** Column list, e.g. `s.*, b.name as branch_name`. */
  select: string;
  /** Everything after SELECT ... : `from`, joins, `where`, optional `group by`. */
  from: string;
  orderBy: string;
  params: unknown[];
  page: number;
  pageSize: number;
}

/** Runs a list query plus its total count and returns the standard `{ data, pagination }` envelope. */
export async function pagedQuery<T extends Record<string, unknown>>(spec: PagedQuery, client: Queryable = pool) {
  const { limit, offset } = paginate(spec.page, spec.pageSize);
  const next = spec.params.length;
  const list = () =>
    query<T>(
      `select ${spec.select} ${spec.from} order by ${spec.orderBy} limit $${next + 1} offset $${next + 2}`,
      [...spec.params, limit, offset],
      client,
    );
  const count = () =>
    queryOne<{ count: number }>(
      `select cast(count(*) as bigint) as count from (select 1 ${spec.from}) counted`,
      spec.params,
      client,
    );
  // A single (transaction) client can only run one query at a time.
  const [rows, total] = client === pool ? await Promise.all([list(), count()]) : [await list(), await count()];
  return { data: rows, pagination: { page: spec.page, pageSize: spec.pageSize, total: Number(total?.count ?? 0) } };
}

export function sendPage(res: Response, result: Awaited<ReturnType<typeof pagedQuery>>) {
  res.json(result);
}

/**
 * Restricts a branch column to the resolved branch filter at parameter position `index`.
 * Compatible with the SQL adapter: null = all branches; array = IN list.
 */
export const branchClause = (column: string, index = 1) =>
  `($${index}::uuid[] is null or ${column} = any($${index}))`;

export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
