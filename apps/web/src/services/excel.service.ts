import { download, get, getPage, send, sendForm } from '@/lib/api'
import type {
  ExcelImportDetail,
  ExcelImportRow,
  ExcelImportSummary,
  ExcelImportType,
  ExcelPreviewResult,
  ExcelValidateResult,
  ImportOptions,
  ImportStatus,
  ImportType,
  RowStatus,
} from '@/types/excel'

export const excelService = {
  types: () => get<ExcelImportType[]>('/excel/types'),

  downloadTemplate: (type: ImportType) => download(`/excel/templates/${type}`, `${type}-import-template.xlsx`),

  list: (params: {
    page?: number
    pageSize?: number
    branch_id?: string
    import_type?: ImportType
    status?: ImportStatus
    search?: string
  } = {}) => getPage<ExcelImportSummary>('/excel', params),

  preview: (file: File, fields: { import_type: ImportType; branch_id?: string; sheet_name?: string }) =>
    sendForm<ExcelPreviewResult>('/excel/preview', 'file', file, {
      import_type: fields.import_type,
      branch_id: fields.branch_id,
      sheet_name: fields.sheet_name,
    }),

  validate: (id: string, body: { column_mapping: Record<string, string | null>; options?: ImportOptions }) =>
    send<ExcelValidateResult>('post', `/excel/${id}/validate`, body),

  get: (id: string) => get<ExcelImportDetail>(`/excel/${id}`),

  rows: (id: string, params: { page?: number; pageSize?: number; status?: RowStatus } = {}) =>
    getPage<ExcelImportRow>(`/excel/${id}/rows`, params),

  import: (id: string, body: { duplicate_strategy: 'skip' | 'update'; confirm_overwrite?: boolean }) =>
    send<ExcelImportSummary>('post', `/excel/${id}/import`, body),

  downloadErrorReport: (id: string, fileName?: string) =>
    download(`/excel/${id}/error-report`, fileName ?? `import-errors-${id}.xlsx`),

  cancel: (id: string) => send<{ id: string }>('post', `/excel/${id}/cancel`),
}
