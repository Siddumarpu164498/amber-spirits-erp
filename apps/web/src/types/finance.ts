export type PaymentDirection = 'in' | 'out'
export type PaymentMethod = 'cash' | 'card' | 'upi' | 'bank_transfer' | 'cheque' | 'other'
export type PaymentMethodCreate = Exclude<PaymentMethod, 'cheque'>
export type PaymentStatus = 'completed' | 'void'
export type PartyType = 'customer' | 'supplier' | 'employee' | 'other'

export type ChequeDirection = 'received' | 'issued'
export type ChequeStatus = 'received' | 'deposited' | 'cleared' | 'bounced' | 'cancelled'

export type ExpenseCategory = 'rent' | 'electricity' | 'salaries' | 'transportation' | 'maintenance' | 'other'
export type ExpenseStatus = 'pending' | 'approved' | 'rejected' | 'paid'
export type IncomeStatus = 'recorded' | 'void'

export interface DateRangeInfo {
  preset?: string
  from: string
  to: string
  days?: number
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

export interface FinanceTotals {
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
}

export interface OutstandingBalances {
  receivables: number
  receivable_bills: number
  payables: number
  payable_bills: number
  cheques_received_pending: number
  cheques_received_count: number
  cheques_issued_pending: number
  cheques_issued_count: number
}

export interface FinanceSeriesPoint {
  period: string
  revenue: number
  cogs: number
  other_income: number
  expenses: number
  profit: number
  bills: number
}

export interface BranchPerformance {
  id: string
  name: string
  code: string
  status: string
  net_sales: number
  revenue: number
  cogs: number
  bills: number
  other_income: number
  expenses: number
  gross_profit: number
  net_profit: number
  purchases: number
}

export interface CategoryAmount {
  category: string
  amount: number
  count?: number
}

export interface SupplierBalance {
  id: string
  name: string
  phone: string | null
  branch_name: string | null
  balance: number
}

export interface FinanceSummary {
  range: DateRangeInfo
  bucket: 'day' | 'month'
  totals: FinanceTotals
  previous: { range: { from: string; to: string }; totals: FinanceTotals }
  outstanding: OutstandingBalances
  series: FinanceSeriesPoint[]
  branches: BranchPerformance[]
  expenses_by_category: CategoryAmount[]
  supplier_balances: SupplierBalance[]
}

export interface ProfitLossLines {
  gross_sales: number
  returns: number
  net_sales: number
  tax: number
  net_revenue: number
  cogs: number
  gross_profit: number
  other_income: number
  total_expenses: number
  net_profit: number
  gross_margin_percent: number | null
  net_margin_percent: number | null
}

export interface ProfitLossStatement {
  range: DateRangeInfo
  bucket: 'day' | 'month'
  lines: ProfitLossLines
  expenses_by_category: CategoryAmount[]
  other_income_by_category: CategoryAmount[]
  branches: BranchPerformance[]
  series: FinanceSeriesPoint[]
}

export interface OtherIncome {
  id: string
  branch_id: string
  category: string
  description: string
  amount: number
  income_date: string
  payment_method: PaymentMethod
  reference: string | null
  status: IncomeStatus
  void_reason: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  branch_name: string
  created_by_name: string | null
}

export interface OtherIncomeInput {
  branch_id: string
  category: string
  description: string
  amount: number
  income_date: string
  payment_method: PaymentMethod
  reference?: string | null
}

export interface Payment {
  id: string
  branch_id: string
  direction: PaymentDirection
  party_type: PartyType
  customer_id: string | null
  supplier_id: string | null
  employee_id: string | null
  sale_id: string | null
  purchase_id: string | null
  cheque_id: string | null
  amount: number
  method: PaymentMethod
  reference: string | null
  payment_date: string
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  status: PaymentStatus
  void_reason: string | null
  voided_by: string | null
  voided_at: string | null
  branch_name: string
  customer_name: string | null
  supplier_name: string | null
  employee_name: string | null
  invoice_number: string | null
  purchase_number: string | null
  cheque_number: string | null
  created_by_name: string | null
  receipt_number: string | null
  receipt_id: string | null
}

export interface PaymentInput {
  branch_id: string
  direction: PaymentDirection
  party_type: PartyType
  customer_id?: string | null
  supplier_id?: string | null
  employee_id?: string | null
  sale_id?: string | null
  purchase_id?: string | null
  amount: number
  method: PaymentMethodCreate
  reference?: string | null
  payment_date: string
  received_from?: string | null
  notes?: string | null
}

export interface OpenSaleDocument {
  id: string
  invoice_number: string
  sale_date: string
  net_amount: number
  paid_amount: number
  balance: number
  customer_name: string | null
  customer_id: string | null
}

export interface OpenPurchaseDocument {
  id: string
  purchase_number: string
  purchase_date: string
  total_amount: number
  paid_amount: number
  balance: number
  supplier_name: string
  supplier_id: string
}

export interface PaymentListSummary {
  total_in: number
  total_out: number
  count: number
}

export interface Cheque {
  id: string
  branch_id: string
  direction: ChequeDirection
  cheque_number: string
  bank_name: string
  amount: number
  cheque_date: string
  party_name: string
  customer_id: string | null
  supplier_id: string | null
  status: ChequeStatus
  cleared_date: string | null
  deposited_date: string | null
  bounce_reason: string | null
  notes: string | null
  sale_id: string | null
  purchase_id: string | null
  payment_id: string | null
  account_holder: string | null
  ifsc_code: string | null
  created_at: string
  updated_at: string
  account_masked: string | null
  branch_name: string
  customer_name: string | null
  supplier_name: string | null
  invoice_number: string | null
  purchase_number: string | null
  created_by_name: string | null
  document_count: number
  history?: { action: string; details: unknown; created_at: string; user_name: string | null }[]
}

export interface ChequeInput {
  branch_id: string
  direction: ChequeDirection
  cheque_number: string
  bank_name: string
  account_holder?: string | null
  account_number?: string | null
  ifsc_code?: string | null
  amount: number
  cheque_date: string
  party_name: string
  customer_id?: string | null
  supplier_id?: string | null
  sale_id?: string | null
  purchase_id?: string | null
  notes?: string | null
}

export interface ChequeStatusUpdate {
  status: Exclude<ChequeStatus, 'received'>
  date: string
  reason?: string | null
}

export interface ChequeSummaryRow {
  status: ChequeStatus
  direction: ChequeDirection
  count: number
  amount: number
}

export interface Receipt {
  id: string
  branch_id: string
  receipt_number: string
  payment_id: string | null
  amount: number
  issued_to: string | null
  issued_date: string
  image_url: string | null
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  payment_method: PaymentMethod | null
  reference: string | null
  sale_id: string | null
  branch_name: string
  branch_code: string
  branch_address: string | null
  branch_phone: string | null
  employee_name: string | null
  direction: PaymentDirection | null
  payment_status: PaymentStatus | null
  payment_date: string | null
  invoice_number: string | null
  party_name: string | null
}

export interface CompanyProfile {
  name: string | null
  legal_name: string | null
  gstin: string | null
  address: string | null
  phone: string | null
  email: string | null
}

export interface ReceiptDetail extends Receipt {
  company: CompanyProfile
}

export interface Expense {
  id: string
  branch_id: string
  category: ExpenseCategory
  description: string
  amount: number
  expense_date: string
  payment_method: PaymentMethod | null
  receipt_url: string | null
  status: ExpenseStatus
  approved_by: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  vendor: string | null
  reference: string | null
  approved_at: string | null
  rejection_reason: string | null
  branch_name: string
  created_by_name: string | null
  approved_by_name: string | null
  document_count: number
}

export interface ExpenseInput {
  branch_id: string
  category: ExpenseCategory
  description: string
  amount: number
  expense_date: string
  payment_method?: PaymentMethod | null
  vendor?: string | null
  reference?: string | null
}

export interface ExpenseDecision {
  decision: 'approve' | 'reject' | 'pay'
  reason?: string | null
  payment_method?: PaymentMethod | null
  reference?: string | null
}

export interface ExpenseListSummary {
  approved_total: number
  pending_total: number
  pending_count: number
  by_category: CategoryAmount[]
}

export interface SupplierOption {
  id: string
  name: string
  branch_id: string | null
  tax_number: string | null
  payment_terms_days: number | null
}

export interface EmployeeOption {
  id: string
  employee_code: string
  full_name: string
  branch_id: string
  designation: string | null
  user_id: string | null
  branch_name: string
}

export interface CustomerOption {
  id: string
  full_name: string
  phone: string | null
  branch_id: string | null
  /** Unpaid balance across the customer's invoices (returned by GET /customers). */
  outstanding: number
}

export const CHEQUE_TRANSITIONS: Record<ChequeStatus, ChequeStatus[]> = {
  received: ['deposited', 'cleared', 'bounced', 'cancelled'],
  deposited: ['cleared', 'bounced'],
  bounced: ['deposited', 'cancelled'],
  // The bank can still return a cleared cheque; the API voids the payment it created.
  cleared: ['bounced'],
  cancelled: [],
}

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'rent',
  'electricity',
  'salaries',
  'transportation',
  'maintenance',
  'other',
]

export const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'card', 'upi', 'bank_transfer', 'cheque', 'other']
export const PAYMENT_METHODS_CREATE: PaymentMethodCreate[] = ['cash', 'card', 'upi', 'bank_transfer', 'other']
