import { get, send } from '@/lib/api'
import type {
  AgentResult,
  AutoPoSettings,
  PackagingInput,
  PackagingLine,
  PoStatus,
  ProductionInput,
  ProductionLog,
  PurchaseOrder,
  PurchaseOrderInput,
  RawComponent,
  RawComponentInput,
  StockBrand,
  StockSupplier,
  StockUnit,
  StocksMeta,
  StocksSummary,
} from '@/types/stocks'

type Params = Record<string, string | number | undefined>

export const stocksService = {
  meta: () => get<StocksMeta>('/stocks/meta'),
  summary: () => get<StocksSummary>('/stocks/summary'),

  packaging: (params: Params = {}) => get<PackagingLine[]>('/stocks/packaging', params),
  savePackaging: (body: PackagingInput) => send<PackagingLine>('post', '/stocks/packaging', body),
  updatePackaging: (id: string, body: Partial<Pick<PackagingInput, 'opening_balance' | 'receipts' | 'utilised' | 'wastage'>>) =>
    send<PackagingLine>('patch', `/stocks/packaging/${id}`, body),
  removePackaging: (id: string) => send<{ id: string }>('delete', `/stocks/packaging/${id}`),

  raw: () => get<RawComponent[]>('/stocks/raw-components'),
  createRaw: (body: RawComponentInput) => send<RawComponent>('post', '/stocks/raw-components', body),
  updateRaw: (id: string, body: RawComponentInput) => send<RawComponent>('put', `/stocks/raw-components/${id}`, body),
  rawEntry: (id: string, body: { add_receipts?: number; add_utilised?: number; add_wastage?: number }) =>
    send<RawComponent>('patch', `/stocks/raw-components/${id}/entry`, body),
  removeRaw: (id: string) => send<{ id: string }>('delete', `/stocks/raw-components/${id}`),

  purchaseOrders: (params: Params = {}) => get<PurchaseOrder[]>('/stocks/purchase-orders', params),
  createPurchaseOrder: (body: PurchaseOrderInput) => send<PurchaseOrder>('post', '/stocks/purchase-orders', body),
  updatePurchaseOrder: (id: string, body: PurchaseOrderInput) => send<PurchaseOrder>('put', `/stocks/purchase-orders/${id}`, body),
  setPoStatus: (id: string, status: PoStatus) =>
    send<PurchaseOrder>('patch', `/stocks/purchase-orders/${id}/status`, { status }),

  production: () => get<ProductionLog[]>('/stocks/production'),
  recordProduction: (body: ProductionInput) =>
    send<{ cases: number; bottles: number; packaging_lines_updated: number }>('post', '/stocks/production', body),

  runAgent: () => send<AgentResult>('post', '/stocks/agent/run'),
  settings: () => get<AutoPoSettings>('/stocks/settings'),
  saveSettings: (body: AutoPoSettings) => send<AutoPoSettings>('put', '/stocks/settings', body),

  saveUnit: (id: string | null, body: Omit<StockUnit, 'id' | 'is_active'>) =>
    id ? send<StockUnit>('put', `/stocks/units/${id}`, body) : send<StockUnit>('post', '/stocks/units', body),
  saveBrand: (id: string | null, body: Omit<StockBrand, 'id' | 'is_active'>) =>
    id ? send<StockBrand>('put', `/stocks/brands/${id}`, body) : send<StockBrand>('post', '/stocks/brands', body),
  saveSupplier: (id: string | null, body: Omit<StockSupplier, 'id' | 'is_active'>) =>
    id ? send<StockSupplier>('put', `/stocks/suppliers/${id}`, body) : send<StockSupplier>('post', '/stocks/suppliers', body),
}
