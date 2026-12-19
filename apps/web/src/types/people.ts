/** Shared people-module types: employees, attendance, leaves, shifts, commissions. */

export type EmployeeStatus = 'active' | 'on_leave' | 'resigned' | 'terminated'

export interface Employee {
  id: string
  branch_id: string
  user_id: string | null
  employee_code: string
  full_name: string
  phone: string | null
  email: string | null
  designation: string | null
  department: string | null
  date_of_joining: string | null
  date_of_leaving: string | null
  /** Present only when the API grants salary visibility. */
  monthly_salary?: number
  address?: string | null
  emergency_contact?: string | null
  status: EmployeeStatus
  shift_id: string | null
  created_at: string
  updated_at: string
  branch_name: string
  branch_code: string
  shift_name: string | null
  shift_start: string | null
  shift_end: string | null
  username: string | null
  user_active: boolean | null
  role_name: string | null
  today_status: string | null
  today_check_in: string | null
  today_check_out: string | null
}

export interface EmployeeInput {
  branch_id: string
  employee_code: string
  full_name: string
  phone?: string | null
  email?: string | null
  designation?: string | null
  department?: string | null
  date_of_joining?: string | null
  monthly_salary: number
  address?: string | null
  emergency_contact?: string | null
  shift_id?: string | null
  user_id?: string | null
}

export interface EmployeeSummary {
  active: number
  on_leave: number
  inactive: number
  checked_in_today: number
  monthly_payroll: number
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

export interface LinkableUser {
  id: string
  full_name: string
  username: string
  role_name: string
}

export interface EmployeeActivity {
  range: { preset: string; from: string; to: string; days: number }
  linked_user: boolean
  sales: { bills: number; net_sales: number; gross_profit: number; voided: number } | null
  payments: { count: number; collected: number; paid_out: number } | null
  daily_sales: { day: string; bills: number; net_sales: number }[]
  attendance: {
    attendance_date: string
    status: string
    check_in: string | null
    check_out: string | null
    notes: string | null
    shift_name: string | null
    hours: number | null
  }[]
  attendance_summary: Record<string, number>
  leaves: LeaveRecord[]
  logins: {
    success: boolean
    failure_reason: string | null
    ip_address: string | null
    user_agent: string | null
    portal: string | null
    created_at: string
  }[]
  actions: {
    action: string
    entity_type: string
    entity_id: string | null
    details: unknown
    created_at: string
    branch_name: string | null
  }[]
}

export type AttendanceStatus = 'present' | 'absent' | 'half_day' | 'leave' | 'holiday'

export interface DailyAttendanceRow {
  employee_id: string
  employee_code: string
  full_name: string
  designation: string | null
  branch_id: string
  branch_name: string
  shift_id: string | null
  shift_name: string | null
  shift_start: string | null
  shift_end: string | null
  attendance_id: string | null
  status: AttendanceStatus | null
  check_in: string | null
  check_out: string | null
  notes: string | null
  hours: number | null
  on_leave_type: string | null
}

export interface DailyAttendance {
  date: string
  rows: DailyAttendanceRow[]
  summary: Record<string, number>
  /** 'self' when the user may only see their own attendance (no attendance.update / employees.view). */
  scope?: 'self' | 'branch'
}

export interface AttendanceRecord {
  id: string
  branch_id: string
  employee_id: string
  attendance_date: string
  check_in: string | null
  check_out: string | null
  status: AttendanceStatus
  notes: string | null
  recorded_by: string | null
  shift_id: string | null
  created_at: string
  updated_at: string
  full_name: string
  employee_code: string
  branch_name: string
  shift_name: string | null
  recorded_by_name: string | null
  hours: number | null
}

export interface MonthlyAttendanceRow {
  employee_id: string
  employee_code: string
  full_name: string
  designation: string | null
  branch_name: string
  present: number
  half_day: number
  absent: number
  leave: number
  holiday: number
  hours: number
  days: Record<string, AttendanceStatus>
}

export interface MonthlyAttendance {
  month: string
  from: string
  to: string
  days_in_month: number
  rows: MonthlyAttendanceRow[]
}

export type LeaveType = 'casual' | 'sick' | 'earned' | 'unpaid' | 'other'
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

export interface LeaveRecord {
  id: string
  branch_id: string
  employee_id: string
  leave_type: LeaveType
  start_date: string
  end_date: string
  reason: string
  status: LeaveStatus
  approved_by: string | null
  created_at: string
  updated_at: string
  decision_note: string | null
  decided_at: string | null
  requested_by: string | null
  full_name?: string
  employee_code?: string
  branch_name?: string
  decided_by_name?: string | null
  requested_by_name?: string | null
  days?: number
}

export interface LeaveInput {
  employee_id: string
  leave_type: LeaveType
  start_date: string
  end_date: string
  reason: string
}

export type ShiftType = 'morning' | 'evening' | 'night' | 'custom'

export interface Shift {
  id: string
  branch_id: string | null
  name: string
  shift_type: ShiftType
  start_time: string
  end_time: string
  is_active: boolean
  created_at: string
  updated_at: string
  branch_name: string | null
  employee_count: number
}

export interface ShiftInput {
  branch_id?: string | null
  name: string
  shift_type: ShiftType
  start_time: string
  end_time: string
  is_active: boolean
}

export type CommissionAppliesTo = 'employee' | 'branch'
export type CommissionRateType = 'percentage' | 'fixed'
export type CommissionRecordStatus = 'pending' | 'approved' | 'paid' | 'cancelled'

export interface CommissionRule {
  id: string
  name: string
  applies_to: CommissionAppliesTo
  branch_id: string | null
  rate_type: CommissionRateType
  rate: number
  min_sales: number
  requires_target: boolean
  is_active: boolean
  created_by: string | null
  created_at: string
  updated_at: string
  branch_name: string | null
  created_by_name: string | null
}

export interface CommissionRuleInput {
  name: string
  applies_to: CommissionAppliesTo
  branch_id?: string | null
  rate_type: CommissionRateType
  rate: number
  min_sales: number
  requires_target: boolean
  is_active: boolean
}

export type TargetType = 'employee' | 'branch'

export interface SalesTarget {
  id: string
  target_type: TargetType
  branch_id: string
  employee_id: string | null
  period_start: string
  period_end: string
  target_amount: number
  created_by: string | null
  created_at: string
  updated_at: string
  branch_name: string
  employee_name: string | null
  employee_code: string | null
  achieved: number
}

export interface SalesTargetInput {
  target_type: TargetType
  branch_id: string
  employee_id?: string | null
  period_start: string
  period_end: string
  target_amount: number
}

export interface PerformanceEmployee {
  rank: number
  employee_id: string
  full_name: string
  employee_code: string
  branch_id: string
  branch_name: string
  net_sales: number
  bills: number
  target_amount: number | null
  commission_earned: number
  achievement_percent: number | null
}

export interface PerformanceBranch {
  rank: number
  branch_id: string
  branch_name: string
  code: string
  net_sales: number
  bills: number
  target_amount: number | null
  commission_earned: number
  achievement_percent: number | null
}

export interface CommissionPerformance {
  range: { preset: string; from: string; to: string; days: number }
  employees: PerformanceEmployee[]
  branches: PerformanceBranch[]
  monthly: { month: string; branch_name: string; net_sales: number }[]
}

export interface CommissionRecord {
  id: string
  branch_id: string
  employee_id: string | null
  sale_id: string | null
  competition_name: string | null
  period_start: string
  period_end: string
  sales_amount: number
  commission_rate: number
  commission_amount: number
  rank_position: number | null
  status: CommissionRecordStatus
  created_at: string
  updated_at: string
  record_type: CommissionAppliesTo
  rule_id: string | null
  target_amount: number | null
  achievement_percent: number | null
  approved_by: string | null
  paid_at: string | null
  notes: string | null
  branch_name: string
  employee_name: string | null
  employee_code: string | null
  rule_name: string | null
  rate_type: CommissionRateType | null
  approved_by_name: string | null
}

export interface CommissionTotals {
  status: CommissionRecordStatus
  count: number
  amount: number
}

export interface CalculateResult {
  created: number
  total: number
  skipped_locked: number
}
