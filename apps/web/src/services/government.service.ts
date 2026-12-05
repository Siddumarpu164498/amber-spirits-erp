import { get, send } from '@/lib/api'
import type {
  GovernmentBrand,
  GovernmentBrandCategory,
  GovernmentMeta,
  GovernmentPeriod,
  GovernmentSheet,
  GovernmentSheetSave,
} from '@/types/government'

export const governmentService = {
  meta: () => get<GovernmentMeta>('/government/meta'),

  periods: () => get<GovernmentPeriod[]>('/government/periods'),

  sheet: (params: { year?: number; month?: number; day?: number; report_id?: string } = {}) =>
    get<GovernmentSheet>('/government/sheet', params),

  saveSheet: (body: GovernmentSheetSave) =>
    send<{ report_id: string; year: number; month: number; day: number; period_label: string; updated_at: string }>(
      'put',
      '/government/sheet',
      body,
    ),

  importSheet: (body: GovernmentSheetSave) =>
    send<{ report_id: string; imported: number; year: number; month: number; day: number }>(
      'post',
      '/government/sheet/import',
      body,
    ),

  deleteSheet: (params: { year: number; month: number; day: number } | { report_id: string }) =>
    send<{ deleted: boolean; report_id: string; year: number; month: number; day: number }>(
      'delete',
      '/government/sheet',
      params,
    ),

  updateBrand: (id: string, body: { category: GovernmentBrandCategory; name?: string; is_active?: boolean }) =>
    send<GovernmentBrand>('patch', `/government/brands/${id}`, body),
}
