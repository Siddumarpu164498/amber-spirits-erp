import { api, get } from '@/lib/api'
import type { ReportPage, ReportTypeInfo } from '@/types/reports'

export interface ReportQuery {
  branch_id?: string
  range?: string
  from?: string
  to?: string
  search?: string
  page?: number
  pageSize?: number
  export?: 'true' | 'false'
}

export const reportService = {
  list: () => get<ReportTypeInfo[]>('/reports'),

  get: async (type: string, params: ReportQuery = {}): Promise<ReportPage> => {
    const response = await api.get<ReportPage>(`/reports/${type}`, { params })
    return response.data
  },
}
