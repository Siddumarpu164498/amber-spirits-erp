export type StockWorkingSlug = 'conti' | 'sspl' | 'ap-stock-working'
export type FieldType = 'text' | 'number' | 'integer' | 'date'
export type CellValue = string | number | null

export interface StockWorkingRecord {
  id: string
  [field: string]: unknown
  extra: Record<string, string | number> | null
  source: 'upload' | 'manual'
  source_filename: string | null
  source_sheet: string | null
  source_row: number | null
  import_id: string | null
  created_at: string
  updated_at: string
  updated_by_name: string | null
}

export interface StockWorkingSummary {
  total_records: number
  total_value: number
  all_records: number
  last_import: {
    id: string
    original_filename: string
    committed_at: string
    inserted_count: number
    updated_count: number
    uploaded_by_name: string | null
  } | null
}

export interface StockWorkingList {
  data: StockWorkingRecord[]
  pagination: { page: number; pageSize: number; total: number }
  summary: StockWorkingSummary
}

export interface StockWorkingFacets {
  parties: string[]
  brands: string[]
  sheets: string[]
  date_range: { min: string | null; max: string | null }
}

export interface StockWorkingFilters {
  search?: string
  from?: string
  to?: string
  party?: string
  brand?: string
  sheet?: string
  sort?: string
  dir?: 'asc' | 'desc'
}

export interface SaveChanges {
  upserts: { key: string; id?: string; updated_at?: string | null; values: Record<string, CellValue> }[]
  deletes: { id: string; updated_at?: string | null }[]
}

/** Excel column index (0-based) mapped to each website column; null = not mapped. */
export type ColumnMapping = Record<string, number | null>

export interface SheetHeader {
  index: number
  letter: string
  label: string
}

export interface SheetPreview {
  index: number
  name: string
  empty: boolean
  /** Excel row number (1-based) of the header row. */
  headerRow: number | null
  headers: SheetHeader[]
  mapping: ColumnMapping
  matchKind: Record<string, 'exact' | 'similar' | null>
  recognised: boolean
  dataRowCount: number
  sampleRows: CellValue[][]
  sheetDate: string | null
}

export interface DuplicateImport {
  id: string
  original_filename: string
  committed_at: string
  uploaded_by_name: string | null
}

export interface ImportPreview {
  importId: string
  filename: string
  fileSize: number
  uploadedAt: string
  sheets: SheetPreview[]
  duplicateOf: DuplicateImport | null
  existingRecords: number
}

export interface SheetSelection {
  index: number
  headerRow: number
  mapping: ColumnMapping
  sheetDate?: string | null
}

export interface RowProblem {
  sheet: string
  row: number
  messages: string[]
}

export interface SheetAnalysis {
  index: number
  name: string
  records: number
  invalid: number
  blankRows: number
  summaryRows: number
  headingRows: number
  duplicates: number
  repeatedInFile: number
  matchingExisting: number
  sample: (Record<string, CellValue> & { _row: number; _extra: Record<string, string | number> })[]
  problems: RowProblem[]
}

export interface ImportAnalysis {
  sheets: SheetAnalysis[]
  totals: {
    records: number
    invalid: number
    duplicates: number
    matchingExisting: number
    summaryRows: number
    blankRows: number
    repeatedInFile: number
  }
  existingRecords: number
}

export type ImportMode = 'append' | 'update' | 'replace'

export interface ImportResult {
  inserted: number
  updated: number
  duplicates: number
  invalid: number
  replaced: number
  filename: string
  sheets: number
}

export interface ImportHistoryRow {
  id: string
  original_filename: string
  file_size_bytes: number
  import_mode: ImportMode
  inserted_count: number
  updated_count: number
  duplicate_count: number
  invalid_count: number
  replaced_count: number
  uploaded_at: string
  committed_at: string
  uploaded_by_name: string | null
  has_file: boolean
}
