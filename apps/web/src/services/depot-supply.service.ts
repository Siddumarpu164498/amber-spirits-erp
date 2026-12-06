import { api, get, send } from '@/lib/api'
import type {
  DepotDispatchDetail,
  DepotSupplyMeta,
  DepotSupplySummary,
  DispatchCreateInput,
  DispatchDeliverInput,
  DispatchListParams,
  DispatchListResult,
  DispatchTransportInput,
  DispatchUpdateInput,
} from '@/types/depot-supply'

export const depotSupplyService = {
  meta: () => get<DepotSupplyMeta>('/depot-supply/meta'),

  list: async (params: DispatchListParams = {}) => {
    const { data } = await api.get<DispatchListResult>('/depot-supply', { params })
    return data
  },

  summary: (params: { branch_id?: string } = {}) => get<DepotSupplySummary>('/depot-supply/summary', params),

  get: (id: string) => get<DepotDispatchDetail>(`/depot-supply/${id}`),

  create: (body: DispatchCreateInput) => send<DepotDispatchDetail>('post', '/depot-supply', body),

  update: (id: string, body: DispatchUpdateInput) => send<DepotDispatchDetail>('patch', `/depot-supply/${id}`, body),

  remove: (id: string) => send<{ id: string }>('delete', `/depot-supply/${id}`),

  dispatch: (id: string, body: DispatchTransportInput) =>
    send<DepotDispatchDetail>('post', `/depot-supply/${id}/dispatch`, body),

  deliver: (id: string, body: DispatchDeliverInput) =>
    send<DepotDispatchDetail>('post', `/depot-supply/${id}/deliver`, body),

  reject: (id: string, reason: string) => send<DepotDispatchDetail>('post', `/depot-supply/${id}/reject`, { reason }),

  cancel: (id: string, reason: string) => send<DepotDispatchDetail>('post', `/depot-supply/${id}/cancel`, { reason }),
}
