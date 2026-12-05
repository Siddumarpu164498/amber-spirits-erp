export type UnitsSizeCode = 'Q' | 'P' | 'N' | 'D'

export interface UnitsBranch {
  id: string
  name: string
  code: string
  sort_order: number
}

export interface UnitsBrand {
  id: string
  name: string
  short_code: string
  sort_order: number
}

export interface UnitsSize {
  code: UnitsSizeCode
  name: string
  volume_ml: number
  sort_order: number
}

export interface UnitsMeta {
  branches: UnitsBranch[]
  brands: UnitsBrand[]
  sizes: UnitsSize[]
}

export interface UnitsEntry {
  brand_id: string
  size_code: UnitsSizeCode
  ob_cases: number
  day_production: number
  day_dispatches: number
}

export interface UnitsSheet {
  branch: UnitsBranch
  report_date: string
  report_id: string | null
  notes: string | null
  updated_at: string | null
  entries: UnitsEntry[]
}

export interface UnitsSheetSave {
  branch_id: string
  report_date: string
  notes?: string | null
  entries: UnitsEntry[]
}
