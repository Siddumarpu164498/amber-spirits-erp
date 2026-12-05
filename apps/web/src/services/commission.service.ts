import { api, get, getPage, send } from '@/lib/api'
import type {
  CalculateResult,
  CommissionPerformance,
  CommissionRecord,
  CommissionRecordStatus,
  CommissionRule,
  CommissionRuleInput,
  CommissionTotals,
  SalesTarget,
  SalesTargetInput,
} from '@/types/people'

export const commissionService = {
  performance: (params: Record<string, string | undefined> = {}) =>
    get<CommissionPerformance>('/commissions/performance', params),

  rules: () => get<CommissionRule[]>('/commissions/rules'),

  createRule: (body: CommissionRuleInput) => send<{ id: string }>('post', '/commissions/rules', body),

  updateRule: (id: string, body: CommissionRuleInput) => send<{ id: string }>('put', `/commissions/rules/${id}`, body),

  removeRule: (id: string) => send<{ id: string }>('delete', `/commissions/rules/${id}`),

  targets: async (params: Record<string, string | undefined> = {}) => {
    const response = await api.get<{ data: SalesTarget[]; range: { preset: string; from: string; to: string; days: number } }>(
      '/commissions/targets',
      { params },
    )
    return response.data
  },

  createTarget: (body: SalesTargetInput) => send<{ id: string }>('post', '/commissions/targets', body),

  updateTarget: (id: string, body: SalesTargetInput) => send<{ id: string }>('put', `/commissions/targets/${id}`, body),

  removeTarget: (id: string) => send<{ id: string }>('delete', `/commissions/targets/${id}`),

  calculate: (body: { period_start: string; period_end: string; branch_id?: string | null }) =>
    send<CalculateResult>('post', '/commissions/calculate', body),

  records: async (params: Record<string, string | number | undefined> = {}) => {
    const response = await api.get<{
      data: CommissionRecord[]
      pagination: { page: number; pageSize: number; total: number }
      totals: CommissionTotals[]
      range: { preset: string; from: string; to: string; days: number }
    }>('/commissions/records', { params })
    return response.data
  },

  exportRecords: async (params: Record<string, string | number | undefined> = {}) => {
    const result = await getPage<CommissionRecord>('/commissions/records', { ...params, page: 1, pageSize: 5000 })
    return result.data
  },

  decision: (id: string, body: { decision: 'approve' | 'pay' | 'cancel'; notes?: string | null }) =>
    send<{ id: string; status: CommissionRecordStatus }>('post', `/commissions/records/${id}/decision`, body),
}
