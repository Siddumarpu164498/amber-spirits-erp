export type CustomerStatus = 'active' | 'inactive' | 'blocked'

export interface Customer {
  id: string
  branch_id: string
  full_name: string
  phone: string | null
  email: string | null
  address: string | null
  date_of_birth: string | null
  loyalty_points: number
  credit_limit: number
  notes: string | null
  status: CustomerStatus
  created_at: string
  updated_at: string
  branch_name: string
  sales_count: number
  total_spent: number
  outstanding: number
  last_purchase_at: string | null
}

export interface CustomerSaleSummary {
  id: string
  invoice_number: string
  sale_date: string
  total_amount: number
  refunded_amount: number
  paid_amount: number
  payment_status: string
  status: string
}

export interface CustomerDetail extends Customer {
  sales: CustomerSaleSummary[]
}

export interface CustomerInput {
  branch_id: string
  full_name: string
  phone?: string | null
  email?: string | null
  address?: string | null
  date_of_birth?: string | null
  credit_limit?: number
  notes?: string | null
  status?: CustomerStatus
}
