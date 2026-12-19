export type StockStatus = 'in_stock' | 'low' | 'out'

export type AdjustmentType = 'opening' | 'adjustment' | 'damage' | 'expiry'

export type TransferStatus = 'pending' | 'approved' | 'dispatched' | 'completed' | 'cancelled'

export type MovementType =
  | 'opening'
  | 'purchase'
  | 'sale'
  | 'sale_return'
  | 'sale_void'
  | 'purchase_return'
  | 'adjustment'
  | 'damage'
  | 'expiry'
  | 'transfer_in'
  | 'transfer_out'
  | 'import'

export type AlertStatus = 'open' | 'acknowledged' | 'resolved'

export type AlertType = 'low_stock' | 'out_of_stock'

export type AuditStatus = 'draft' | 'in_progress' | 'completed' | 'cancelled'

export interface InventoryItem {
  id: string
  branch_id: string
  product_id: string
  quantity: number
  reorder_level: number
  shelf_location: string | null
  is_active: boolean
  updated_at: string
  product_name: string
  sku: string
  barcode: string | null
  brand: string | null
  volume_ml: number | null
  cost_price: number | null
  selling_price: number
  product_active: boolean
  category_name: string | null
  branch_name: string
  branch_code: string
  cost_value: number | null
  retail_value: number
  stock_status: StockStatus
  opening: number
  received: number
  sold: number
  damaged: number
  expired: number
  adjusted: number
  transferred: number
  last_movement_at: string | null
}

export interface InventoryListParams {
  page?: number
  pageSize?: number
  branch_id?: string
  search?: string
  status?: StockStatus
  category_id?: string
  product_id?: string
  supplier_id?: string
  brand?: string
  volume_ml?: number
}

export interface InventorySummaryTotals {
  items: number
  products: number
  units: number
  cost_value: number | null
  retail_value: number
  out_of_stock: number
  low_stock: number
}

export interface InventorySummaryCategory {
  category: string
  units: number
  cost_value: number | null
  retail_value: number
}

export interface InventorySummaryBranch {
  id: string
  name: string
  code: string
  units: number
  cost_value: number | null
  retail_value: number
  low_or_out: number
}

export interface InventorySummary {
  totals: InventorySummaryTotals
  by_category: InventorySummaryCategory[]
  by_branch: InventorySummaryBranch[]
}

export interface StockMovement {
  id: number
  branch_id: string
  product_id: string
  movement_type: MovementType | string
  quantity_change: number
  balance_after: number
  reference_type: string | null
  reference_id: string | null
  notes: string | null
  created_by: string | null
  created_at: string
  unit_cost: number | null
  product_name: string
  sku: string
  branch_name: string
  user_name: string | null
}

export interface MovementListParams {
  page?: number
  pageSize?: number
  branch_id?: string
  product_id?: string
  type?: string
  search?: string
  range?: string
  from?: string
  to?: string
}

export interface AdjustmentInput {
  branch_id: string
  product_id: string
  type: AdjustmentType
  quantity: number
  notes?: string | null
}

export interface StockChangeResult {
  branchId: string
  productId: string
  productName: string
  before: number
  after: number
  reorderLevel: number
}

export interface InventorySettingsInput {
  reorder_level: number
  shelf_location?: string | null
}

export interface TransferItem {
  id: string
  product_id: string
  quantity: number
  product_name: string
  sku: string
  volume_ml: number | null
  source_stock: number
}

export interface Transfer {
  id: string
  transfer_number: string
  from_branch_id: string
  to_branch_id: string
  status: TransferStatus
  notes: string | null
  requested_by: string | null
  confirmed_by: string | null
  confirmed_at: string | null
  cancelled_by: string | null
  cancelled_at: string | null
  cancel_reason: string | null
  approved_by: string | null
  approved_at: string | null
  dispatched_by: string | null
  dispatched_at: string | null
  created_at: string
  updated_at: string
  from_branch_name: string
  from_branch_code: string
  to_branch_name: string
  to_branch_code: string
  requested_by_name: string | null
  confirmed_by_name: string | null
  approved_by_name: string | null
  dispatched_by_name: string | null
  item_count: number
  total_quantity: number
  items?: TransferItem[]
}

export interface TransferInput {
  from_branch_id: string
  to_branch_id: string
  notes?: string | null
  items: { product_id: string; quantity: number }[]
}

export interface TransferListParams {
  page?: number
  pageSize?: number
  branch_id?: string
  status?: TransferStatus
  search?: string
}

export interface TransferDestination {
  id: string
  name: string
  code: string
}

export interface SupplierStockRow {
  supplier_id: string
  supplier_name: string
  product_id: string
  product_name: string
  sku: string
  received_quantity: number
  received_value: number | null
  last_received: string | null
  current_stock: number
}

export interface StockAlert {
  id: string
  branch_id: string
  product_id: string
  alert_type: AlertType | string
  quantity: number
  reorder_level: number
  status: AlertStatus
  acknowledged_by: string | null
  resolved_at: string | null
  created_at: string
  product_name: string
  sku: string
  barcode: string | null
  branch_name: string
  branch_code: string
  acknowledged_by_name: string | null
}

export interface AlertListParams {
  page?: number
  pageSize?: number
  branch_id?: string
  status?: AlertStatus
}

export interface StockAuditItem {
  id: string
  audit_id: string
  product_id: string
  system_quantity: number
  counted_quantity: number | null
  variance: number | null
  notes: string | null
  product_name: string
  sku: string
  barcode: string | null
  volume_ml: number | null
}

export interface StockAudit {
  id: string
  audit_number: string
  branch_id: string
  status: AuditStatus
  started_at: string | null
  completed_at: string | null
  notes: string | null
  created_by: string | null
  counted_by: string | null
  reviewed_by: string | null
  created_at: string
  branch_name: string
  branch_code: string
  created_by_name: string | null
  counted_by_name: string | null
  reviewed_by_name: string | null
  item_count: number
  counted_count: number
  items?: StockAuditItem[]
}

export interface AuditListParams {
  page?: number
  pageSize?: number
  branch_id?: string
  status?: AuditStatus
  search?: string
}

export interface AuditCreateInput {
  branch_id: string
  notes?: string | null
  seed_inventory?: boolean
}

export interface AuditItemsInput {
  items: {
    product_id: string
    counted_quantity?: number | null
    notes?: string | null
    system_quantity?: number
  }[]
}

export interface OpeningClosingRow {
  product_id: string
  product_name: string
  sku: string
  barcode: string | null
  opening: number
  inward: number
  outward: number
  closing: number
}

export interface OpeningClosingReport {
  data: OpeningClosingRow[]
  meta: { branch_id: string; from: string; to: string }
}

export interface OpeningClosingParams {
  branch_id: string
  from?: string
  to?: string
  range?: string
}

export interface BarcodeRow {
  product_id: string
  product_name: string
  sku: string
  barcode: string | null
  brand: string | null
  volume_ml: number | null
  branch_id: string
  quantity: number
  branch_name: string
  branch_code: string
}

export interface BarcodeListParams {
  page?: number
  pageSize?: number
  branch_id?: string
  search?: string
}

export interface BarcodeUpdateResult {
  id: string
  name: string
  sku: string
  barcode: string | null
}
