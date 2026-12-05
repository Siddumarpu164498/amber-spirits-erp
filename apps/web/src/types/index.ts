export type RoleScope = 'company' | 'branch'

export interface Role {
  id: string
  code: string
  name: string
  scope: RoleScope
  level: number
}

export interface BranchRef {
  id: string
  name: string
  code: string
  status: BranchStatus
}

export interface SessionUser {
  id: string
  fullName: string
  email: string
  username: string
  phone: string | null
  avatarUrl: string | null
  mustChangePassword: boolean
  lastLoginAt: string | null
  role: Role
}

export interface AuthSession {
  user: SessionUser
  /** Permission codes such as `branches.view`; `*` means unrestricted (Super Admin). */
  permissions: string[]
  branches: BranchRef[]
  isCompanyWide: boolean
}

export interface Portal {
  code: string
  name: string
  description: string | null
  scope: RoleScope
}

export type BranchStatus = 'active' | 'inactive' | 'closed'
export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
export interface DayHours {
  closed: boolean
  open: string
  close: string
}
export type OperatingHours = Record<Weekday, DayHours>

export interface Branch {
  id: string
  name: string
  code: string
  address_line: string
  city: string | null
  state: string | null
  postal_code: string | null
  phone: string
  email: string | null
  license_number: string | null
  manager_user_id: string | null
  manager_name: string | null
  manager_email: string | null
  opening_date: string | null
  operating_hours: Partial<OperatingHours>
  status: BranchStatus
  employee_count: number
  user_count: number
  today_sales: number
  month_sales: number
  created_at: string
  updated_at: string
}

export type BranchInput = Pick<
  Branch,
  | 'name'
  | 'code'
  | 'address_line'
  | 'city'
  | 'state'
  | 'postal_code'
  | 'phone'
  | 'email'
  | 'license_number'
  | 'manager_user_id'
  | 'opening_date'
  | 'status'
> & { operating_hours: OperatingHours }

export interface ManagedUser {
  id: string
  full_name: string
  email: string
  username: string
  phone: string | null
  avatar_url: string | null
  is_active: boolean
  must_change_password: boolean
  last_login_at: string | null
  locked_until: string | null
  created_at: string
  role: Role
  branches: { id: string; name: string; code: string }[]
  active_sessions: number
}

export interface UserInput {
  full_name: string
  email: string
  username: string
  phone: string | null
  role_id: string
  branch_ids: string[]
  password?: string
  must_change_password?: boolean
}

export interface RoleWithPermissions extends Role {
  description: string | null
  is_system: boolean
  user_count: number
  permissions: string[]
}

export interface Permission {
  code: string
  module: string
  action: 'view' | 'create' | 'update' | 'delete'
  description: string
}

export interface SessionInfo {
  id: string
  ip_address: string | null
  user_agent: string | null
  created_at: string
  last_seen_at: string
  expires_at: string
  is_current?: boolean
}

export interface LoginHistoryEntry {
  id: number
  identifier?: string
  portal: string | null
  success: boolean
  failure_reason: string | null
  ip_address: string | null
  user_agent: string | null
  created_at: string
  user_id?: string | null
  user_name?: string | null
}

export interface ActivityEntry {
  id: number
  action: string
  entity_type: string | null
  entity_id: string | null
  details: Record<string, unknown>
  ip_address: string | null
  created_at: string
  user_id: string | null
  user_name: string | null
  branch_name: string | null
}

export interface AppNotification {
  id: string
  type: 'info' | 'success' | 'warning' | 'error'
  title: string
  message: string
  link: string | null
  is_read: boolean
  created_at: string
}

export interface Pagination {
  page: number
  pageSize: number
  total: number
}

export interface Paginated<T> {
  data: T[]
  pagination: Pagination
}

export interface DashboardSummary {
  scope: string
  generated_at: string
  branches: { total: number; active: number } | null
  sales: {
    kpis: {
      today_total: number
      today_count: number
      month_total: number
      month_count: number
      previous_month_total: number
    }
    trend: { date: string; total: number; orders: number }[]
    by_branch: { id: string; name: string; code: string; total: number; orders: number }[]
    top_products: { id: string; name: string; brand: string | null; quantity: number; revenue: number }[]
    payment_methods: { method: string; total: number; count: number }[]
    recent: {
      id: string
      invoice_number: string
      sale_date: string
      total_amount: number
      payment_status: string
      payment_method: string | null
      branch_name: string
      customer_name: string | null
    }[]
  } | null
  profit: { gross_profit: number; revenue: number } | null
  expenses: { month_total: number; pending_count: number } | null
  purchases: { month_total: number; outstanding: number } | null
  inventory: {
    total_units: number
    stock_value: number
    low_stock_count: number
    low_stock_items: {
      id: string
      product_name: string
      sku: string
      branch_name: string
      quantity: number
      reorder_level: number
    }[]
  } | null
  employees: { active: number; total: number } | null
}

export interface SearchResults {
  branches: { id: string; name: string; code: string; city: string | null; status: BranchStatus }[]
  users: { id: string; full_name: string; email: string; role_name: string }[]
  products: { id: string; name: string; sku: string; brand: string | null }[]
}
