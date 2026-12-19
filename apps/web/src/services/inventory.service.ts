import { api, get, getPage, send } from '@/lib/api'
import type {
  AdjustmentInput,
  AlertListParams,
  AuditCreateInput,
  AuditItemsInput,
  AuditListParams,
  BarcodeListParams,
  BarcodeRow,
  BarcodeUpdateResult,
  InventoryItem,
  InventoryListParams,
  InventorySettingsInput,
  InventorySummary,
  MovementListParams,
  OpeningClosingParams,
  OpeningClosingReport,
  StockAlert,
  StockAudit,
  StockChangeResult,
  StockMovement,
  SupplierStockRow,
  Transfer,
  TransferDestination,
  TransferInput,
  TransferListParams,
} from '@/types/inventory'

export const inventoryService = {
  list: (params: InventoryListParams = {}) => getPage<InventoryItem>('/inventory', params),

  summary: (params: { branch_id?: string } = {}) => get<InventorySummary>('/inventory/summary', params),

  movements: (params: MovementListParams = {}) => getPage<StockMovement>('/inventory/movements', params),

  bySupplier: (params: { branch_id?: string } = {}) =>
    get<SupplierStockRow[]>('/inventory/by-supplier', params),

  adjust: (body: AdjustmentInput) => send<StockChangeResult>('post', '/inventory/adjustments', body),

  updateSettings: (id: string, body: InventorySettingsInput) =>
    send<InventoryItem>('patch', `/inventory/${id}`, body),

  transferDestinations: () => get<TransferDestination[]>('/inventory/transfer-destinations'),

  listTransfers: (params: TransferListParams = {}) => getPage<Transfer>('/inventory/transfers', params),

  getTransfer: (id: string) => get<Transfer>(`/inventory/transfers/${id}`),

  createTransfer: (body: TransferInput) => send<Transfer>('post', '/inventory/transfers', body),

  approveTransfer: (id: string) => send<Transfer>('post', `/inventory/transfers/${id}/approve`),

  dispatchTransfer: (id: string) => send<Transfer>('post', `/inventory/transfers/${id}/dispatch`),

  confirmTransfer: (id: string) => send<Transfer>('post', `/inventory/transfers/${id}/confirm`),

  cancelTransfer: (id: string, reason: string) =>
    send<Transfer>('post', `/inventory/transfers/${id}/cancel`, { reason }),

  listAlerts: (params: AlertListParams = {}) => getPage<StockAlert>('/inventory/alerts', params),

  acknowledgeAlert: (id: string) => send<StockAlert>('post', `/inventory/alerts/${id}/acknowledge`),

  resolveAlert: (id: string) => send<StockAlert>('post', `/inventory/alerts/${id}/resolve`),

  listAudits: (params: AuditListParams = {}) => getPage<StockAudit>('/inventory/audits', params),

  getAudit: (id: string) => get<StockAudit>(`/inventory/audits/${id}`),

  createAudit: (body: AuditCreateInput) => send<StockAudit>('post', '/inventory/audits', body),

  saveAuditItems: (id: string, body: AuditItemsInput) =>
    send<StockAudit>('post', `/inventory/audits/${id}/items`, body),

  cancelAudit: (id: string, reason: string) => send<StockAudit>('post', `/inventory/audits/${id}/cancel`, { reason }),
  completeAudit: (id: string, notes?: string | null) =>
    send<StockAudit>('post', `/inventory/audits/${id}/complete`, notes != null ? { notes } : {}),

  openingClosing: async (params: OpeningClosingParams): Promise<OpeningClosingReport> => {
    const response = await api.get<{ data: OpeningClosingReport['data']; meta: OpeningClosingReport['meta'] }>(
      '/inventory/reports/opening-closing',
      { params },
    )
    return { data: response.data.data, meta: response.data.meta }
  },

  listBarcodes: (params: BarcodeListParams = {}) => getPage<BarcodeRow>('/inventory/barcodes', params),

  updateBarcode: (productId: string, barcode: string | null) =>
    send<BarcodeUpdateResult>('patch', `/inventory/barcodes/${productId}`, { barcode }),
}
