import { api, get, send } from '@/lib/api'
import type {
  BusinessSettings,
  CashierOption,
  CreateReturnInput,
  CreateSaleInput,
  CreateSaleResult,
  ProductLookup,
  RecordSalePaymentInput,
  SaleDetail,
  SaleListItem,
  SalePaymentMethod,
  SalePaymentStatus,
  SaleStatus,
  SaleSummary,
  SaleTotals,
  VoidSaleInput,
} from '@/types/sales'

export interface SaleListParams {
  page?: number
  pageSize?: number
  search?: string
  branch_id?: string
  status?: SaleStatus
  payment_status?: SalePaymentStatus
  payment_method?: SalePaymentMethod
  cashier_user_id?: string
  customer_id?: string
  product_id?: string
  range?: string
  from?: string
  to?: string
}

export interface SaleListResult {
  data: SaleListItem[]
  pagination: { page: number; pageSize: number; total: number }
  summary: SaleSummary
  range?: { preset?: string; from: string; to: string; days?: number }
}

export const salesService = {
  settings: () => get<BusinessSettings>('/settings/business'),

  lookupProducts: (branchId: string, q: string) =>
    get<ProductLookup[]>('/products/lookup', { branch_id: branchId, q }),

  quote: (body: Pick<CreateSaleInput, 'branch_id' | 'items' | 'discount_type' | 'discount_value'>) =>
    send<SaleTotals>('post', '/sales/quote', body),

  create: (body: CreateSaleInput) => send<CreateSaleResult>('post', '/sales', body),

  list: async (params: SaleListParams = {}): Promise<SaleListResult> => {
    const response = await api.get<SaleListResult>('/sales', { params })
    return response.data
  },

  customerAdvance: (customerId: string) => get<{ customer_id: string; advance: number }>(`/sales/customer-advance/${customerId}`),
  cashiers: (branchId?: string) => get<CashierOption[]>('/sales/cashiers', branchId ? { branch_id: branchId } : undefined),

  get: (id: string) => get<SaleDetail>(`/sales/${id}`),

  void: (id: string, body: VoidSaleInput) => send<SaleDetail>('post', `/sales/${id}/void`, body),

  createReturn: (id: string, body: CreateReturnInput) =>
    send<{ return_number: string; return_value: number; refund_amount: number; sale: SaleDetail }>(
      'post',
      `/sales/${id}/returns`,
      body,
    ),

  recordPayment: (body: RecordSalePaymentInput) => send<unknown>('post', '/payments', body),

  /** Loads every page of a filtered list (API pageSize max 100). */
  listAll: async (params: Omit<SaleListParams, 'page' | 'pageSize'>): Promise<SaleListItem[]> => {
    const pageSize = 100
    const first = await salesService.list({ ...params, page: 1, pageSize })
    const rows = [...first.data]
    const totalPages = Math.max(1, Math.ceil(first.pagination.total / pageSize))
    for (let page = 2; page <= totalPages; page += 1) {
      const next = await salesService.list({ ...params, page, pageSize })
      rows.push(...next.data)
    }
    return rows
  },
}

export const paymentMethods: { value: SalePaymentMethod; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' },
  { value: 'upi', label: 'UPI' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'credit', label: 'Credit (pay later)' },
]
