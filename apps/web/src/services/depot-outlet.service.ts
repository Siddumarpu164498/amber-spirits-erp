import { api, download, send } from '@/lib/api'
import type {
  DepotOutletBulkPreview,
  DepotOutletColumnMapping,
  DepotOutletImportJob,
  DepotOutletImportRow,
  DepotOutletListParams,
  DepotOutletListResult,
  DepotOutletRow,
} from '@/types/depot-outlet'
import type {
  SpreadsheetColumn,
  SpreadsheetMeta,
  SpreadsheetRowsResult,
} from '@/types/spreadsheet'

export const depotOutletService = {
  list: async (params: DepotOutletListParams = {}) => {
    const response = await api.get<DepotOutletListResult>('/depot-outlet', { params })
    return response.data
  },

  create: (body: DepotOutletImportRow) => send<DepotOutletRow>('post', '/depot-outlet', body),

  importRows: (body: { rows: DepotOutletImportRow[]; replace?: boolean }) =>
    send<{ imported: number; replace: boolean }>('post', '/depot-outlet/import', body),

  clearAll: () => send<{ deleted: number }>('delete', '/depot-outlet'),

  bulkUpload: async (
    file: File,
    opts: { force?: boolean; sheet_name?: string; spreadsheet_id?: string } = {},
  ) => {
    const form = new FormData()
    form.append('file', file)
    form.append('force', opts.force ? 'true' : 'false')
    if (opts.sheet_name) form.append('sheet_name', opts.sheet_name)
    if (opts.spreadsheet_id) form.append('spreadsheet_id', opts.spreadsheet_id)
    const response = await api.post<{ data: DepotOutletBulkPreview }>('/depot-outlet/bulk/upload', form, {
      timeout: 600_000,
    })
    return response.data.data
  },

  listSheets: async () => {
    const response = await api.get<{ data: SpreadsheetMeta[] }>('/depot-outlet/sheets')
    return response.data.data
  },

  createSheet: (name: string) => send<SpreadsheetMeta>('post', '/depot-outlet/sheets', { name }),

  deleteSheet: (sheetId: string) => send<{ deleted: boolean }>('delete', `/depot-outlet/sheets/${sheetId}`),

  listColumns: async (sheetId: string) => {
    const response = await api.get<{ data: SpreadsheetColumn[] }>(`/depot-outlet/sheets/${sheetId}/columns`)
    return response.data.data
  },

  addColumn: (
    sheetId: string,
    body: { label: string; data_type?: 'text' | 'number' | 'date'; indexed?: boolean; width_px?: number },
  ) => send<SpreadsheetColumn>('post', `/depot-outlet/sheets/${sheetId}/columns`, body),

  updateColumn: (
    sheetId: string,
    columnId: string,
    body: Partial<{ label: string; data_type: 'text' | 'number' | 'date'; width_px: number; position: number; indexed: boolean }>,
  ) => send<SpreadsheetColumn>('patch', `/depot-outlet/sheets/${sheetId}/columns/${columnId}`, body),

  deleteColumn: (sheetId: string, columnId: string) =>
    send<{ deleted: boolean }>('delete', `/depot-outlet/sheets/${sheetId}/columns/${columnId}`),

  listSheetRows: async (
    sheetId: string,
    params: Record<string, string | number | undefined> = {},
  ) => {
    const response = await api.get<SpreadsheetRowsResult>(`/depot-outlet/sheets/${sheetId}/rows`, {
      params,
      timeout: 120_000,
    })
    return response.data
  },

  batchSaveRows: (
    sheetId: string,
    body: {
      upserts?: Array<{ id?: string; row_ord?: number; cells: Record<string, unknown> }>
      deletes?: string[]
    },
  ) => send<{ saved: number; deleted: number }>('post', `/depot-outlet/sheets/${sheetId}/rows/batch`, body),

  clearSheetRows: (sheetId: string) => send<{ deleted: number }>('delete', `/depot-outlet/sheets/${sheetId}/rows`),

  exportSheetCsv: (sheetId: string, params: Record<string, string | number | undefined> = {}) =>
    download(`/depot-outlet/sheets/${sheetId}/export.csv`, `spreadsheet-${sheetId.slice(0, 8)}.csv`, params),

  bulkChangeSheet: (jobId: string, sheet_name: string) =>
    send<Pick<DepotOutletBulkPreview, 'sheet_name' | 'sheet_names' | 'headers' | 'preview_rows' | 'suggested_mapping' | 'import_mode' | 'header_row'> & { job_id: string }>(
      'patch',
      `/depot-outlet/bulk/jobs/${jobId}/sheet`,
      { sheet_name },
    ),

  bulkStart: (
    jobId: string,
    body: {
      column_mapping: DepotOutletColumnMapping
      duplicate_policy: 'skip' | 'insert'
      sync_products: boolean
      batch_size?: number
      resume?: boolean
    },
  ) => send<DepotOutletImportJob>('post', `/depot-outlet/bulk/jobs/${jobId}/start`, body),

  bulkJob: async (jobId: string) => {
    const response = await api.get<{ data: DepotOutletImportJob }>(`/depot-outlet/bulk/jobs/${jobId}`, {
      timeout: 60_000,
    })
    return response.data.data
  },

  bulkHistory: async (params: { page?: number; pageSize?: number } = {}) => {
    const response = await api.get<{
      data: DepotOutletImportJob[]
      pagination: { page: number; pageSize: number; total: number }
    }>('/depot-outlet/bulk/jobs', { params })
    return response.data
  },

  bulkResume: (jobId: string) => send<DepotOutletImportJob>('post', `/depot-outlet/bulk/jobs/${jobId}/resume`),
}
