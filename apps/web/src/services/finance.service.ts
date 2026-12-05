import { api, get, getPage, send } from '@/lib/api'
import type {
  Cheque,
  ChequeInput,
  ChequeStatusUpdate,
  ChequeSummaryRow,
  CustomerOption,
  EmployeeOption,
  Expense,
  ExpenseDecision,
  ExpenseInput,
  ExpenseListSummary,
  FinanceSummary,
  OpenPurchaseDocument,
  OpenSaleDocument,
  OtherIncome,
  OtherIncomeInput,
  Payment,
  PaymentInput,
  PaymentListSummary,
  ProfitLossStatement,
  Receipt,
  ReceiptDetail,
  SupplierOption,
} from '@/types/finance'

export type ListParams = Record<string, string | number | boolean | undefined | null>

async function listWithMeta<T, S = unknown>(url: string, params?: ListParams) {
  const response = await api.get<{
    data: T[]
    pagination: { page: number; pageSize: number; total: number }
    summary?: S
    range?: { preset?: string; from: string; to: string; days?: number }
    categories?: string[]
  }>(url, { params })
  return response.data
}

export const financeService = {
  summary: (params: ListParams = {}) => get<FinanceSummary>('/finance/summary', params),
  profitLoss: (params: ListParams = {}) => get<ProfitLossStatement>('/finance/profit-loss', params),

  listIncome: (params: ListParams = {}) =>
    listWithMeta<OtherIncome, { total: number }>('/finance/income', params),
  createIncome: (body: OtherIncomeInput) => send<OtherIncome>('post', '/finance/income', body),
  updateIncome: (id: string, body: OtherIncomeInput) => send<OtherIncome>('put', `/finance/income/${id}`, body),
  voidIncome: (id: string, reason: string) => send<OtherIncome>('post', `/finance/income/${id}/void`, { reason }),

  listPayments: (params: ListParams = {}) => listWithMeta<Payment, PaymentListSummary>('/payments', params),
  openDocuments: (params: { branch_id: string; customer_id?: string; supplier_id?: string }) =>
    get<{ sales: OpenSaleDocument[]; purchases: OpenPurchaseDocument[] }>('/payments/open-documents', params),
  createPayment: (body: PaymentInput) => send<Payment>('post', '/payments', body),
  voidPayment: (id: string, reason: string) => send<Payment>('post', `/payments/${id}/void`, { reason }),
  issueReceipt: (id: string) => send<{ id: string; receipt_number: string }>('post', `/payments/${id}/receipt`),

  listCheques: (params: ListParams = {}) => listWithMeta<Cheque, ChequeSummaryRow[]>('/cheques', params),
  getCheque: (id: string) => get<Cheque>(`/cheques/${id}`),
  createCheque: (body: ChequeInput) => send<Cheque>('post', '/cheques', body),
  updateCheque: (id: string, body: Omit<ChequeInput, 'branch_id' | 'direction' | 'sale_id' | 'purchase_id'>) =>
    send<Cheque>('put', `/cheques/${id}`, body),
  setChequeStatus: (id: string, body: ChequeStatusUpdate) => send<Cheque>('post', `/cheques/${id}/status`, body),
  deleteCheque: (id: string) => send<{ id: string }>('delete', `/cheques/${id}`),

  listReceipts: (params: ListParams = {}) => listWithMeta<Receipt>('/receipts', params),
  getReceipt: (id: string) => get<ReceiptDetail>(`/receipts/${id}`),

  listExpenses: (params: ListParams = {}) => listWithMeta<Expense, ExpenseListSummary>('/expenses', params),
  createExpense: (body: ExpenseInput) => send<Expense>('post', '/expenses', body),
  updateExpense: (id: string, body: ExpenseInput) => send<Expense>('put', `/expenses/${id}`, body),
  decideExpense: (id: string, body: ExpenseDecision) => send<Expense>('post', `/expenses/${id}/decision`, body),
  deleteExpense: (id: string) => send<{ id: string }>('delete', `/expenses/${id}`),

  supplierOptions: (params: ListParams = {}) => get<SupplierOption[]>('/suppliers/options', params),
  employeeOptions: (params: ListParams = {}) => get<EmployeeOption[]>('/employees/options', params),
  listCustomers: (params: ListParams = {}) => getPage<CustomerOption>('/customers', params),
}
