export interface DepotOutletRow {
  id: string
  depot_code: string
  retailer_type: string | null
  outlet_code: string
  icdc_date: string | null
  product_code: string | null
  product_name: string | null
  brand_name: string | null
  category: string | null
  unit_per_case: number | null
  size: string | null
  cases: number
  bottles: number
  mrp: number | null
  value: number | null
  imported_at: string
  imported_by: string | null
}

export interface DepotOutletImportRow {
  depot_code: string
  retailer_type?: string | null
  outlet_code: string
  icdc_date?: string | null
  product_code?: string | null
  product_name?: string | null
  brand_name?: string | null
  category?: string | null
  unit_per_case?: number | null
  size?: string | null
  cases?: number
  bottles?: number
  mrp?: number | null
  value?: number | null
}

export interface DepotOutletListParams {
  page?: number
  pageSize?: number
  search?: string
  depot_code?: string
  retailer_type?: string
  outlet_code?: string
  product_code?: string
  product_name?: string
  brand_name?: string
  category?: string
  size?: string
  unit_per_case?: string
  cases?: string
  bottles?: string
  mrp?: string
  /** Smart nearby MRP target (e.g. 200 → ₹100–₹300). */
  mrp_near?: number
  /** Percent band around target (default 50). */
  mrp_near_pct?: number
  value?: string
  icdc_date?: string
  icdc_from?: string
  icdc_to?: string
}

export interface DepotOutletMrpNearMeta {
  target: number
  min: number
  max: number
  pct?: number
}

export interface DepotOutletListResult {
  data: DepotOutletRow[]
  pagination: { page: number; pageSize: number; total: number }
  mrp_near: DepotOutletMrpNearMeta | null
}

export type DepotOutletColumnMapping = Partial<
  Record<
    | 'depot_code'
    | 'retailer_type'
    | 'outlet_code'
    | 'icdc_date'
    | 'product_code'
    | 'product_name'
    | 'brand_name'
    | 'category'
    | 'unit_per_case'
    | 'size'
    | 'cases'
    | 'bottles'
    | 'mrp'
    | 'value',
    string | null
  >
>

export interface DepotOutletBulkField {
  key: keyof DepotOutletColumnMapping
  label: string
  required: boolean
}

export interface DepotOutletBulkPreview {
  job_id: string
  file_name: string
  file_size: number
  sheet_name: string
  sheet_names: string[]
  headers: string[]
  preview_rows: Record<string, string>[]
  suggested_mapping: DepotOutletColumnMapping
  import_mode?: 'transactional' | 'segment_matrix'
  header_row?: number
  fields: DepotOutletBulkField[]
}

export interface DepotOutletBulkProgress {
  total_records: number
  processed: number
  successful: number
  duplicates: number
  failed: number
  remaining?: number
  products_created: number
  products_skipped: number
  progress_pct: number
  status: string
  started_at?: string | null
  completed_at?: string | null
  batch_size?: number
}

export interface DepotOutletImportJob {
  id: string
  file_name: string
  status: string
  sheet_name: string | null
  error_message: string | null
  total_rows: number
  processed_rows: number
  success_rows: number
  duplicate_rows: number
  failed_rows: number
  products_created: number
  products_skipped: number
  progress: DepotOutletBulkProgress
}
