import { queryOne } from '../src/db/pool.js';

const row = await queryOne<{ id: string }>(
  `insert into branches (code, name, address_line, phone, status)
   select 'HQ', 'Head Office', 'Head Office', '0000000000', 'active'
   where not exists (select 1 from branches where upper(code) = 'HQ')
   returning id`,
);

console.log(row ? `Created HQ branch (${row.id})` : 'HQ branch already exists');