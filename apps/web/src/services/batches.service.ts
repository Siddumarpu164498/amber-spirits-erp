import { api, get, send } from '@/lib/api'
import type {
  BatchInput,
  BatchListSummary,
  BatchMeta,
  BatchQcInput,
  BatchSummary,
  BottlingBatch,
} from '@/types/batches'

export type BatchListParams = Record<string, string | number | boolean | undefined | null>

export const batchesService = {
  meta: () => get<BatchMeta>('/batches/meta'),

  list: async (params: BatchListParams = {}) => {
    const response = await api.get<{
      data: BottlingBatch[]
      pagination: { page: number; pageSize: number; total: number }
      summary?: BatchListSummary
      range?: { preset?: string; from: string; to: string; days?: number }
    }>('/batches', { params })
    return response.data
  },

  summary: (params: { unit_id?: string } = {}) => get<BatchSummary>('/batches/summary', params),
  get: (id: string) => get<BottlingBatch>(`/batches/${id}`),

  create: (body: BatchInput) => send<BottlingBatch>('post', '/batches', body),
  update: (id: string, body: Partial<BatchInput> & { qc_remarks?: string | null }) =>
    send<BottlingBatch>('patch', `/batches/${id}`, body),
  qc: (id: string, body: BatchQcInput) => send<BottlingBatch>('post', `/batches/${id}/qc`, body),
  complete: (id: string) => send<BottlingBatch>('post', `/batches/${id}/complete`),
  cancel: (id: string, reason: string) => send<BottlingBatch>('post', `/batches/${id}/cancel`, { reason }),
  remove: (id: string) => send<{ id: string }>('delete', `/batches/${id}`),
}
