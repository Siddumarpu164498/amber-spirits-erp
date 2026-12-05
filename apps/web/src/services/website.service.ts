import { get, getPage, send, sendForm } from '@/lib/api'
import type { OperatingHours } from '@/types'
import type {
  Announcement,
  AnnouncementInput,
  AnnouncementKind,
  AnnouncementStatus,
  BulkProductAction,
  BulkProductResult,
  ComplianceInput,
  ComplianceSettings,
  EnquiryStatus,
  HoursSubmitResult,
  PageHistoryEntry,
  PageKey,
  PublicationEntity,
  PublicationRecord,
  WebsiteBranch,
  WebsiteBranchUpdate,
  WebsiteEnquiry,
  WebsiteOverview,
  WebsitePageDetail,
  WebsiteProduct,
  WebsiteProductUpdate,
  ProductVisibility,
} from '@/types/website'

export const websiteService = {
  overview: () => get<WebsiteOverview>('/website/overview'),

  listContent: () => get<WebsitePageDetail[]>('/website/content'),

  getContent: <K extends PageKey>(key: K) => get<WebsitePageDetail<K>>(`/website/content/${key}`),

  saveDraft: <K extends PageKey>(key: K, content: WebsitePageDetail<K>['draft']) =>
    send<WebsitePageDetail<K>>('put', `/website/content/${key}`, { content }),

  publishPage: (key: PageKey) => send<WebsitePageDetail>('post', `/website/content/${key}/publish`),

  unpublishPage: (key: PageKey) => send<WebsitePageDetail>('post', `/website/content/${key}/unpublish`),

  pageHistory: (key: PageKey) => get<PageHistoryEntry[]>(`/website/content/${key}/history`),

  restorePage: (key: PageKey, publication_id: string) =>
    send<WebsitePageDetail>('post', `/website/content/${key}/restore`, { publication_id }),

  preview: () => get<unknown>('/website/preview'),

  uploadImage: (file: File) => sendForm<{ url: string }>('/website/images', 'image', file),

  listAnnouncements: (params: { kind?: AnnouncementKind; status?: AnnouncementStatus } = {}) =>
    get<Announcement[]>('/website/announcements', params),

  createAnnouncement: (body: AnnouncementInput) => send<Announcement>('post', '/website/announcements', body),

  updateAnnouncement: (id: string, body: AnnouncementInput) =>
    send<Announcement>('put', `/website/announcements/${id}`, body),

  publishAnnouncement: (id: string) => send<Announcement>('post', `/website/announcements/${id}/publish`),

  unpublishAnnouncement: (id: string) => send<Announcement>('post', `/website/announcements/${id}/unpublish`),

  deleteAnnouncement: (id: string) => send<{ id: string }>('delete', `/website/announcements/${id}`),

  listProducts: (params: {
    search?: string
    category_id?: string
    visibility?: ProductVisibility
    page?: number
    pageSize?: number
  } = {}) => getPage<WebsiteProduct>('/website/products', params),

  updateProduct: (id: string, body: WebsiteProductUpdate) =>
    send<WebsiteProduct>('put', `/website/products/${id}`, body),

  bulkProducts: (product_ids: string[], action: BulkProductAction) =>
    send<BulkProductResult>('post', '/website/products/bulk', { product_ids, action }),

  listBranches: (params: { branch_id?: string } = {}) => get<WebsiteBranch[]>('/website/branches', params),

  updateBranch: (id: string, body: WebsiteBranchUpdate) =>
    send<WebsiteBranch>('put', `/website/branches/${id}`, body),

  submitHours: (id: string, hours: OperatingHours, note?: string | null) =>
    send<HoursSubmitResult>('post', `/website/branches/${id}/hours`, { hours, note: note ?? null }),

  approveHours: (id: string) => send<WebsiteBranch>('post', `/website/branches/${id}/hours/approve`, {}),

  rejectHours: (id: string, reason?: string | null) =>
    send<WebsiteBranch>('post', `/website/branches/${id}/hours/reject`, { reason: reason ?? null }),

  getCompliance: () => get<ComplianceSettings>('/website/compliance'),

  updateCompliance: (body: ComplianceInput) => send<ComplianceSettings>('put', '/website/compliance', body),

  listEnquiries: (params: {
    status?: EnquiryStatus
    search?: string
    page?: number
    pageSize?: number
    branch_id?: string
  } = {}) => getPage<WebsiteEnquiry>('/website/enquiries', params),

  updateEnquiry: (id: string, status: EnquiryStatus) =>
    send<{ id: string; status: EnquiryStatus }>('patch', `/website/enquiries/${id}`, { status }),

  listHistory: (params: {
    entity_type?: PublicationEntity
    entity_key?: string
    page?: number
    pageSize?: number
  } = {}) => getPage<PublicationRecord>('/website/history', params),
}
