import { endPool, query } from '../../src/db/pool.js'

const RAW = `
BUSH BALLAD CHARDONNAY
BUSH BALLAD SHIRAZ
ELITE CABERNET SHIRAZ RED WINE
ELITE PLATINUM RED WINE
FRATELLI CABERNET SAUVIGNON
FRATELLI CLASSIC CHENIN
FRATELLI CLASSIC MERLOT
FRATELLI SHIRAZ
JACOB'S CREEK CLASSIC SHIRAZ CABERNET
JACOBS CREEK CLASSIC CHARDONNAY
JACOBS CREEK CLASSIC SHIRAZ CABERNET
KYRA PREMIUM RED WINE
MADERA NASHIK VALLEY COLLECTION RED WINE
MAJIC PORT GOLD WINE
MS SANGIOVESE CABERNET FRANC SYRAH
NO I SPARKLING
Prince Port Vintage Red Wine
SETTE
SIDUS PREMIUM PORT WINE
TILT BUBBLY ROSE
TILT RED
ZIVA RED WINE
ZIVA ROSE WINE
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
  return `e_${String(index).padStart(3, '0')}_${base}`.slice(0, 40)
}

function hexId(index: number): string {
  const hex = (0x400000 + index).toString(16).padStart(12, '0')
  return `eeeeeeee-eeee-eeee-eeee-${hex}`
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
  console.log(`Unique wine names: ${unique.length}`)

  const values = unique.map((name, i) => {
    const n = i + 1
    return `('${hexId(n)}','${escapeSql(name)}','${escapeSql(slugCode(name, n))}','E',${400 + n},true)`
  })

  await query(
    `insert into government_brands (id, name, code, category, sort_order, is_active) values ${values.join(",")} on conflict do nothing`,
  )
  await query(`update government_brands set category = 'E', is_active = true where code like 'e\\_%'`)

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
