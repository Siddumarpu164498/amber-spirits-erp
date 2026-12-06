export interface SalesTargetDepot {
  id: string
  region_id: string
  name: string
  code: string
}

export interface SalesTargetRegion {
  id: string
  code: string
  name: string
  depots: SalesTargetDepot[]
}

export interface SalesTargetBrand {
  id: string
  name: string
  code: string
  category: string
}

export interface SalesPerson {
  id: string
  full_name: string
  role_code: string
  role_name: string
}

export interface SalesTargetsMeta {
  regions: SalesTargetRegion[]
  brands: SalesTargetBrand[]
  people: SalesPerson[]
}

export interface DepotSalesTarget {
  id: string
  period_year: number
  period_month: number
  user_id: string | null
  depot_id: string
  brand_id: string | null
  target_cases: number
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  depot_name: string
  depot_code: string
  region_id: string
  region_name: string
  brand_name: string | null
  user_name: string | null
  created_by_name: string | null
}

export interface DepotSalesTargetInput {
  period_year: number
  period_month: number
  depot_id: string
  user_id: string | null
  brand_id: string | null
  target_cases: number
  notes: string | null
}

export interface TargetListResponse {
  data: DepotSalesTarget[]
  pagination: { page: number; pageSize: number; total: number }
  summary: { count: number; target_cases: number } | null
}

export type AchievementBasis = 'latest' | 'sum'

export interface AchievementTargetRow {
  id: string
  period_year: number
  period_month: number
  user_id: string | null
  user_name: string | null
  depot_id: string
  depot_name: string
  region_id: string
  region_name: string
  brand_id: string | null
  brand_name: string | null
  target_cases: number
  actual_cases: number
  achievement_pct: number
  gap_cases: number
  notes: string | null
}

export interface AchievementDepotRow {
  depot_id: string
  depot_name: string
  region_name: string
  target_cases: number
  actual_cases: number
  achievement_pct: number
  targets: number
}

export interface Achievement {
  year: number
  month: number
  basis: AchievementBasis
  reports: { period_day: number; period_label: string }[]
  as_of: string | null
  summary: {
    target_cases: number
    actual_cases: number
    achievement_pct: number
    depots: number
    depots_below_80: number
  }
  depots: AchievementDepotRow[]
  targets: AchievementTargetRow[]
}

export const VISIT_STATUSES = ['planned', 'visited', 'missed', 'cancelled'] as const
export type VisitStatus = (typeof VISIT_STATUSES)[number]

export interface BeatVisit {
  id: string
  user_id: string
  depot_id: string
  outlet_name: string | null
  planned_date: string
  status: VisitStatus
  visited_at: string | null
  outcome: string | null
  follow_up_date: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  user_name: string
  depot_name: string
  region_name: string
  created_by_name: string | null
}

export interface BeatVisitInput {
  user_id?: string | null
  depot_id: string
  outlet_name: string | null
  planned_date: string
  follow_up_date?: string | null
}

export interface BeatVisitPatch extends Partial<BeatVisitInput> {
  status?: 'planned' | 'missed' | 'cancelled'
  outcome?: string | null
}

export interface VisitListResponse {
  data: BeatVisit[]
  pagination: { page: number; pageSize: number; total: number }
  summary: Record<VisitStatus, number>
  scope: 'all' | 'own'
}
