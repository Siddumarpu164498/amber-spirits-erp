import { get, getPage, send } from '@/lib/api'
import type {
  ComplianceDocument,
  ComplianceDocumentDetail,
  ComplianceInput,
  ComplianceRenewInput,
  ComplianceSummary,
} from '@/types/compliance'

type ListParams = Record<string, string | number | boolean | undefined | null>

export const complianceService = {
  list: (params: ListParams = {}) => getPage<ComplianceDocument>('/compliance', params),

  summary: (params: ListParams = {}) => get<ComplianceSummary>('/compliance/summary', params),

  get: (id: string) => get<ComplianceDocumentDetail>(`/compliance/${id}`),

  create: (body: ComplianceInput) => send<ComplianceDocument>('post', '/compliance', body),

  update: (id: string, body: Partial<ComplianceInput>) => send<ComplianceDocument>('patch', `/compliance/${id}`, body),

  renew: (id: string, body: ComplianceRenewInput) => send<ComplianceDocument>('post', `/compliance/${id}/renew`, body),

  archive: (id: string, archived = true) => send<ComplianceDocument>('post', `/compliance/${id}/archive`, { archived }),

  remove: (id: string) => send<{ id: string }>('delete', `/compliance/${id}`),
}
