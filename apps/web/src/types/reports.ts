export type ReportGroup = 'Sales' | 'Inventory' | 'Purchasing' | 'People' | 'Finance' | 'Fleet' | 'System'

export type ReportColumnType = 'text' | 'number' | 'money' | 'percent' | 'date' | 'datetime' | 'status'

export interface ReportColumn {
  key: string
  label: string
  type: ReportColumnType
  total?: boolean
}

export interface ReportTypeInfo {
  type: string
  title: string
  group: ReportGroup
  uses_dates: boolean
}

export interface ReportRange {
  preset: string
  from: string
  to: string
  days: number
}

export interface ProfitLossStatement {
  lines: {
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
  expenses_by_category: { category: string; amount: number }[]
  other_income_by_category: { category: string; amount: number }[]
}

export type ReportRow = Record<string, string | number | boolean | null>

export interface ReportResult {
  type: string
  title: string
  columns: ReportColumn[]
  rows: ReportRow[]
  totals: Record<string, number> | null
  range: ReportRange
  uses_dates: boolean
  statement: ProfitLossStatement | null
  truncated: boolean
}

export interface ReportPage {
  data: ReportResult
  pagination: { page: number; pageSize: number; total: number }
}
