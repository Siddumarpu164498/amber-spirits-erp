import { ApiError, get, getPage, send } from '@/lib/api'
import type {
  Announcement,
  Branch,
  BranchDetail,
  Category,
  ContentPage,
  EnquiryInput,
  PageKey,
  PreviewPayload,
  ProductDetail,
  ProductSummary,
  SitePayload,
} from './types'

export const fetchSite = () => get<SitePayload>('/public/site')

export const fetchContent = <T>(key: PageKey) => get<ContentPage<T>>(`/public/content/${key}`)

export const fetchCategories = () => get<Category[]>('/public/categories')

export const fetchProducts = (params: Record<string, string | number | boolean | undefined>) =>
  getPage<ProductSummary>('/public/products', params)

export const fetchProduct = (id: string) => get<ProductDetail>(`/public/products/${id}`)

export const fetchBranches = () => get<Branch[]>('/public/branches')

export const fetchBranch = (id: string) => get<BranchDetail>(`/public/branches/${id}`)

export const fetchAnnouncements = () => get<Announcement[]>('/public/announcements')

export const fetchAgeStatus = () => get<{ verified: boolean }>('/public/age-verification')

export const submitAgeVerification = (birth_date: string, confirm: true) =>
  send<{ verified: boolean; expires_at: string }>('post', '/public/age-verification', { birth_date, confirm })

export const submitEnquiry = (body: EnquiryInput) => send<{ received: boolean }>('post', '/public/enquiries', body)

/** Draft preview for admins. Returns null when the session lacks permission. */
export async function fetchPreview(): Promise<PreviewPayload | null> {
  try {
    return await get<PreviewPayload>('/website/preview')
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) return null
    throw error
  }
}
