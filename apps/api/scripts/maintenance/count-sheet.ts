import { endPool, queryOne } from '../../src/db/pool.js';
import { COMPETITORS_SHEET_ID } from '../../src/modules/depot-outlet/spreadsheet.service.js';

const depot = await queryOne<{ n: number }>(`select cast(count(*) as signed) as n from depot_outlet_rows`);
const sheet = await queryOne<{ n: number }>(
  `select cast(count(*) as signed) as n from spreadsheet_rows where spreadsheet_id = $1`,
  [COMPETITORS_SHEET_ID],
);
console.log({ depot: Number(depot?.n), sheet: Number(sheet?.n), match: Number(depot?.n) === Number(sheet?.n) });
await endPool();
