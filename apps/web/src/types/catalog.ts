export const PRODUCT_TYPES = [
  'wine',
  'beer',
  'spirits',
  'liqueur',
  'ready_to_drink',
  'non_alcoholic',
  'accessory',
  'other',
] as const

export type ProductType = (typeof PRODUCT_TYPES)[number]
export type ProductStatus = 'active' | 'inactive'

export interface Category {
  id: string
  name: string
  description: string | null
  parent_id: string | null
  parent_name: string | null
  is_active: boolean
  product_count: number
  active_product_count: number
  created_at: string
  updated_at: string
}

export interface CategoryOption {
  id: string
  name: string
  is_active: boolean
}

export interface CategoryInput {
  name: string
  description?: string | null
  parent_id?: string | null
  is_active: boolean
}

export type ProductStockStatus = 'in_stock' | 'low' | 'out'

export interface Product {
  id: string
  name: string
  brand: string | null
  category_id: string | null
  category_name: string | null
  product_type: ProductType
  description: string | null
  volume_ml: number | null
  barcode: string | null
  sku: string
  cost_price: number | null
  selling_price: number
  mrp: number | null
  tax_rate: number
  tax_inclusive: boolean
  hsn_code: string | null
  alcohol_percentage: number | null
  country_of_origin: string | null
  vintage_year: number | null
  unit: string
  is_active: boolean
  image_url: string | null
  parent_id: string | null
  parent_name: string | null
  variant_count: number
  stock_quantity: number
  branch_count: number
  reorder_level: number
  stock_status: ProductStockStatus
  opening_stock: number
  received_stock: number
  sold_stock: number
  damaged_stock: number
  created_at: string
  updated_at: string
  created_by: string | null
}

export interface ProductVariant {
  id: string
  name: string
  sku: string
  barcode: string | null
  volume_ml: number | null
  selling_price: number
  mrp: number | null
  cost_price: number | null
  is_active: boolean
}

export interface ProductBranchAssignment {
  branch_id: string
  branch_name: string
  branch_code: string
  inventory_id: string | null
  quantity: number
  reorder_level: number
  is_active: boolean
  assigned: boolean
}

export interface ProductDetail extends Product {
  variants: ProductVariant[]
  branches: ProductBranchAssignment[]
}

export interface ProductInput {
  name: string
  brand?: string | null
  category_id?: string | null
  product_type: ProductType
  description?: string | null
  volume_ml?: number | null
  barcode?: string | null
  sku: string
  cost_price: number
  selling_price: number
  mrp?: number | null
  tax_rate: number
  tax_inclusive: boolean
  hsn_code?: string | null
  alcohol_percentage?: number | null
  country_of_origin?: string | null
  vintage_year?: number | null
  unit: string
  is_active: boolean
  parent_id?: string | null
  branch_ids?: string[]
  reorder_level?: number
  opening_stock?: number
}

export type ProductSortKey = 'name' | 'brand' | 'volume_ml' | 'stock' | 'selling_price' | 'sku' | 'created_at' | 'stock_status' | 'mrp'

export interface ProductListParams {
  page?: number
  pageSize?: number
  search?: string
  category_id?: string
  status?: ProductStatus
  product_type?: ProductType
  branch_id?: string
  parents_only?: 'true' | 'false'
  brand?: string
  volume_ml?: number
  stock_status?: ProductStockStatus
  mrp_min?: number
  mrp_max?: number
  sort?: ProductSortKey
  dir?: 'asc' | 'desc'
}

export interface ProductSummary {
  total_products: number
  total_brands: number
  total_stock: number
  low_stock_products: number
  out_of_stock_products: number
  catalogue_brands: string[]
  bottle_sizes_ml: number[]
}

export interface BranchAssignmentUpdate {
  branch_id: string
  is_active: boolean
  reorder_level: number
}
