/**
 * Smoke-check search + MRP near across the full depot_outlet_rows table.
 */
import { endPool, query, queryOne } from '../../src/db/pool.js';

async function explain(label: string, sql: string, params: unknown[] = []) {
  const rows = await query(`explain ${sql}`, params);
  console.log(`\n=== EXPLAIN ${label} ===`);
  console.table(rows);
}

async function main() {
  const total = await queryOne<{ n: number }>(`select cast(count(*) as signed) as n from depot_outlet_rows`);
  console.log('Total depot_outlet_rows:', Number(total?.n ?? 0));

  const indexes = await query(
    `select index_name, column_name, seq_in_index, non_unique
       from information_schema.statistics
      where table_schema = database() and table_name = 'depot_outlet_rows'
      order by index_name, seq_in_index`,
  );
  console.log('\nIndexes:');
  console.table(indexes);

  const nameHits = await queryOne<{ n: number }>(
    `select cast(count(*) as signed) as n from depot_outlet_rows where product_name like $1`,
    ['%E2E PRODUCT%'],
  );
  console.log('product_name like %E2E PRODUCT%:', Number(nameHits?.n ?? 0));

  const brandHits = await query(
    `select product_code, product_name, brand_name, mrp
       from depot_outlet_rows
      where product_code like $1
      order by product_code
      limit 5`,
    ['E2E%'],
  );
  console.log('product_code sample:', brandHits);

  const target = 200;
  const pct = 50;
  const min = target * (1 - pct / 100);
  const max = target * (1 + pct / 100);
  const near = await query(
    `select product_name, brand_name, product_code, mrp
       from depot_outlet_rows
      where mrp between $1 and $2
      order by abs(coalesce(mrp,0) - $3) asc, mrp asc, product_name, id
      limit 10`,
    [min, max, target],
  );
  console.log(`\nMRP near ₹${target} (±${pct}% → ₹${min}–₹${max}):`, near.length, 'rows (showing up to 10)');
  console.table(near);

  await explain(
    'product_code prefix',
    `select id from depot_outlet_rows where product_code like $1 limit 20`,
    ['E2E%'],
  );
  await explain(
    'mrp range',
    `select id from depot_outlet_rows where mrp between $1 and $2 order by mrp limit 20`,
    [min, max],
  );
  await explain(
    'product_name like',
    `select id from depot_outlet_rows where product_name like $1 limit 20`,
    ['%PRODUCT 1%'],
  );
}

main()
  .then(() => endPool())
  .catch(async (err) => {
    console.error(err);
    await endPool();
    process.exit(1);
  });
