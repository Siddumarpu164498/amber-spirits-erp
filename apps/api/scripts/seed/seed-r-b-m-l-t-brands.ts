import { endPool, query } from '../../src/db/pool.js'

type Cat = 'R' | 'B' | 'M' | 'L' | 'T'

const LISTS: Record<Cat, string[]> = {
  R: `
Bacardi Carta Blanca Ultra Platinum Superior White Rum
Bacardi Limon Ultra Platinum Original Citrus Rum
BACARDI MANGO CHILLI ULTRA PLATINUM ORIGINAL MANGO CHILLI RUM
BLACK BY BACARDI ORIGINAL PREMIUM CRAFTED RUM
HERCULES BIANCO SUPERIOR WHITE RUM
HERCULES XXX RUM
MANJEERA BLACK EXTRA PREMIUM XXX RUM
MCDOWELL'S NO 1 CELEBRATION PREMIUM XXX RUM
MCDOWELL'S PREMIUM CITRON RUM
MCDOWELL'S PREMIUM DARK RUM
OLD MONK EXTRA SPECIAL XXX RARE RUM
OLD MONK LEMON RUM
SEAGRAM'S XCLAMATION RESERVE RUM
`
    .trim()
    .split(/\n/)
    .map((s) => s.trim())
    .filter(Boolean),
  B: `
BLOCK BUSTER ULTRA STRONG BEER
British Empire Grand Premium Strong Beer
BUDWEISER MAGNUM BEER
BUDWEISER PREMIUM KING OF BEERS
CORONA EXTRA PREMIUM MILD BEER
FLYING MONKEY ULTRA CLASSIC STRONG BEER
FOSTER'S COPPER GOLD STRONG BEER
HEINEKEN LAGER BEER 100% MALT
HEINEKEN ORIGINAL LAGER BEER PREMIUM MALT
HOEGAARDEN BELGIAN WITBIER
KALYANI BLACK LABEL STRONG BEER
KARJURA XTRA STRONG BEER
KINGFISHER PLATINUM LAGER BEER
KINGFISHER SPLENDID STRONG BEER
KINGFISHER STORM REGAL STRONG BEER
KINGFISHER ULTRA MAX PREMIUM FINE STRONG BEER
KINGFISHER ULTRA SUPER PREMIUM LAGER BEER
LEMOUNT PREMIUM SUPER STRONG BEER
MAHARANI BLUE LABEL SUPER STRONG PREMIUM BEER
POWER STRONG PREMIUM BEER
SIMBA MIGHTY STRONG BEER
SIMBA ROAR EXTRA STRONG BEER
SNJ 10000 Gold Strong Beer
STERREN 8 PREMIUM DELUXE STRONG BEER
STOK LAGER FINE BEER
STOK STRONG FINE BEER
STREET LIGHT PREMIUM STRONG BEER
`
    .trim()
    .split(/\n/)
    .map((s) => s.trim())
    .filter(Boolean),
  M: `
Bacardi + Platinum Cranberry
BACARDI PLATINUM + CRANBERRY
BACARDI PLATINUM + ORANGE
Breezer Platinum Crisp Watermelon Mint
Breezer Platinum Delicious Blackberry Crush
Breezer Platinum Tangy Cranberry
`
    .trim()
    .split(/\n/)
    .map((s) => s.trim())
    .filter(Boolean),
  L: `
BAILEYS THE ORIGINAL IRISH CREAM LIQUEUR
CHUM CHURUM YOGURT
`
    .trim()
    .split(/\n/)
    .map((s) => s.trim())
    .filter(Boolean),
  T: `
LOCA LOKA TEQUILA BLANCO
LOCA LOKA TEQUILA REPOSADO
PATRON ANEJO TEQUILA
PATRON REPOSADO TEQUILA
PATRON SILVER TEQUILA
TEQUILA RESERVA DE DON JULIO ANEJO
TEQUILA RESERVA DE DON JULIO BLANCO
TEQUILA RESERVA DE DON JULIO REPOSADO
VILLA VERCELLI TEQUILA SILVER HECHO EN MEXICO
`
    .trim()
    .split(/\n/)
    .map((s) => s.trim())
    .filter(Boolean),
}

const ID_PREFIX: Record<Cat, string> = {
  R: 'a1a1a1a1-a1a1-a1a1-a1a1',
  B: 'a2a2a2a2-a2a2-a2a2-a2a2',
  M: 'a3a3a3a3-a3a3-a3a3-a3a3',
  L: 'a4a4a4a4-a4a4-a4a4-a4a4',
  T: 'a5a5a5a5-a5a5-a5a5-a5a5',
}

const SORT_BASE: Record<Cat, number> = {
  R: 500,
  B: 600,
  M: 700,
  L: 800,
  T: 900,
}

function uniquePreserveCase(names: string[]): string[] {
  const seen = new Map<string, string>()
  for (const name of names) {
    const key = name.toLowerCase()
    if (!seen.has(key)) seen.set(key, name)
  }
  return [...seen.values()]
}

function slugCode(category: Cat, name: string, index: number): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 28)
  return `${category.toLowerCase()}_${String(index).padStart(3, '0')}_${base}`.slice(0, 40)
}

function hexId(category: Cat, index: number): string {
  const hex = (0x100000 + index).toString(16).padStart(12, '0')
  return `${ID_PREFIX[category]}-${hex}`
}

function escapeSql(value: string): string {
  return value.replace(/'/g, "''")
}

async function seedCategory(category: Cat) {
  const unique = uniquePreserveCase(LISTS[category])
  console.log(`${category}: ${unique.length} unique names`)

  const values = unique.map((name, i) => {
    const n = i + 1
    return `('${hexId(category, n)}','${escapeSql(name)}','${escapeSql(slugCode(category, name, n))}','${category}',${SORT_BASE[category] + n},true)`
  })

  await query(
    `insert into government_brands (id, name, code, category, sort_order, is_active) values ${values.join(",")} on conflict do nothing`,
  )
  const letter = category.toLowerCase()
  await query(
    `update government_brands set category = '${category}', is_active = true where code like '${letter}\\_%'`,
  )
}

async function main() {
  for (const cat of Object.keys(LISTS) as Cat[]) {
    await seedCategory(cat)
  }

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
