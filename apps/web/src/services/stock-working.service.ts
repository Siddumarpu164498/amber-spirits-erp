import { api, download, get, send, sendForm } from '@/lib/api'
import type {
  ImportAnalysis,
  ImportHistoryRow,
  ImportMode,
  ImportPreview,
  ImportResult,
  SaveChanges,
  SheetPreview,
  SheetSelection,
  StockWorkingFacets,
  StockWorkingFilters,
  StockWorkingList,
  StockWorkingSlug,
} from '@/types/stock-working'

const base = (slug: StockWorkingSlug) => `/finance/stock-working/${slug}`

export const stockWorkingService = {
  list: async (slug: StockWorkingSlug, params: StockWorkingFilters & { page: number; pageSize: number }) => {
    const response = await api.get<StockWorkingList>(`${base(slug)}/records`, { params })
    return response.data
  },

  facets: (slug: StockWorkingSlug) => get<StockWorkingFacets>(`${base(slug)}/facets`),

  save: (slug: StockWorkingSlug, changes: SaveChanges) =>
    send<{ created: number; updated: number; deleted: number }>('put', `${base(slug)}/records`, changes),

  preview: (slug: StockWorkingSlug, file: File) => sendForm<ImportPreview>(`${base(slug)}/imports/preview`, 'file', file),

  sheet: (slug: StockWorkingSlug, importId: string, index: number, headerRow: number) =>
    send<SheetPreview>('post', `${base(slug)}/imports/${importId}/sheet`, { index, headerRow }),

  analyse: (slug: StockWorkingSlug, importId: string, sheets: SheetSelection[]) =>
    send<ImportAnalysis>('post', `${base(slug)}/imports/${importId}/analyse`, { sheets }),

  commit: async (
    slug: StockWorkingSlug,
    importId: string,
    body: { sheets: SheetSelection[]; mode: ImportMode; confirmDuplicateFile?: boolean; confirmOverwrite?: boolean },
  ) => {
    const response = await api.post<{ data: ImportResult }>(`${base(slug)}/imports/${importId}/commit`, body, { timeout: 300_000 })
    return response.data.data
  },

  cancel: (slug: StockWorkingSlug, importId: string) => send<{ cancelled: boolean }>('delete', `${base(slug)}/imports/${importId}`),

  /** Removes all grid rows that were loaded from this committed upload. */
  deleteImportData: (slug: StockWorkingSlug, importId: string) =>
    send<{ deleted: number; filename: string }>('delete', `${base(slug)}/imports/${importId}/data`),

  imports: async (slug: StockWorkingSlug, page = 1, pageSize = 20) => {
    const response = await api.get<{ data: ImportHistoryRow[]; pagination: { page: number; pageSize: number; total: number } }>(
      `${base(slug)}/imports`,
      { params: { page, pageSize } },
    )
    return response.data
  },

  downloadImportFile: (slug: StockWorkingSlug, row: ImportHistoryRow) =>
    download(`${base(slug)}/imports/${row.id}/file`, row.original_filename),

  exportExcel: (slug: StockWorkingSlug, scope: 'all' | 'filtered', filters: StockWorkingFilters) => {
    const stamp = new Date().toISOString().slice(0, 10)
    return download(`${base(slug)}/export.xlsx`, `${slug}-${scope}-${stamp}.xlsx`, { ...filters, scope })
  },
}
