/** Predefined Amber Spirits catalogue brands and bottle sizes. */
export const PRODUCT_BRANDS = ['HBSW', 'AHW', 'GHB', 'HHB', 'OBPW', 'B AND G'] as const

export type ProductBrand = (typeof PRODUCT_BRANDS)[number]

export const BOTTLE_SIZES_ML = [1000, 750, 375, 180, 90] as const

export type BottleSizeMl = (typeof BOTTLE_SIZES_ML)[number]

export function isProductBrand(value: string | null | undefined): value is ProductBrand {
  return !!value && (PRODUCT_BRANDS as readonly string[]).includes(value)
}

export function isBottleSizeMl(value: number | null | undefined): value is BottleSizeMl {
  return value != null && (BOTTLE_SIZES_ML as readonly number[]).includes(value)
}

export function formatBottleSize(volumeMl: number | null | undefined) {
  if (volumeMl == null) return '—'
  return `${volumeMl} ML`
}

export function productDisplayName(brand: string, volumeMl: number) {
  return `${brand} – ${volumeMl} ML`
}

export function productSkuFor(brand: string, volumeMl: number) {
  const code = brand
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return `${code}-${volumeMl}`
}

export function stockStatusLabel(status: 'in_stock' | 'low' | 'out' | string) {
  if (status === 'in_stock') return 'In Stock'
  if (status === 'low') return 'Low Stock'
  if (status === 'out') return 'Out of Stock'
  return status
}
