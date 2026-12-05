/**
 * Remove all Competitors Offtake sheet rows; columns unchanged.
 */
import { endPool, queryOne } from '../../src/db/pool.js';
import { COMPETITORS_SHEET_ID, clearAllSheetRows } from '../../src/modules/depot-outlet/spreadsheet.service.js';

async function main() {
  const before = await queryOne<{ n: number }>(
    `select cast(count(*) as signed) as n from spreadsheet_rows where spreadsheet_id = $1`,
    [COMPETITORS_SHEET_ID],
  );
  const result = await clearAllSheetRows(COMPETITORS_SHEET_ID);
  const after = await queryOne<{ n: number }>(
    `select cast(count(*) as signed) as n from spreadsheet_rows where spreadsheet_id = $1`,
    [COMPETITORS_SHEET_ID],
  );
  const cols = await queryOne<{ n: number }>(
    `select cast(count(*) as signed) as n from spreadsheet_columns where spreadsheet_id = $1`,
    [COMPETITORS_SHEET_ID],
  );
  console.log({
    deleted: result.deleted,
    before: Number(before?.n ?? 0),
    after: Number(after?.n ?? 0),
    columns_kept: Number(cols?.n ?? 0),
  });
}

main()
  .then(() => endPool())
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });