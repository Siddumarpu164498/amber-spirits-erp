import { api, get, send } from '@/lib/api'
import type {
  IssuedChequeInput,
  ProductLookup,
  PurchaseDetail,
  PurchaseInput,
  PurchaseListItem,
  PurchaseSummary,
  ReceiptInput,
  SupplierPaymentInput,
} from '@/types/purchases'

export interface PurchaseListParams {
  page?: number
  pageSize?: number
  search?: string
  branch_id?: string
  status?: string
  payment_status?: string
  supplier_id?: string
  range?: string
  from?: string
  to?: string
}

export interface PurchaseListResult {
  data: PurchaseListItem[]
  pagination: { page: number; pageSize: number; total: number }
  summary: PurchaseSummary
}

export const purchaseService = {
  list: async (params: PurchaseListParams = {}): Promise<PurchaseListResult> => {
    const response = await api.get<PurchaseListResult>('/purchases', { params })
    return response.data
  },

  get: (id: string) => get<PurchaseDetail>(`/purchases/${id}`),

  create: (body: PurchaseInput) => send<PurchaseDetail>('post', '/purchases', body),

  update: (id: string, body: PurchaseInput) => send<PurchaseDetail>('put', `/purchases/${id}`, body),

  cancel: (id: string, reason: string) => send<PurchaseDetail>('post', `/purchases/${id}/cancel`, { reason }),

  remove: (id: string) => send<{ id: string }>('delete', `/purchases/${id}`),

  recordReceipt: (id: string, body: ReceiptInput) => send<PurchaseDetail>('post', `/purchases/${id}/receipts`, body),

  verifyReceipt: (receiptId: string, update_cost_price = false) =>
    send<PurchaseDetail>('post', `/purchases/receipts/${receiptId}/verify`, { update_cost_price }),

  rejectReceipt: (receiptId: string, reason: string) =>
    send<PurchaseDetail>('post', `/purchases/receipts/${receiptId}/reject`, { reason }),

  lookupProducts: (branch_id: string, q: string, include_unassigned = true) =>
    get<ProductLookup[]>('/products/lookup', {
      branch_id,
      q,
      include_unassigned: include_unassigned ? 'true' : 'false',
    }),

  paySupplier: (body: SupplierPaymentInput) => send('post', '/payments', body),

  issueCheque: (body: IssuedChequeInput) => send('post', '/cheques', body),
}

/** Client-side preview mirroring backend `calculatePurchase` (server remains authoritative). */
export function previewPurchaseTotals(
  items: { quantity: number; unit_cost: number; tax_rate: number; discount_amount: number }[],
  billDiscount = 0,
) {
  const round2 = (n: number) => Math.round(n * 100) / 100
  const lines = items.map((item) => {
    const gross = round2(item.quantity * item.unit_cost)
    const net = round2(gross - item.discount_amount)
    const tax = round2((net * item.tax_rate) / 100)
    return { ...item, gross, net, tax, line_total: round2(net + tax) }
  })
  const subtotal = round2(lines.reduce((sum, line) => sum + line.gross, 0))
  const lineDiscounts = round2(lines.reduce((sum, line) => sum + line.discount_amount, 0))
  const tax = round2(lines.reduce((sum, line) => sum + line.tax, 0))
  const beforeBill = round2(lines.reduce((sum, line) => sum + line.line_total, 0))
  return {
    lines,
    subtotal,
    discount: round2(lineDiscounts + billDiscount),
    tax,
    total: round2(beforeBill - billDiscount),
  }
}
