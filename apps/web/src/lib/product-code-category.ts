/** Beverage type letter at position 5 (1-based) in product code. */
export const PRODUCT_CODE_CATEGORIES = [
  { code: 'w', label: 'Whisky' },
  { code: 'y', label: 'Brandy' },
  { code: 'v', label: 'Vodka' },
  { code: 'g', label: 'Gin' },
  { code: 'e', label: 'Wine' },
  { code: 'r', label: 'Rum' },
  { code: 'b', label: 'Beer' },
  { code: 'm', label: 'Breezer' },
  { code: 'l', label: 'Liquor' },
  { code: 't', label: 'Tequila' },
] as const

const LABEL_BY_CODE = new Map<string, string>(PRODUCT_CODE_CATEGORIES.map((c) => [c.code, c.label]))

export function productCodeCategoryLetter(productCode: unknown): string | null {
  const s = String(productCode ?? '').trim()
  if (s.length < 5) return null
  const letter = s.charAt(4).toLowerCase()
  return letter
}

export function productCodeCategoryLabel(productCode: unknown): string | null {
  const letter = productCodeCategoryLetter(productCode)
  if (!letter) return null
  return LABEL_BY_CODE.get(letter) ?? letter.toUpperCase()
}

export function formatCategoryOption(code: string, label: string) {
  return `${code.toLowerCase()} – ${label}`
}

export function parseCategoryFilter(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[,|\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((c) => c.length === 1),
    ),
  ]
}