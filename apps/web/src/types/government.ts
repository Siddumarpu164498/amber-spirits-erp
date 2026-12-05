export interface GovernmentRegion {
  id: string
  code: string
  name: string
  sort_order: number
}

export interface GovernmentDepot {
  id: string
  region_id: string
  region_code: string
  region_name: string
  name: string
  code: string
  sort_order: number
  is_active: boolean
}

export type GovernmentBrandCategory =
  | 'W'
  | 'Y'
  | 'G'
  | 'E'
  | 'V'
  | 'R'
  | 'B'
  | 'M'
  | 'L'
  | 'T'

export interface GovernmentBrand {
  id: string
  name: string
  code: string
  category: GovernmentBrandCategory
  sort_order: number
}

export interface GovernmentCategory {
  code: GovernmentBrandCategory
  name: string
}

export interface GovernmentMeta {
  regions: GovernmentRegion[]
  depots: GovernmentDepot[]
  brands: GovernmentBrand[]
  categories: GovernmentCategory[]
}

export interface GovernmentEntry {
  depot_id: string
  brand_id: string
  quantity: number
  market_share_pct: number
}

export interface GovernmentSheet {
  year: number
  month: number
  day: number
  period_label: string
  notes: string | null
  report_id: string | null
  created_by?: string | null
  updated_by?: string | null
  updated_at: string | null
  entries: GovernmentEntry[]
}

export interface GovernmentPeriod {
  report_id: string
  year: number
  month: number
  day: number
  period_label: string
  notes: string | null
  entry_count: number
  updated_at: string
  created_by: string | null
  updated_by: string | null
}

export interface GovernmentSheetSave {
  year: number
  month: number
  day: number
  notes?: string | null
  entries: GovernmentEntry[]
}
