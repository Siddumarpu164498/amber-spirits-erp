import { get, send } from '@/lib/api'
import type { Branch, BranchInput, BranchRef, BranchStatus } from '@/types'

export const branchService = {
  list: (params: { search?: string; status?: BranchStatus } = {}) => get<Branch[]>('/branches', params),
  accessible: () => get<BranchRef[]>('/branches/accessible'),
  get: (id: string) => get<Branch>(`/branches/${id}`),
  managerOptions: () => get<{ id: string; full_name: string; email: string }[]>('/branches/manager-options'),
  create: (body: BranchInput) => send<Branch>('post', '/branches', body),
  update: (id: string, body: BranchInput) => send<Branch>('put', `/branches/${id}`, body),
  setStatus: (id: string, status: BranchStatus) => send<{ id: string; status: BranchStatus }>('patch', `/branches/${id}/status`, { status }),
  remove: (id: string) => send<{ message: string }>('delete', `/branches/${id}`),
}
