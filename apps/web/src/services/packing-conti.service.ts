import { api } from '@/lib/api'

export type ContiPreview = {
  fileName: string
  worksheetCount: number
  emptySheets: string[]
  totalBrands: number
  totalItems: number
  totalRecords: number
  duplicateKeys: string[]
  formulaAttentionCount: number
  validSheets: {
    sheetName: string
    reportingYear: number | null
    reportingMonth: number | null
    lines: { brandName: string; itemName: string; validation_issues: string[] }[]
  }[]
  sheets: {
    sheetName: string
    isEmpty: boolean
    skippedReason?: string
    reportingYear: number | null
    reportingMonth: number | null
    lines: unknown[]
  }[]
}

export type ContiLine = {
  id: string
  reporting_year: number
  reporting_month: number
  sheet_name: string
  brand_name: string
  item_name: string
  opening_balance: number | null
  receipts: number | null
  production_cases: number | null
  consumption: number | null
  wastage: number | null
  wastage_pct: number | null
  other_unit: number | null
  total_utilized: number | null
  closing_balance: number | null
  stock_in_cases?: number | null
  remarks?: string | null
  validation_issues: unknown
  batch_uploaded_at?: string
  updated_at?: string
}

export const packingContiService = {
  upload: async (file: File) => {
    const form = new FormData()
    form.append('file', file)
    const res = await api.post<{
      data: { batchId: string; preview: ContiPreview; existingMonths: string[] }
    }>('/finance/packing-conti/imports/upload', form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120_000,
    })
    return res.data.data
  },

  confirm: (batchId: string, sheetNames: string[], duplicatePolicy: 'skip' | 'update' | 'new_version') =>
    api.post<{ data: { imported: number; skipped: number; updated: number; versioned: number } }>(
      `/finance/packing-conti/imports/${batchId}/confirm`,
      { sheetNames, duplicatePolicy },
    ),

  summary: () => api.get<{ data: Record<string, number | string | null> }>('/finance/packing-conti/summary'),

  months: () =>
    api.get<{
      data: { reporting_year: number; reporting_month: number; sheet_name: string; record_count: number }[]
    }>('/finance/packing-conti/months'),

  monthSummary: (year: number, month: number) =>
    api.get<{ data: Record<string, number> }>('/finance/packing-conti/month-summary', { params: { year, month } }),

  downloadOriginalUrl: () => {
    const base = import.meta.env.VITE_API_URL ?? '/api'
    return `${base}/finance/packing-conti/download-original`
  },

  exportPdfUrl: (params: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams()
    Object.entries(params).forEach(([k, v]) => {
      if (v != null && v !== '') q.set(k, String(v))
    })
    const base = import.meta.env.VITE_API_URL ?? '/api'
    return `${base}/finance/packing-conti/export.pdf?${q.toString()}`
  },

  lines: (params: Record<string, string | number | undefined>) =>
    api.get<{ data: ContiLine[]; meta: { total: number } }>('/finance/packing-conti/lines', { params }),

  productionLines: (params: { year?: number; month?: number }) =>
    api.get<{
      data: {
        id: string
        brand_name: string
        opening_balance: number | null
        production_qty: number | null
        despatch_qty: number | null
        closing_balance: number | null
      }[]
    }>('/finance/packing-conti/production-lines', { params }),

  imports: (params?: { limit?: number; offset?: number }) =>
    api.get<{ data: unknown[]; meta: { total: number } }>('/finance/packing-conti/imports', { params }),

  exportXlsxUrl: (params: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams()
    Object.entries(params).forEach(([k, v]) => {
      if (v != null && v !== '') q.set(k, String(v))
    })
    const base = import.meta.env.VITE_API_URL ?? '/api'
    return `${base}/finance/packing-conti/export.xlsx?${q.toString()}`
  },

  exportCsvUrl: (params: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams()
    Object.entries(params).forEach(([k, v]) => {
      if (v != null && v !== '') q.set(k, String(v))
    })
    const base = import.meta.env.VITE_API_URL ?? '/api'
    return `${base}/finance/packing-conti/export.csv?${q.toString()}`
  },

  updateLine: (id: string, patch: Record<string, number | null>) =>
    api.patch(`/finance/packing-conti/lines/${id}`, patch),

  deleteLine: (id: string) => api.delete(`/finance/packing-conti/lines/${id}`),
}