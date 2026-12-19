import { api, get, getPage, send } from '@/lib/api'
import type { ActivityEntry, AppNotification, DashboardSummary, LoginHistoryEntry, SearchResults } from '@/types'

const branchParam = (branchId: string) => (branchId === 'all' ? {} : { branch_id: branchId })

export const dashboardService = {
  summary: (branchId: string) => get<DashboardSummary>('/dashboard/summary', branchParam(branchId)),
}

export const notificationService = {
  list: async (params: { page?: number; pageSize?: number; unread?: boolean } = {}) => {
    const response = await api.get<{
      data: AppNotification[]
      unread: number
      pagination: { page: number; pageSize: number; total: number }
    }>('/notifications', { params: { ...params, unread: params.unread ? 'true' : undefined } })
    return response.data
  },
  unreadCount: () => get<{ count: number }>('/notifications/unread-count'),
  markRead: (id: string) => send<{ id: string }>('patch', `/notifications/${id}/read`),
  markAllRead: () => send<{ message: string }>('post', '/notifications/read-all'),
  remove: (id: string) => send<{ id: string }>('delete', `/notifications/${id}`),
}

export const auditService = {
  loginHistory: (params: { page?: number; search?: string; success?: string; branch_id?: string }) =>
    getPage<LoginHistoryEntry>('/audit/login-history', { pageSize: 15, ...params }),
  activity: (params: { page?: number; search?: string; entity_type?: string; branch_id?: string }) =>
    getPage<ActivityEntry>('/audit/activity', { pageSize: 15, ...params }),
  entityTypes: () => get<string[]>('/audit/entity-types'),
}

export const searchService = {
  search: (q: string) => get<SearchResults>('/search', { q }),
}

export { branchParam }
