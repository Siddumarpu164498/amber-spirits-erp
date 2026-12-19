export type SalePaymentMethod = 'cash' | 'card' | 'upi' | 'bank_transfer' | 'cheque' | 'credit'
export type SaleStatus = 'completed' | 'partially_returned' | 'returned' | 'void'
export type SalePaymentStatus = 'paid' | 'partial' | 'unpaid' | 'refunded'
export type DiscountType = 'none' | 'percent' | 'amount'
export type RefundMethod = 'cash' | 'card' | 'upi' | 'bank_transfer' | 'other'

export interface BusinessRules {
  max_discount_percent: number
  sale_void_window_hours: number | null
  return_window_days: number | null
  notify_new_sales: boolean
  receipt_footer: string | null
}

export interface CompanyProfile {
  name: string | null
  legal_name: string | null
  gstin: string | null
  address: string | null
  phone: string | null
  email: string | null
}

export interface BusinessSettings {
  rules: BusinessRules
  company: CompanyProfile
}

export interface ProductLookup {
  id: string
  name: string
  brand: string | null
  sku: string
  barcode: string | null
  volume_ml: number | null
  unit: string
  selling_price: number
  mrp: number | null
  cost_price: number
  tax_rate: number
  tax_inclusive: boolean
  image_url: string | null
  parent_id: string | null
  family_id: string
  stock_quantity: number
  reorder_level: number
  in_catalogue: boolean
}

export interface CalculatedLine {
  productId: string
  name: string
  quantity: number
  unitPrice: number
  unitCost: number
  taxRate: number
  gross: number
  discount: number
  tax: number
  lineTotal: number
}

export interface SaleTotals {
  lines: CalculatedLine[]
  subtotal: number
  discount: number
  tax: number
  total: number
  cost: number
}

export interface ChequeInput {
  cheque_number: string
  bank_name: string
  cheque_date: string
  party_name?: string | null
  account_last4?: string | null
  ifsc_code?: string | null
}

export interface CreateSaleInput {
  branch_id: string
  customer_id?: string | null
  items: { product_id: string; quantity: number }[]
  discount_type?: DiscountType
  discount_value?: number
  payment_method: SalePaymentMethod
  payment_reference?: string | null
  amount_tendered?: number
  cheque?: ChequeInput | null
  notes?: string | null
  /** One id per cart: a repeated submit returns the sale already recorded instead of billing twice. */
  client_request_id?: string
}

export interface CreateSaleResult extends SaleTotals {
  id: string
  invoice_number: string
  receipt_number: string | null
  /** True when this cart had already been recorded (double submit / retry). */
  replayed?: boolean
}

export interface SaleListItem {
  id: string
  branch_id: string
  invoice_number: string
  customer_id: string | null
  cashier_user_id: string | null
  sale_date: string
  subtotal: number
  discount_amount: number
  tax_amount: number
  total_amount: number
  paid_amount: number
  payment_status: SalePaymentStatus
  payment_method: SalePaymentMethod
  status: SaleStatus
  notes: string | null
  cost_amount: number
  refunded_amount: number
  refunded_tax: number
  void_reason: string | null
  voided_by: string | null
  voided_at: string | null
  source: string
  branch_name: string
  branch_code: string
  customer_name: string | null
  customer_phone: string | null
  cashier_name: string | null
  item_quantity: number
  items_summary: string | null
  balance_due: number
  created_at: string
  updated_at: string
}

export interface SaleSummary {
  count: number
  net_total: number
  outstanding: number
  void_count: number
}

export interface SaleItem {
  id: string
  sale_id: string
  product_id: string
  quantity: number
  unit_price: number
  unit_cost: number
  discount_amount: number
  tax_amount: number
  tax_rate: number
  line_total: number
  returned_quantity: number
  product_name: string
  sku: string
  volume_ml: number | null
  hsn_code: string | null
  returnable_quantity: number
}

export interface SalePayment {
  id: string
  direction: 'in' | 'out'
  amount: number
  method: string
  reference: string | null
  payment_date: string
  status: string
  receipt_number: string | null
  receipt_id: string | null
}

export interface SaleReturn {
  id: string
  return_number: string
  return_value: number
  refund_amount: number
  refund_method: string | null
  reason: string
  restock: boolean
  created_at: string
  created_by_name: string | null
  items: { product_name: string; quantity: number; amount: number }[] | null
}

export interface SaleCheque {
  id: string
  cheque_number: string
  bank_name: string
  cheque_date: string
  amount: number
  status: string
}

export interface SaleDetail extends SaleListItem {
  branch_address: string | null
  branch_city: string | null
  branch_phone: string | null
  branch_license: string | null
  voided_by_name: string | null
  items: SaleItem[]
  payments: SalePayment[]
  returns: SaleReturn[]
  cheques: SaleCheque[]
  company: CompanyProfile
  tax_summary: SaleTaxSummary
}

/** GST summary of a tax invoice, by rate; intra-state so tax is split equally into CGST and SGST. */
export interface SaleTaxSummaryRow {
  rate: number
  taxable: number
  cgst: number
  sgst: number
  tax: number
  total: number
}

export interface SaleTaxSummary {
  rows: SaleTaxSummaryRow[]
  taxable: number
  cgst: number
  sgst: number
  tax: number
  total: number
}

export interface CashierOption {
  id: string
  full_name: string
}

export interface RecordSalePaymentInput {
  branch_id: string
  direction: 'in'
  party_type: 'customer' | 'other'
  customer_id?: string | null
  sale_id: string
  amount: number
  method: 'cash' | 'card' | 'upi' | 'bank_transfer' | 'other'
  reference?: string | null
  payment_date: string
  received_from?: string | null
  notes?: string | null
}

export interface CreateReturnInput {
  items: { sale_item_id: string; quantity: number }[]
  reason: string
  restock?: boolean
  refund_method?: RefundMethod
}

export interface VoidSaleInput {
  reason: string
  refund_method?: RefundMethod
}
