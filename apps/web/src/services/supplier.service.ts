import { get, getPage, send } from '@/lib/api'
import type {
  SupplierDetail,
  SupplierInput,
  SupplierLedger,
  SupplierListItem,
  SupplierOption,
} from '@/types/purchases'

export interface SupplierListParams {
  page?: number
  pageSize?: number
  search?: string
  branch_id?: string
  status?: string
  with_balance?: 'true' | 'false'
}

export const supplierService = {
  list: (params: SupplierListParams = {}) => getPage<SupplierListItem>('/suppliers', params),

  options: (branch_id?: string) => get<SupplierOption[]>('/suppliers/options', branch_id ? { branch_id } : undefined),

  get: (id: string) => get<SupplierDetail>(`/suppliers/${id}`),

  ledger: (id: string, branch_id?: string) =>
    get<SupplierLedger>(`/suppliers/${id}/ledger`, branch_id ? { branch_id } : undefined),

  create: (body: SupplierInput) => send<SupplierDetail>('post', '/suppliers', body),

  update: (id: string, body: SupplierInput) => send<SupplierDetail>('put', `/suppliers/${id}`, body),

  setProducts: (id: string, product_ids: string[]) => send<SupplierDetail>('put', `/suppliers/${id}/products`, { product_ids }),

  remove: (id: string) => send<{ id: string }>('delete', `/suppliers/${id}`),
}
