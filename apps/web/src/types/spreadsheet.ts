export interface SpreadsheetMeta {
  id: string
  name: string
  kind: string
  sort_order: number
  created_at: string
  updated_at: string
}

export interface SpreadsheetColumn {
  id: string
  spreadsheet_id: string
  col_key: string
  label: string
  data_type: string
  position: number
  width_px: number
  indexed: boolean | number
  native_field: string | null
  role: string | null
  required: boolean | number
  letter?: string
}

export interface SpreadsheetRow {
  id: string
  spreadsheet_id: string
  row_ord: number
  cells: Record<string, unknown>
  row_fingerprint: string | null
  updated_at: string
}

export interface SpreadsheetRowsResult {
  data: SpreadsheetRow[]
  pagination: {
    limit: number
    after_ord: number
    next_ord: number | null
    total: number | null
  }
  mrp_near: { target: number; min: number; max: number; pct: number } | null
}
