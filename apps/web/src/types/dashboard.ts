export interface DashboardRange {
  preset: string
  from: string
  to: string
  days: number
}

export interface SalesMetrics {
  gross_sales: number
  returns: number
  net_sales: number
  tax: number
  net_revenue: number
  cogs: number
  discount: number
  bills: number
  items_sold: number
}

/** `cogs` is null for roles without finance access. */
export interface DashboardSales extends Omit<SalesMetrics, 'cogs'> {
  cogs: number | null
  avg_bill: number
  previous_net_sales: number | null
  revenue: { today: number; week: number; month: number; year: number } | null
}

export interface DashboardFinance {
  sales: SalesMetrics
  other_income: number
  total_income: number
  total_expenses: number
  pending_expenses: number
  gross_profit: number
  net_profit: number
  purchases: { amount: number; count: number }
  cash_in: number
  cash_out: number
  previous: { net_profit: number; total_expenses: number; gross_profit: number } | null
}

export interface DashboardOutstanding {
  receivables: number
  receivable_bills: number
  payables: number
  payable_bills: number
  cheques_received_pending: number
  cheques_received_count: number
  cheques_issued_pending: number
  cheques_issued_count: number
}

export interface DashboardPurchases {
  total: number
  count: number
  open_orders: number
  awaiting_verification: number
}

/** Cost, income, expense and profit fields are omitted for roles without finance access. */
export interface DashboardSeriesPoint {
  period: string
  revenue: number
  cogs?: number
  other_income?: number
  expenses?: number
  profit?: number
  bills: number
}

export interface BranchComparisonRow {
  id: string
  name: string
  code: string
  status: string
  net_sales: number
  revenue: number
  bills: number
  /** Omitted for roles without finance access. */
  cogs?: number
  other_income?: number
  expenses?: number
  gross_profit?: number
  net_profit?: number
  purchases?: number
}

export interface TopProduct {
  id: string
  name: string
  brand: string | null
  volume_ml: number | null
  quantity: number
  revenue: number
}

export interface PaymentMethodRow {
  method: string
  total: number
  count: number
}

export interface RecentSale {
  id: string
  invoice_number: string
  sale_date: string
  total_amount: number
  refunded_amount: number
  status: string
  payment_status: string
  payment_method: string | null
  branch_name: string
  customer_name: string | null
  cashier_name: string | null
}

export interface RecentPayment {
  id: string
  direction: string
  amount: number
  method: string
  payment_date: string
  status: string
  party_type: string | null
  branch_name: string
  party_name: string | null
  receipt_number: string | null
}

export interface LowStockItem {
  id: string
  product_id: string
  product_name: string
  sku: string
  volume_ml: number | null
  branch_name: string
  quantity: number
  reorder_level: number
}

export interface DashboardInventory {
  total_units: number
  /** Value at cost; null for roles without finance or purchasing access. */
  stock_value: number | null
  retail_value: number
  out_of_stock_count: number
  low_stock_count: number
  products_in_stock: number
  low_stock_items: LowStockItem[]
}

export interface DashboardEmployees {
  active: number
  on_leave: number
  total: number
  present_today: number
  pending_leaves: number
}

export interface DashboardVehicles {
  total: number
  by_status: Record<string, number>
}

export interface DashboardActivity {
  id: string
  action: string
  entity_type: string
  entity_id: string | null
  details: unknown
  created_at: string
  user_name: string | null
  branch_name: string | null
}

export interface DashboardSummary {
  scope: string
  generated_at: string
  range: DashboardRange
  previous: { from: string; to: string }
  bucket: 'day' | 'month'
  branches: { total: number; active: number } | null
  sales: DashboardSales | null
  finance: DashboardFinance | null
  outstanding: DashboardOutstanding | null
  purchases: DashboardPurchases | null
  series: DashboardSeriesPoint[] | null
  branch_comparison: BranchComparisonRow[] | null
  top_products: TopProduct[] | null
  payment_methods: PaymentMethodRow[] | null
  recent_sales: RecentSale[] | null
  recent_payments: RecentPayment[] | null
  inventory: DashboardInventory | null
  products: { total: number; active: number } | null
  employees: DashboardEmployees | null
  vehicles: DashboardVehicles | null
  activities: DashboardActivity[] | null
}
