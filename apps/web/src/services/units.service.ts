import { get, send } from '@/lib/api'
import type { UnitsMeta, UnitsSheet, UnitsSheetSave } from '@/types/units'

export const unitsService = {
  meta: () => get<UnitsMeta>('/units/meta'),

  sheet: (params: { branch_id?: string; report_date?: string } = {}) =>
    get<UnitsSheet>('/units/sheet', params),

  saveSheet: (body: UnitsSheetSave) =>
    send<{ report_id: string; branch_id: string; report_date: string }>('put', '/units/sheet', body),
}
