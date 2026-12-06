export type BatchShift = 'morning' | 'afternoon' | 'night'
export type BatchQcStatus = 'pending' | 'passed' | 'failed' | 'on_hold'
export type BatchStatus = 'in_progress' | 'completed' | 'cancelled'

export const BATCH_SHIFTS: BatchShift[] = ['morning', 'afternoon', 'night']
export const BATCH_QC_STATUSES: BatchQcStatus[] = ['pending', 'passed', 'failed', 'on_hold']
export const BATCH_STATUSES: BatchStatus[] = ['in_progress', 'completed', 'cancelled']

export interface BatchUnit {
  id: string
  name: string
  code: string
  sort_order: number
}

export interface BatchBrand {
  id: string
  name: string
  short_code: string
  sort_order: number
}

export interface BatchSize {
  code: string
  name: string
  volume_ml: number
  sort_order: number
  default_bottles_per_case: number
}

export interface BatchMeta {
  units: BatchUnit[]
  brands: BatchBrand[]
  sizes: BatchSize[]
  /** Business-timezone today (YYYY-MM-DD); bottling dates cannot be later. */
  today: string
}

export interface BottlingBatch {
  id: string
  batch_number: string
  unit_id: string
  unit_name: string
  unit_code: string
  brand_id: string
  brand_name: string
  brand_code: string
  size_code: string
  size_name: string
  volume_ml: number
  bottling_date: string
  line_name: string | null
  shift: BatchShift | null
  blend_reference: string | null
  strength_percent: number | null
  planned_cases: number | null
  bottles_per_case: number
  cases_produced: number
  loose_bottles: number
  rejected_bottles: number
  good_bottles: number
  wastage_percent: number
  qc_status: BatchQcStatus
  qc_remarks: string | null
  qc_by: string | null
  qc_by_name: string | null
  qc_at: string | null
  status: BatchStatus
  completed_by_name: string | null
  completed_at: string | null
  cancelled_by_name: string | null
  cancelled_at: string | null
  cancel_reason: string | null
  notes: string | null
  created_by: string | null
  created_by_name: string | null
  created_at: string
  updated_at: string
}

export interface BatchInput {
  /** Blank = auto-number (BT-<unit>-<YYMM>-<seq>). */
  batch_number?: string | null
  unit_id: string
  brand_id: string
  size_code: string
  bottling_date: string
  line_name?: string | null
  shift?: BatchShift | null
  blend_reference?: string | null
  strength_percent?: number | null
  planned_cases?: number | null
  bottles_per_case: number
  cases_produced: number
  loose_bottles: number
  rejected_bottles: number
  notes?: string | null
}

export interface BatchQcInput {
  qc_status: Exclude<BatchQcStatus, 'pending'>
  qc_remarks?: string | null
}

export interface BatchListSummary {
  cases_produced: number
  rejected_bottles: number
  batches: number
}

export interface BatchSummary {
  period: { from: string; to: string }
  cases_produced: number
  batches: number
  completed: number
  avg_wastage_percent: number
  pending_qc: number
  by_unit: { unit_id: string; unit_name: string; cases_produced: number; batches: number }[]
  by_brand: { brand_id: string; brand_name: string; cases_produced: number; batches: number }[]
}
