import { endPool, queryOne } from '../../src/db/pool.js';
import { COMPETITORS_SHEET_ID, listColumns, listRows, listSheets } from '../../src/modules/depot-outlet/spreadsheet.service.js';

async function main() {
  const depot = await queryOne<{ n: number }>(`select cast(count(*) as signed) as n from depot_outlet_rows`);
  const sheet = await queryOne<{ n: number }>(
    `select cast(count(*) as signed) as n from spreadsheet_rows where spreadsheet_id = $1`,
    [COMPETITORS_SHEET_ID],
  );
  console.log({ depot_outlet_rows: Number(depot?.n), spreadsheet_rows: Number(sheet?.n) });
  if (Number(sheet?.n) < Number(depot?.n)) throw new Error('spreadsheet_rows behind depot_outlet_rows');

  const sheets = await listSheets();
  console.log(
    'sheets',
    sheets.map((s) => s.name),
  );
  const cols = await listColumns(COMPETITORS_SHEET_ID);
  console.log(
    'columns',
    cols.map((c) => `${c.letter}:${c.col_key}`),
  );

  const page = await listRows({
    spreadsheetId: COMPETITORS_SHEET_ID,
    limit: 5,
    mrpNear: 200,
    mrpNearPct: 50,
  });
  console.log('mrp_near meta', page.mrp_near);
  console.log(
    'sample',
    page.data.map((r) => ({ ord: r.row_ord, name: r.cells.product_name, mrp: r.cells.mrp })),
  );
  console.log('total filtered', page.pagination.total);
  console.log('PASS smoke-spreadsheet');
}

main()
  .then(() => endPool())
  .catch(async (err) => {
    console.error(err);
    await endPool();
    process.exit(1);
  });
