import { endPool, query } from '../../src/db/pool.js'

const RAW = `
ABSOLUT CITRON
ABSOLUT LIME
ABSOLUT RASPBERRI
ABSOLUT VODKA
FEINN VODKA
GRAYSON'S KINGS WELL CRYSTAL VODKA
GRAYSON'S KINGSWELL MANGO CHILLI FLAVORED VODKA
GRAYSON'S KINGSWELL ORANGE FLAVORED VODKA
GREY GOOSE VODKA
KETEL ONE VODKA
M2 MAGIC MOMENTS VERVE CRANBERRY TEASE PREMIUM FLAVOURED VODKA
M2 MAGIC MOMENTS VERVE LEMON LUSH PREMIUM FLAVOURED VODKA
MAGIC MOMENTS JAMUN SPICYMINT VIVID FLAVOURED VODKA
MAGIC MOMENTS REMIX GREEN APPLE PREMIUM FLAVOURED VODKA
MAGIC MOMENTS REMIX ORANGE PREMIUM FLAVOURED VODKA
MAGIC MOMENTS REMIX PREMIUM FLAVOURED VODKA GREEN APPLE
MCDOWELL'S PREMIUM VODKA
SEAGRAM'S XCLAMATION RESERVE VODKA
SMIRNOFF GREEN APPLE TWIST VODKA
SMIRNOFF MINTY JAMUN TRIPLE DISTILLED FLAVOURED VODKA
SMIRNOFF MIRCHI MANGO TRIPLE DISTILLED FLAVOURED VODKA
SMIRNOFF ORANGE TWIST VODKA
SMIRNOFF TRIPLE DISTILLED VODKA
TITO'S HANDMADE VODKA GLUTEN FREE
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
  return `v_${String(index).padStart(3, '0')}_${base}`.slice(0, 40)
}

function hexId(index: number): string {
  // Avoid collision with whisky ids (0x100000+); use 0x200000+
  const hex = (0x200000 + index).toString(16).padStart(12, '0')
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
  console.log(`Unique vodka names: ${unique.length}`)

  const values = unique.map((name, i) => {
    const n = i + 1
    return `('${hexId(n)}','${escapeSql(name)}','${escapeSql(slugCode(name, n))}','V',${200 + n},true)`
  })

  const chunkSize = 40
  for (let i = 0; i < values.length; i += chunkSize) {
    const chunk = values.slice(i, i + chunkSize)
    await query(
      `insert into government_brands (id, name, code, category, sort_order, is_active) values ${chunk.join(",")} on conflict do nothing`,
    )
  }

  await query(`update government_brands set category = 'V', is_active = true where code like 'v\\_%'`)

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
