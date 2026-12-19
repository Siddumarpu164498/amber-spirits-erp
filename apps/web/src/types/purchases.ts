export type PurchaseStatus = 'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled'
export type PurchasePaymentStatus = 'paid' | 'partial' | 'unpaid'
export type ReceiptStatus = 'pending' | 'verified' | 'rejected'
export type PaymentMethod = 'cash' | 'card' | 'upi' | 'bank_transfer' | 'other'

export interface PurchaseLineInput {
  product_id: string
  quantity: number
  unit_cost: number
  tax_rate: number
  discount_amount: number
}

export interface PurchaseInput {
  branch_id: string
  supplier_id: string
  supplier_invoice?: string | null
  purchase_date: string
  expected_date?: string | null
  discount_amount?: number
  notes?: string | null
  status?: 'draft' | 'ordered'
  items: PurchaseLineInput[]
}

export interface PurchaseListItem {
  id: string
  branch_id: string
  supplier_id: string
  purchase_number: string
  supplier_invoice: string | null
  purchase_date: string
  expected_date: string | null
  subtotal: number
  discount_amount: number
  tax_amount: number
  total_amount: number
  paid_amount: number
  payment_status: PurchasePaymentStatus
  status: PurchaseStatus
  notes: string | null
  cancelled_reason: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  branch_name: string
  branch_code: string
  supplier_name: string
  created_by_name: string | null
  /** Value of verified (received) goods; only this is payable. */
  received_value: number
  balance_due: number
  item_count: number
  ordered_quantity: number
  received_quantity: number
  pending_receipts: number
  document_count: number
}

export interface PurchaseSummary {
  pending_count: number
  received_count: number
  total_value: number
  outstanding: number
  awaiting_verification: number
}

export interface PurchaseItem {
  id: string
  purchase_id: string
  product_id: string
  quantity: number
  unit_cost: number
  discount_amount: number
  tax_amount: number
  tax_rate: number
  line_total: number
  received_quantity: number
  pending_quantity: number
  product_name: string
  sku: string
  volume_ml: number | null
  created_at: string
  updated_at: string
}

export interface PurchaseReceiptItem {
  product_name: string
  quantity: number
}

export interface PurchaseReceipt {
  id: string
  purchase_id: string
  branch_id: string
  receipt_number: string
  received_date: string
  status: ReceiptStatus
  notes: string | null
  received_by: string | null
  verified_by: string | null
  verified_at: string | null
  rejection_reason: string | null
  created_at: string
  updated_at: string
  received_by_name: string | null
  verified_by_name: string | null
  items: PurchaseReceiptItem[] | null
}

export interface PurchasePayment {
  id: string
  direction: 'in' | 'out'
  amount: number
  method: string
  reference: string | null
  payment_date: string
  status: string
}

export interface PurchaseDetail extends PurchaseListItem {
  supplier_phone: string | null
  supplier_gstin: string | null
  items: PurchaseItem[]
  receipts: PurchaseReceipt[]
  payments: PurchasePayment[]
}

export interface ReceiptInput {
  received_date: string
  notes?: string | null
  items: { purchase_item_id: string; quantity: number }[]
}

export interface SupplierPaymentInput {
  branch_id: string
  direction: 'out'
  party_type: 'supplier'
  supplier_id: string
  purchase_id: string
  amount: number
  method: PaymentMethod
  reference?: string | null
  payment_date: string
  notes?: string | null
}

export interface IssuedChequeInput {
  branch_id: string
  direction: 'issued'
  cheque_number: string
  bank_name: string
  account_holder?: string | null
  account_number?: string | null
  ifsc_code?: string | null
  amount: number
  cheque_date: string
  party_name: string
  supplier_id: string
  purchase_id: string
  notes?: string | null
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

export type SupplierStatus = 'active' | 'inactive'

export interface SupplierListItem {
  id: string
  branch_id: string | null
  name: string
  contact_person: string | null
  phone: string | null
  email: string | null
  address: string | null
  city: string | null
  state: string | null
  tax_number: string | null
  license_number: string | null
  payment_terms_days: number | null
  opening_balance: number
  notes: string | null
  status: SupplierStatus
  created_at: string
  updated_at: string
  created_by: string | null
  branch_name: string | null
  purchases_total: number
  /** Value of verified goods receipts: the balance is opening + received − paid. */
  received_total: number
  paid_total: number
  last_purchase_date: string | null
  open_orders: number
  balance: number
  product_count: number
}

export interface SupplierProduct {
  id: string
  name: string
  sku: string
  volume_ml: number | null
  cost_price: number
  listed: boolean
  last_purchased: string | null
}

export interface SupplierDetail extends SupplierListItem {
  products: SupplierProduct[]
}

export interface SupplierInput {
  branch_id: string | null
  name: string
  contact_person?: string | null
  phone?: string | null
  email?: string | null
  address?: string | null
  city?: string | null
  state?: string | null
  tax_number?: string | null
  license_number?: string | null
  payment_terms_days?: number | null
  opening_balance?: number
  notes?: string | null
  status?: SupplierStatus
}

export interface SupplierOption {
  id: string
  name: string
  branch_id: string | null
  tax_number: string | null
  payment_terms_days: number | null
}

export interface SupplierLedgerEntry {
  entry_date: string
  entry_type: 'purchase' | 'payment' | 'refund'
  reference: string
  description: string
  debit: number
  credit: number
  branch_name: string
  source_id: string
  balance: number
}

export interface SupplierLedger {
  opening_balance: number
  closing_balance: number
  entries: SupplierLedgerEntry[]
}
