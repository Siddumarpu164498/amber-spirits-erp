export type DispatchStatus = 'draft' | 'dispatched' | 'delivered' | 'rejected' | 'cancelled'

export const DISPATCH_STATUSES: DispatchStatus[] = ['draft', 'dispatched', 'delivered', 'rejected', 'cancelled']

export const DISPATCH_STATUS_LABELS: Record<DispatchStatus, string> = {
  draft: 'Draft',
  dispatched: 'In transit',
  delivered: 'Delivered',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
}

export interface DepotOption {
  id: string
  name: string
  code: string
}

export interface DepotRegion {
  id: string
  name: string
  code: string
  depots: DepotOption[]
}

export interface DispatchBrand {
  id: string
  name: string
  code: string
  category: string
}

export interface DispatchSize {
  code: string
  name: string
  volume_ml: number
  bottles_per_case: number
}

export interface DispatchVehicle {
  id: string
  registration_number: string
  vehicle_type: string
  branch_id: string
  status: string
}

export interface DepotSupplyMeta {
  regions: DepotRegion[]
  brands: DispatchBrand[]
  sizes: DispatchSize[]
  branches: { id: string; name: string; code: string }[]
  vehicles: DispatchVehicle[]
  today: string
}

export interface DepotDispatch {
  id: string
  dispatch_number: string
  branch_id: string
  branch_name: string
  branch_code: string
  depot_id: string
  depot_name: string
  depot_code: string
  region_id: string
  region_name: string
  indent_number: string | null
  indent_date: string | null
  transport_permit_number: string | null
  permit_valid_until: string | null
  vehicle_id: string | null
  vehicle_number: string | null
  fleet_vehicle_number: string | null
  driver_name: string | null
  driver_phone: string | null
  dispatch_date: string | null
  expected_delivery_date: string | null
  delivered_on: string | null
  received_by: string | null
  status: DispatchStatus
  total_cases: number
  item_count: number
  notes: string | null
  cancel_reason: string | null
  rejection_reason: string | null
  dispatched_by: string | null
  dispatched_by_name: string | null
  dispatched_at: string | null
  created_by: string | null
  created_by_name: string | null
  created_at: string
  updated_at: string
}

export interface DepotDispatchItem {
  id: string
  brand_id: string
  brand_name: string
  brand_code: string
  category: string
  pack_size_ml: number
  cases: number
  bottles_per_case: number
  bottles: number
  batch_number: string | null
}

export interface CompanyProfileRef {
  name: string | null
  legal_name: string | null
  gstin: string | null
  address: string | null
  phone: string | null
  email: string | null
}

export interface DepotDispatchDetail extends DepotDispatch {
  branch_address: string | null
  branch_city: string | null
  branch_state: string | null
  branch_phone: string | null
  branch_license: string | null
  items: DepotDispatchItem[]
  company?: CompanyProfileRef
}

export interface DispatchItemInput {
  brand_id: string
  pack_size_ml: number
  cases: number
  bottles_per_case?: number
  batch_number?: string | null
}

export interface DispatchHeaderInput {
  depot_id: string
  indent_number?: string | null
  indent_date?: string | null
  transport_permit_number?: string | null
  permit_valid_until?: string | null
  vehicle_id?: string | null
  vehicle_number?: string | null
  driver_name?: string | null
  driver_phone?: string | null
  dispatch_date?: string | null
  expected_delivery_date?: string | null
  notes?: string | null
}

export interface DispatchCreateInput extends DispatchHeaderInput {
  branch_id: string
  items: DispatchItemInput[]
}

export type DispatchUpdateInput = Partial<DispatchHeaderInput> & { items?: DispatchItemInput[] }

export interface DispatchTransportInput {
  transport_permit_number?: string | null
  permit_valid_until?: string | null
  vehicle_id?: string | null
  vehicle_number?: string | null
  driver_name?: string | null
  driver_phone?: string | null
  dispatch_date?: string | null
  expected_delivery_date?: string | null
}

export interface DispatchDeliverInput {
  delivered_on?: string | null
  received_by: string
  notes?: string | null
}

export interface DispatchListParams {
  page?: number
  pageSize?: number
  search?: string
  branch_id?: string
  status?: DispatchStatus
  depot_id?: string
  range?: string
  from?: string
  to?: string
}

export interface DispatchListResult {
  data: DepotDispatch[]
  pagination: { page: number; pageSize: number; total: number }
  range: { preset: string; from: string; to: string; days: number } | null
}

export interface DepotSupplySummary {
  month: { from: string; to: string }
  dispatched_cases: number
  dispatched_count: number
  in_transit_cases: number
  in_transit_count: number
  delivered_cases: number
  delivered_count: number
  rejected_cases: number
  rejected_count: number
  overdue_count: number
  status_counts: Record<DispatchStatus, number>
  by_depot: { depot_id: string; depot_name: string; region_name: string; cases: number; dispatches: number }[]
  by_brand: { brand_id: string; brand_name: string; category: string; cases: number; bottles: number }[]
}
