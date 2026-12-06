import { api, get, send } from '@/lib/api'
import type {
  Achievement,
  AchievementBasis,
  BeatVisit,
  BeatVisitInput,
  BeatVisitPatch,
  DepotSalesTarget,
  DepotSalesTargetInput,
  SalesTargetsMeta,
  TargetListResponse,
  VisitListResponse,
} from '@/types/sales-targets'

type Params = Record<string, string | number | undefined>

export const salesTargetsService = {
  meta: () => get<SalesTargetsMeta>('/sales-targets/meta'),

  targets: async (params: Params = {}) => {
    const response = await api.get<TargetListResponse>('/sales-targets/targets', { params })
    return response.data
  },

  createTarget: (body: DepotSalesTargetInput) => send<DepotSalesTarget>('post', '/sales-targets/targets', body),

  updateTarget: (id: string, body: Partial<DepotSalesTargetInput>) =>
    send<DepotSalesTarget>('patch', `/sales-targets/targets/${id}`, body),

  removeTarget: (id: string) => send<{ id: string }>('delete', `/sales-targets/targets/${id}`),

  copyTargets: (body: { from_year: number; from_month: number; to_year: number; to_month: number }) =>
    send<{ copied: number; skipped: number; source: number }>('post', '/sales-targets/targets/copy', body),

  achievement: (params: { year: number; month: number; basis?: AchievementBasis; depot_id?: string; user_id?: string }) =>
    get<Achievement>('/sales-targets/achievement', params),

  visits: async (params: Params = {}) => {
    const response = await api.get<VisitListResponse>('/sales-targets/visits', { params })
    return response.data
  },

  createVisit: (body: BeatVisitInput) => send<BeatVisit>('post', '/sales-targets/visits', body),

  updateVisit: (id: string, body: BeatVisitPatch) => send<BeatVisit>('patch', `/sales-targets/visits/${id}`, body),

  completeVisit: (id: string, body: { outcome: string; outlet_name?: string | null; follow_up_date?: string | null }) =>
    send<BeatVisit>('post', `/sales-targets/visits/${id}/complete`, body),

  removeVisit: (id: string) => send<{ id: string }>('delete', `/sales-targets/visits/${id}`),
}
