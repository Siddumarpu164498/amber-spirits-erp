export type ContainerType = 'PET' | 'GLASS'
export type SizeCode = 'L' | 'Q' | 'P' | 'N' | 'D'
export type ComponentType = 'Flavour' | 'ENA' | 'Spirit' | 'Additive' | 'Consumable'
export type PoStatus = 'Draft' | 'Issued' | 'Received' | 'Cancelled'

export interface StockUnit {
  id: string
  branch_code: string
  unit_name: string
  sub_lease_name: string
  address: string
  phone: string | null
  gstin: string
  is_active: boolean
}

export interface StockBrand {
  id: string
  brand_code: string
  name: string
  category: string
  is_active: boolean
}

export interface StockSupplier {
  id: string
  supplier_code: string
  supplier_name: string
  address: string
  gstin: string | null
  hsn_code: string | null
  payment_terms: string
  is_active: boolean
}

export interface StocksMeta {
  units: StockUnit[]
  brands: StockBrand[]
  suppliers: StockSupplier[]
  sizes: { code: SizeCode; ml: number; per_case: number }[]
  containers: ContainerType[]
  component_types: ComponentType[]
  po_statuses: PoStatus[]
}

export interface StocksSummary {
  packaging_lines: number
  packaging_low: number
  raw_components: number
  raw_low: number
  open_pos: number
  open_po_value: number
}

export interface PackagingLine {
  id: string
  unit_id: string
  branch_code: string
  unit_name: string
  brand_id: string
  brand_code: string
  brand_name: string
  container_type: ContainerType
  size_code: SizeCode
  size_ml: number
  material_type: string
  opening_balance: number
  receipts: number
  utilised: number
  wastage: number
  bottles_per_case: number
  closing_balance: number
  is_low: boolean
}

export interface PackagingInput {
  unit_id: string
  brand_id: string
  container_type: ContainerType
  size_code: SizeCode
  material_type: string
  opening_balance: number
  receipts: number
  utilised: number
  wastage: number
}

export interface RawComponent {
  id: string
  component_code: string
  name: string
  component_type: ComponentType
  unit_measure: string
  unit_id: string | null
  branch_code: string | null
  opening_balance: number
  receipts: number
  utilised: number
  wastage: number
  reorder_level: number
  closing_balance: number
  is_low: boolean
}

export interface RawComponentInput {
  component_code: string
  name: string
  component_type: ComponentType
  unit_measure: string
  unit_id: string | null
  opening_balance: number
  reorder_level: number
}

export interface PoItem {
  id?: string
  description: string
  hsn_code: string | null
  quantity: number
  rate: number
  total_amount?: number
  /** Packaging stock line this item replenishes (auto-PO agent); booked into receipts when received. */
  packaging_id?: string | null
}

export interface PurchaseOrder {
  id: string
  po_number: string
  po_date: string
  supplier_id: string
  unit_id: string
  subject: string
  reference_no: string | null
  transport: string
  delivery_schedule: string
  payment_terms: string
  freight: string
  gst_terms: string
  delivery_at: string
  gst_rate: number
  subtotal: number
  gst_amount: number
  net_amount: number
  status: PoStatus
  auto_generated: boolean
  supplier_code: string
  supplier_name: string
  supplier_address: string
  supplier_gstin: string | null
  branch_code: string
  unit_name: string
  sub_lease_name: string
  unit_address: string
  unit_phone: string | null
  unit_gstin: string
  items: PoItem[]
}

export interface PurchaseOrderInput {
  supplier_id: string
  unit_id: string
  po_date: string
  subject: string
  reference_no: string
  transport: string
  delivery_schedule: string
  payment_terms: string
  freight: string
  gst_terms: string
  delivery_at: string
  gst_rate: number
  status: 'Draft' | 'Issued'
  items: { description: string; hsn_code: string; quantity: number; rate: number; packaging_id?: string | null }[]
}

export interface ProductionLog {
  id: string
  unit_id: string
  branch_code: string
  brand_id: string
  brand_code: string
  brand_name: string
  container_type: ContainerType
  size_code: SizeCode
  cases_produced: number
  prod_date: string
  recorded_by_name: string | null
}

export interface ProductionInput {
  unit_id: string
  brand_id: string
  container_type: ContainerType
  size_code: SizeCode
  cases_produced: number
  prod_date: string
}

export interface AgentResult {
  created_pos: { po_number: string; branch: string; items: number; net_amount: number }[]
  skipped_already_ordered: number
  /** Low-stock lines whose preferred supplier is missing or inactive (not ordered). */
  skipped_no_supplier: string[]
}

/** Auto purchase-order agent settings (GET/PUT /stocks/settings). */
export interface AutoPoSettings {
  low_stock_bottles: number
  low_stock_cases: number
  order_bottles: number
  order_cases: number
  gst_rate: number
  rates: {
    label_large: number
    label_small: number
    cap: number
    cc_box: number
    monocarton: number
    glass_bottle: number
    pet_bottle: number
  }
}
