import { get, getPage, send } from '@/lib/api'
import type { Customer, CustomerDetail, CustomerInput, CustomerStatus } from '@/types/customers'

export interface CustomerListParams {
  page?: number
  pageSize?: number
  search?: string
  branch_id?: string
  status?: CustomerStatus
  with_balance?: 'true' | 'false'
}

export const customerService = {
  list: (params: CustomerListParams = {}) => getPage<Customer>('/customers', params),

  get: (id: string) => get<CustomerDetail>(`/customers/${id}`),

  create: (body: CustomerInput) => send<Customer>('post', '/customers', body),

  update: (id: string, body: CustomerInput) => send<Customer>('put', `/customers/${id}`, body),

  remove: (id: string) => send<{ id: string }>('delete', `/customers/${id}`),

  listAll: async (params: Omit<CustomerListParams, 'page' | 'pageSize'>): Promise<Customer[]> => {
    const pageSize = 100
    const first = await customerService.list({ ...params, page: 1, pageSize })
    const rows = [...first.data]
    const totalPages = Math.max(1, Math.ceil(first.pagination.total / pageSize))
    for (let page = 2; page <= totalPages; page += 1) {
      const next = await customerService.list({ ...params, page, pageSize })
      rows.push(...next.data)
    }
    return rows
  },
}
