export type ImportType =
  | 'sales' | 'stock' | 'purchases' | 'expenses' | 'attendance' | 'payments' | 'suppliers'
  | 'products' | 'customers' | 'employees' | 'cheques' | 'vehicles' | 'fuel_logs' | 'maintenance' | 'batches' | 'sales_targets'

export type ImportStatus =
  | 'previewed'
  | 'validated'
  | 'completed'
  | 'partially_completed'
  | 'failed'
  | 'cancelled'

export type RowStatus = 'pending' | 'valid' | 'invalid' | 'duplicate' | 'imported' | 'updated' | 'failed' | 'skipped'

export type FieldType = 'text' | 'number' | 'integer' | 'date' | 'time' | 'boolean' | 'enum' | 'money'

export interface ExcelFieldDef {
  key: string
  label: string
  type: FieldType
  required?: boolean
  aliases?: string[] | string
  options?: Record<string, string>
  min?: number
  max?: number
  maxLength?: number
  help?: string
}

export interface ExcelImportType {
  type: ImportType
  label: string
  description: string
  branch_required: boolean
  supports_update: boolean
  fields: ExcelFieldDef[]
  allowed: boolean
}

export interface ImportOptions {
  update_stock?: boolean
  receive_and_verify?: boolean
  expense_status?: 'pending' | 'approved'
  duplicate_strategy?: 'skip' | 'update'
}

export interface ExcelImportSummary {
  id: string
  branch_id: string | null
  import_type: ImportType
  file_name: string
  sheet_name: string | null
  total_rows: number
  valid_rows: number
  duplicate_rows: number
  success_rows: number
  failed_rows: number
  skipped_rows: number
  status: ImportStatus
  column_mapping: Record<string, string | null>
  options: ImportOptions | null
  created_at: string
  updated_at: string
  completed_at: string | null
  branch_name: string | null
  imported_by_name: string | null
  has_file: boolean
}

export interface PreviousImportRef {
  id: string
  created_at: string
  status: string
  file_name: string
}

export interface ExcelPreviewResult {
  id: string
  import_type: ImportType
  sheet_names: string[]
  sheet_name: string
  headers: string[]
  total_rows: number
  sample: Record<string, unknown>[]
  suggested_mapping: Record<string, string | null>
  fields: ExcelFieldDef[]
  supports_update: boolean
  previous_import: PreviousImportRef | null
}

export interface ExcelValidateResult {
  id: string
  total_rows: number
  valid: number
  invalid: number
  duplicate: number
  supports_update: boolean
}

export interface ExcelImportDetail extends ExcelImportSummary {
  imported_by?: string | null
  row_counts: { status: string; count: number }[]
  headers: string[]
  fields: ExcelFieldDef[]
  supports_update: boolean
}

export interface ExcelImportRow {
  row_number: number
  data: Record<string, unknown>
  status: RowStatus
  errors: string[]
  entity_id: string | null
}
