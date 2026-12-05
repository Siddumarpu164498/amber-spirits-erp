/** Pack / quantity codes used in product codes and size column. */
export const SIZE_PACK_OPTIONS = [
  { code: 'l', label: '100 ml', ml: 100 },
  { code: 'q', label: '750 ml', ml: 750 },
  { code: 'p', label: '375 ml', ml: 375 },
  { code: 'n', label: '180 ml', ml: 180 },
  { code: 'd', label: '90 ml', ml: 90 },
] as const

export const SIZE_PACK_FILTER_KEY = 'size_pack'

export function formatPackOption(code: string, label: string) {
  return `${code.toUpperCase()} – ${label}`
}

export function parsePackFilter(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[,|\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((c) => SIZE_PACK_OPTIONS.some((o) => o.code === c)),
    ),
  ]
}

export function packCodeFromRow(cells: Record<string, unknown>): string | null {
  const sizeRaw = String(cells.size ?? '').trim().toLowerCase()
  const codeRaw = String(cells.product_code ?? '').trim().toLowerCase()
  for (const { code, ml } of SIZE_PACK_OPTIONS) {
    if (sizeRaw === code || sizeRaw.startsWith(`${ml}`)) return code
    if (new RegExp(`(^|[^0-9])${ml}($|[^0-9])`).test(sizeRaw)) return code
  }
  if (codeRaw.length >= 2) {
    const tail = codeRaw.slice(-3)
    for (const { code } of SIZE_PACK_OPTIONS) {
      if (tail.includes(code)) return code
    }
    if (codeRaw.length >= 6) {
      const mid = codeRaw.charAt(codeRaw.length - 3)
      if (SIZE_PACK_OPTIONS.some((o) => o.code === mid)) return mid
    }
  }
  return null
}

export function packCountsFromRows(rows: { cells: Record<string, unknown> }[]) {
  const counts = new Map<string, number>()
  for (const row of rows) {
    const letter = packCodeFromRow(row.cells)
    if (!letter) continue
    counts.set(letter, (counts.get(letter) ?? 0) + 1)
  }
  return counts
}