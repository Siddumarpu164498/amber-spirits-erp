import { get } from '@/lib/api'
import type { DashboardSummary } from '@/types/dashboard'

export const dashboardService = {
  summary: (params: { range?: string; from?: string; to?: string; branch_id?: string } = {}) =>
    get<DashboardSummary>('/dashboard/summary', params),
}
