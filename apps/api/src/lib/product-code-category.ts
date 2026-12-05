export const PRODUCT_CODE_CATEGORY_LETTERS = 'wyvgermblt'.split('')

export function parseProductCodeCategoryFilter(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[,|\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((c) => c.length === 1 && PRODUCT_CODE_CATEGORY_LETTERS.includes(c)),
    ),
  ]
}