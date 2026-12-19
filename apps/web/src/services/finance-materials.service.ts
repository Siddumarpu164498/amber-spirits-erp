import { api, send } from '@/lib/api'
import type {
  CostSheet,
  CostSheetDetail,
  FinanceRule,
  MaterialCategory,
  MaterialStockLine,
  MaterialStockPeriod,
} from '@/types/finance-materials'

export const financeMaterialsService = {
  rules: async () => {
    const response = await api.get<{ data: FinanceRule[]; warnings: string[]; modes: Record<string, string[]> }>('/finance/materials/rules')
    return response.data
  },

  updateRule: async (key: string, mode: string) => {
    const response = await api.patch<{ data: FinanceRule[]; warnings: string[] }>(`/finance/materials/rules/${key}`, { mode })
    return response.data
  },

  categories: async () => {
    const response = await api.get<{ data: MaterialCategory[] }>('/finance/materials/categories')
    return response.data.data
  },

  materialsDashboard: async () => {
    const response = await api.get<{ data: Record<string, number>; warnings: string[] }>('/finance/materials/dashboard')
    return response.data
  },

  listPeriods: async (params: { page?: number; pageSize?: number; search?: string; status?: string } = {}) => {
    const response = await api.get<{
      data: MaterialStockPeriod[]
      pagination: { page: number; pageSize: number; total: number }
      warnings?: string[]
    }>('/finance/materials/periods', { params })
    return response.data
  },

  createPeriod: (body: {
    unit_id?: string | null
    branch_id?: string | null
    brand_section?: string | null
    period_start?: string | null
    period_end: string
    statement_label?: string | null
  }) => send<{ id: string }>('post', '/finance/materials/periods', body),

  listLines: async (params: { page?: number; pageSize?: number; period_id?: string; search?: string } = {}) => {
    const response = await api.get<{
      data: MaterialStockLine[]
      pagination: { page: number; pageSize: number; total: number }
    }>('/finance/materials/lines', { params })
    return response.data
  },

  createLine: (body: Partial<MaterialStockLine> & { period_id: string; material_name: string }) =>
    send<{ id: string }>('post', '/finance/materials/lines', body),

  updateLine: (lineId: string, body: Partial<MaterialStockLine>) =>
    send<{ updated: boolean }>('patch', `/finance/materials/lines/${lineId}`, body),

  deleteLine: (lineId: string) => send<{ deleted: boolean }>('delete', `/finance/materials/lines/${lineId}`),

  importStatus: async () => {
    const response = await api.get<{ data: Record<string, unknown>; warnings: string[] }>('/finance/imports/status')
    return response.data
  },
}

export const financeCostSheetsService = {
  dashboard: async () => {
    const response = await api.get<{ data: Record<string, number>; warnings: string[] }>('/finance/cost-sheets/dashboard')
    return response.data
  },

  list: async (params: { page?: number; pageSize?: number; search?: string; status?: string } = {}) => {
    const response = await api.get<{
      data: CostSheet[]
      pagination: { page: number; pageSize: number; total: number }
    }>('/finance/cost-sheets', { params })
    return response.data
  },

  get: async (id: string) => {
    const response = await api.get<{ data: CostSheetDetail; warnings: string[] }>(`/finance/cost-sheets/${id}`)
    return response.data
  },

  addLine: (
    sheetId: string,
    body: {
      size_id: string
      section: string
      material_name: string
      line_key?: string | null
      qty?: number | null
      rate?: number | null
      value_entered?: number | null
      sort_order?: number
    },
  ) => send<{ id: string; value_computed: number | null }>('post', `/finance/cost-sheets/${sheetId}/lines`, body),

  updateLine: (lineId: string, body: Record<string, unknown>) =>
    send<{ updated: boolean; value_computed: number | null }>('patch', `/finance/cost-sheets/lines/${lineId}`, body),

  approve: (id: string) => send<{ approved: boolean }>('post', `/finance/cost-sheets/${id}/approve`),

  create: (body: {
    brand: string
    product_name: string
    cost_sheet_number?: string | null
    mrp?: number | null
    bottle_type?: string | null
    effective_date?: string | null
  }) => send<{ id: string }>('post', '/finance/cost-sheets', body),
}