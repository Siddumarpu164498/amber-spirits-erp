import type { OperatingHours } from '@/types'
import type { ProductType } from '@/types/catalog'

export const PAGE_KEYS = [
  'branding',
  'home',
  'about',
  'contact',
  'store_info',
  'terms',
  'privacy',
  'legal',
] as const

export type PageKey = (typeof PAGE_KEYS)[number]
export type PageStatus = 'draft' | 'published' | 'unpublished'
export type AnnouncementKind = 'banner' | 'announcement' | 'offer'
export type AnnouncementStatus = 'draft' | 'published' | 'unpublished'
export type EnquiryStatus = 'new' | 'in_progress' | 'closed'
export type PublicationEntity = 'page' | 'announcement' | 'product' | 'branch' | 'branch_hours' | 'compliance'
export type PublicationAction = 'publish' | 'unpublish' | 'update' | 'request' | 'approve' | 'reject' | 'restore'
export type ProductVisibility = 'published' | 'unpublished' | 'restricted' | 'hidden_type' | 'inactive'
export type PriceBasis = 'mrp' | 'selling_price'
export type BulkProductAction = 'publish' | 'unpublish' | 'feature' | 'unfeature'

export interface ContentBlock {
  title: string
  body: string
}

export interface BrandingContent {
  site_name: string
  tagline: string
  logo_url: string
  footer_text: string
  instagram_url: string
  facebook_url: string
}

export interface HomeContent {
  hero_title: string
  hero_subtitle: string
  hero_image_url: string
  intro_title: string
  intro_body: string
  highlights: ContentBlock[]
  featured_category_ids: string[]
  show_featured_products: boolean
}

export interface AboutContent {
  title: string
  body: string
  image_url: string
  values: ContentBlock[]
}

export interface ContactContent {
  title: string
  intro: string
  phone: string
  email: string
  address: string
  map_url: string
  enquiry_form_enabled: boolean
}

export interface StoreInfoContent {
  title: string
  body: string
}

export interface LegalPageContent {
  title: string
  body: string
  effective_date: string
}

export type PageContent =
  | BrandingContent
  | HomeContent
  | AboutContent
  | ContactContent
  | StoreInfoContent
  | LegalPageContent

export type PageContentMap = {
  branding: BrandingContent
  home: HomeContent
  about: AboutContent
  contact: ContactContent
  store_info: StoreInfoContent
  terms: LegalPageContent
  privacy: LegalPageContent
  legal: LegalPageContent
}

export interface WebsitePageSummary {
  page_key: PageKey
  label: string
  status: PageStatus
  has_unpublished_changes: boolean
  version: number
  published_at: string | null
  draft_updated_at: string | null
}

export interface WebsitePageDetail<K extends PageKey = PageKey> {
  page_key: K
  label: string
  draft: PageContentMap[K]
  published: PageContentMap[K] | null
  status: PageStatus
  has_unpublished_changes: boolean
  version: number
  draft_updated_at: string | null
  draft_updated_by_name: string | null
  published_at: string | null
  published_by_name: string | null
}

export interface PageHistoryEntry {
  id: string
  action: PublicationAction
  version: number | null
  snapshot: unknown
  created_at: string
  user_name: string | null
}

export interface WebsiteCounts {
  products_published: number
  products_active: number
  products_restricted: number
  branches_published: number
  branches_active: number
  pending_hours: number
  new_enquiries: number
  announcements_live: number
  age_verified_30d: number
  age_refused_30d: number
}

export interface PublicationRecord {
  id: string
  entity_type: PublicationEntity
  entity_key: string
  entity_label: string | null
  action: PublicationAction
  version: number | null
  snapshot?: unknown
  created_at: string
  user_name: string | null
}

export interface DryDay {
  date: string
  reason: string
}

export interface RestrictedFeatures {
  online_ordering: false
  online_payment: false
  home_delivery: false
}

export interface ComplianceSettings {
  licence_holder: string
  licence_number: string
  licence_type: string
  licence_state: string
  licence_valid_until: string
  minimum_age: number
  age_verification_hours: number
  catalogue_enabled: boolean
  show_prices: boolean
  price_basis: PriceBasis
  show_alcohol_percentage: boolean
  show_branch_availability: boolean
  offers_enabled: boolean
  hidden_product_types: ProductType[]
  health_warning: string
  prohibited_terms: string[]
  dry_days: DryDay[]
  restricted_features: RestrictedFeatures
}

export type ComplianceInput = Omit<ComplianceSettings, 'restricted_features'>

export interface WebsiteOverview {
  pages: WebsitePageSummary[]
  counts: WebsiteCounts
  recent: PublicationRecord[]
  compliance: ComplianceSettings
}

export interface Announcement {
  id: string
  kind: AnnouncementKind
  title: string
  body: string | null
  image_url: string | null
  link_url: string | null
  branch_id: string | null
  branch_name: string | null
  starts_on: string | null
  ends_on: string | null
  sort_order: number
  status: AnnouncementStatus
  published_by: string | null
  published_at: string | null
  published_by_name: string | null
  created_by: string | null
  created_by_name: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
}

export interface AnnouncementInput {
  kind: AnnouncementKind
  title: string
  body?: string | null
  image_url?: string | null
  link_url?: string | null
  branch_id?: string | null
  starts_on?: string | null
  ends_on?: string | null
  sort_order?: number
}

export interface SpecialClosure {
  date: string
  reason: string
}

export interface WebsiteBranch {
  id: string
  name: string
  code: string
  address_line: string
  city: string | null
  state: string | null
  postal_code: string | null
  phone: string
  email: string | null
  status: string
  operating_hours: Partial<OperatingHours> | null
  is_published: boolean
  public_description: string | null
  latitude: number | string | null
  longitude: number | string | null
  map_url: string | null
  show_availability: boolean
  public_hours: OperatingHours | null
  pending_hours: OperatingHours | null
  pending_note: string | null
  pending_requested_at: string | null
  pending_requested_by_name: string | null
  special_closures: SpecialClosure[]
  published_at: string | null
}

export interface WebsiteBranchUpdate {
  is_published?: boolean
  public_description?: string | null
  latitude?: number | null
  longitude?: number | null
  map_url?: string | null
  show_availability?: boolean
  special_closures?: SpecialClosure[]
}

export interface WebsiteProduct {
  id: string
  sku: string
  name: string
  brand: string | null
  product_type: ProductType
  volume_ml: number | null
  image_url: string | null
  is_active: boolean
  mrp: number
  selling_price: number
  category_id: string | null
  category_name: string | null
  category_active: boolean | null
  is_published: boolean
  public_description: string | null
  is_featured: boolean
  sort_order: number
  is_restricted: boolean
  restriction_note: string | null
  published_at: string | null
  type_hidden: boolean
}

export interface WebsiteProductUpdate {
  is_published?: boolean
  public_description?: string | null
  is_featured?: boolean
  sort_order?: number
  is_restricted?: boolean
  restriction_note?: string | null
}

export interface BulkProductResult {
  updated: number
  failed: { id: string; ok: boolean; message?: string }[]
}

export interface WebsiteEnquiry {
  id: string
  name: string
  email: string | null
  phone: string | null
  subject: string | null
  message: string
  status: EnquiryStatus
  branch_id: string | null
  branch_name: string | null
  handled_at: string | null
  handled_by_name: string | null
  created_at: string
}

export interface HoursSubmitResult {
  outcome: 'applied' | 'pending'
  branch: WebsiteBranch
}
