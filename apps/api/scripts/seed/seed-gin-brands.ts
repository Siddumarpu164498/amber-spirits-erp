import { endPool, query } from '../../src/db/pool.js'

const RAW = `
BEEFEATER LONDON DRY GIN
BOMBAY SAPPHIRE LONDON DRY GIN
HENDRICKS GIN
Jaisalmer Craft Indian GIN
MCDOWELL'S PREMIUM DRY GIN
MONKEY 47 SCHWARZWALD DRY GIN
SEAGRAM'S XCLAMATION RESERVE GIN
TANQUERAY LONDON DRY GIN
`
  .trim()
  .split(/\n/)
  .map((s) => s.trim())
  .filter(Boolean)

function slugCode(name: string, index: number): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 28)
  return `g_${String(index).padStart(3, '0')}_${base}`.slice(0, 40)
}

function hexId(index: number): string {
  const hex = (0x300000 + index).toString(16).padStart(12, '0')
  return `bbbbbbbb-bbbb-bbbb-bbbb-${hex}`
}

function escapeSql(value: string): string {
  return value.replace(/'/g, "''")
}

async function main() {
  const seen = new Map<string, string>()
  for (const name of RAW) {
    const key = name.toLowerCase()
    if (!seen.has(key)) seen.set(key, name)
  }
  const unique = [...seen.values()]
  console.log(`Unique gin names: ${unique.length}`)

  const values = unique.map((name, i) => {
    const n = i + 1
    return `('${hexId(n)}','${escapeSql(name)}','${escapeSql(slugCode(name, n))}','G',${300 + n},true)`
  })

  await query(
    `insert into government_brands (id, name, code, category, sort_order, is_active) values ${values.join(",")} on conflict do nothing`,
  )
  await query(`update government_brands set category = 'G', is_active = true where code like 'g\\_%'`)

  const counts = await query<{ c: string; n: number }>(
    `select category as c, count(*) as n from government_brands where is_active = true group by category order by category`,
  )
  console.log('Category counts:', counts)
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => endPool())
