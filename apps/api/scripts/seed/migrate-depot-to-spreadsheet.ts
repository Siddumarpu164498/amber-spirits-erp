/**
 * One-time (idempotent) copy: depot_outlet_rows → spreadsheet_rows for Competitors Offtake.
 * Does NOT delete depot_outlet_rows.
 */
import { endPool, query, queryOne, withTransaction } from '../../src/db/pool.js';

export const COMPETITORS_SHEET_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaa0001';

const INDEXED_KEYS = new Set(['depot_code', 'outlet_code', 'product_code', 'product_name', 'mrp']);

type DepotRow = {
  id: string;
  depot_code: string;
  retailer_type: string | null;
  outlet_code: string;
  icdc_date: string | null;
  product_code: string | null;
  product_name: string | null;
  brand_name: string | null;
  category: string | null;
  unit_per_case: number | null;
  size: string | null;
  cases: number;
  bottles: number;
  mrp: number | null;
  value: number | null;
  row_fingerprint: string | null;
  imported_by: string | null;
  imported_at: string;
};

function cellsOf(row: DepotRow): Record<string, unknown> {
  return {
    depot_code: row.depot_code,
    retailer_type: row.retailer_type,
    outlet_code: row.outlet_code,
    icdc_date: row.icdc_date,
    product_code: row.product_code,
    product_name: row.product_name,
    unit_per_case: row.unit_per_case,
    size: row.size,
    cases: row.cases,
    bottles: row.bottles,
    mrp: row.mrp,
    value: row.value,
  };
}

async function main() {
  const sheet = await queryOne<{ id: string }>(`select id from spreadsheets where id = $1`, [COMPETITORS_SHEET_ID]);
  if (!sheet) throw new Error('Competitors spreadsheet missing — run db:migrate first');

  const cols = await query<{ id: string; col_key: string; data_type: string; indexed: number }>(
    `select id, col_key, data_type, indexed from spreadsheet_columns where spreadsheet_id = $1`,
    [COMPETITORS_SHEET_ID],
  );
  const colByKey = new Map(cols.map((c) => [c.col_key, c]));

  const beforeDepot = await queryOne<{ n: number }>(`select cast(count(*) as signed) as n from depot_outlet_rows`);
  const beforeSheet = await queryOne<{ n: number }>(
    `select cast(count(*) as signed) as n from spreadsheet_rows where spreadsheet_id = $1`,
    [COMPETITORS_SHEET_ID],
  );
  console.log(`depot_outlet_rows=${beforeDepot?.n} spreadsheet_rows(competitors)=${beforeSheet?.n}`);

  const batchSize = 2000;
  let lastId = '';
  let copied = 0;
  let skipped = 0;
  let ordBase =
    Number(
      (
        await queryOne<{ n: number }>(
          `select cast(coalesce(max(row_ord), 0) as signed) as n from spreadsheet_rows where spreadsheet_id = $1`,
          [COMPETITORS_SHEET_ID],
        )
      )?.n ?? 0,
    ) || 0;

  for (;;) {
    const rows = await query<DepotRow>(
      `select id, depot_code, retailer_type, outlet_code, icdc_date, product_code, product_name,
              brand_name, category, unit_per_case, size, cases, bottles, mrp, value,
              row_fingerprint, imported_by, imported_at
         from depot_outlet_rows
        where ($1 = '' or id > $1)
        order by id
        limit $2`,
      [lastId, batchSize],
    );
    if (!rows.length) break;
    lastId = rows[rows.length - 1]!.id;

    const existing = await query<{ id: string }>(
      `select id from spreadsheet_rows where spreadsheet_id = $1 and id in (${rows.map((_, i) => `$${i + 2}`).join(',')})`,
      [COMPETITORS_SHEET_ID, ...rows.map((r) => r.id)],
    );
    const have = new Set(existing.map((e) => e.id));

    await withTransaction(async (client) => {
      for (const row of rows) {
        if (have.has(row.id)) {
          skipped += 1;
          continue;
        }
        ordBase += 1;
        const cells = cellsOf(row);
        await query(
          `insert into spreadsheet_rows (id, spreadsheet_id, row_ord, cells, row_fingerprint, updated_by, created_at)
           values ($1,$2,$3,$4,$5,$6,$7)`,
          [
            row.id,
            COMPETITORS_SHEET_ID,
            ordBase,
            JSON.stringify(cells),
            row.row_fingerprint,
            row.imported_by,
            row.imported_at,
          ],
          client,
        );

        for (const [key, raw] of Object.entries(cells)) {
          if (!INDEXED_KEYS.has(key)) continue;
          const col = colByKey.get(key);
          if (!col || !col.indexed) continue;
          let vText: string | null = null;
          let vNum: number | null = null;
          let vDate: string | null = null;
          if (col.data_type === 'number') {
            vNum = raw == null || raw === '' ? null : Number(raw);
            if (vNum != null && Number.isNaN(vNum)) vNum = null;
          } else if (col.data_type === 'date') {
            vDate = raw == null || raw === '' ? null : String(raw).slice(0, 10);
            vText = vDate;
          } else {
            vText = raw == null ? null : String(raw).slice(0, 512);
          }
          await query(
            `insert into spreadsheet_index_values (row_id, column_id, v_text, v_num, v_date)
             values ($1,$2,$3,$4,$5)
             on conflict (row_id, column_id) do update
               set v_text = excluded.v_text, v_num = excluded.v_num, v_date = excluded.v_date`,
            [row.id, col.id, vText, vNum, vDate],
            client,
          );
        }
        copied += 1;
      }
    });

    console.log(`progress copied=${copied} skipped=${skipped} lastId=${lastId}`);
  }

  const afterSheet = await queryOne<{ n: number }>(
    `select cast(count(*) as signed) as n from spreadsheet_rows where spreadsheet_id = $1`,
    [COMPETITORS_SHEET_ID],
  );
  const depotN = Number(beforeDepot?.n ?? 0);
  const sheetN = Number(afterSheet?.n ?? 0);
  console.log({ depot_rows: depotN, spreadsheet_rows: sheetN, copied, skipped });
  if (sheetN < depotN) {
    throw new Error(`Copy incomplete: spreadsheet_rows=${sheetN} < depot_outlet_rows=${depotN}`);
  }
  console.log('PASS migrate-depot-to-spreadsheet');
}

main()
  .then(() => endPool())
  .catch(async (err) => {
    console.error(err);
    await endPool();
    process.exit(1);
  });
