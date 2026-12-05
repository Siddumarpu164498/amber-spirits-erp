export interface FinanceRule {
  rule_key: string
  label: string
  value_json: { mode?: string; enabled?: boolean; warning?: string; [key: string]: unknown }
  description: string | null
  confirmed_at: string | null
  confirmed_by: string | null
}

export interface MaterialCategory {
  id: string
  code: string
  name: string
  sort_order: number
}

export interface MaterialStockPeriod {
  id: string
  unit_id: string | null
  branch_id: string | null
  brand_section: string | null
  period_start: string | null
  period_end: string
  statement_label: string | null
  status: string
  unit_name?: string | null
  branch_name?: string | null
  created_at: string
}

export interface MaterialStockLine {
  id: string
  period_id: string
  material_name: string
  category_id: string | null
  brand: string | null
  bottle_size_ml: number | null
  uom: string
  opening_stock: number | null
  received_qty: number | null
  total_qty: number | null
  production_qty: number | null
  consumed_qty: number | null
  transfer_qty: number | null
  wastage_qty: number | null
  wastage_pct: number | null
  closing_stock: number | null
  rate: number | null
  basic_amount: number | null
  gst_pct: number | null
  gst_amount: number | null
  freight_amount: number | null
  total_amount: number | null
  calc_warnings: string[] | null
  row_ord?: number | null
  period_status?: string
}

export interface CostSheet {
  id: string
  cost_sheet_number: string | null
  brand: string
  product_name: string
  mrp: number | null
  bottle_type: string | null
  effective_date: string | null
  status: string
  version_no: number
  created_at: string
  approved_at: string | null
}

export interface CostSheetSize {
  id: string
  cost_sheet_id?: string
  size_code: string
  size_label: string
  sort_order: number
}

export interface CostSheetLine {
  id: string
  size_id: string
  section: string
  line_key: string | null
  material_name: string
  qty: number | null
  rate: number | null
  value_entered: number | null
  value_computed: number | null
  formula_status: string | null
  sort_order: number
}

export interface CostSheetDetail {
  sheet: CostSheet
  sizes: CostSheetSize[]
  lines: CostSheetLine[]
}