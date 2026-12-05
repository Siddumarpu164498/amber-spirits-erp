import { endPool, query } from '../../src/db/pool.js'

const rows = await query<{ row_fingerprint: string; c: number }>(
  `select row_fingerprint, cast(count(*) as signed) as c
     from depot_outlet_rows
    where row_fingerprint is not null
    group by row_fingerprint
   having count(*) > 1
    limit 5`,
)
console.log('duplicate fingerprints:', rows)
await endPool()
