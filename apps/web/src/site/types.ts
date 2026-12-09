import type { DayKey } from './base'

export type PageKey =
  | 'branding'
  | 'home'
  | 'about'
  | 'contact'
  | 'store_info'
  | 'terms'
  | 'privacy'
  | 'legal'

export interface BrandingContent {
  site_name?: string | null
  tagline?: string
  logo_url?: string
  footer_text?: string
  instagram_url?: string
  facebook_url?: string
}

export interface HomeContent {
  hero_title?: string
  hero_subtitle?: string
  hero_image_url?: string
  intro_title?: string
  intro_body?: string
  highlights?: { title: string; body: string }[]
  featured_category_ids?: string[]
  show_featured_products?: boolean
}

export interface AboutContent {
  title?: string
  body?: string
  image_url?: string
  values?: { title: string; body: string }[]
}

export interface ContactContent {
  title?: string
  intro?: string
  phone?: string
  email?: string
  address?: string
  map_url?: string
  enquiry_form_enabled?: boolean
}

export interface LegalPageContent {
  title?: string
  body?: string
  effective_date?: string
}

export interface StoreInfoContent {
  title?: string
  body?: string
}

export interface LicenceInfo {
  holder: string | null
  number: string | null
  type: string | null
  state: string | null
  valid_until: string | null
}

export interface DryDay {
  date: string
  reason: string
}

export interface ComplianceInfo {
  minimum_age: number
  health_warning: string
  catalogue_enabled: boolean
  show_prices: boolean
  show_branch_availability: boolean
  offers_enabled: boolean
  dry_day_today: DryDay | null
  upcoming_dry_days: DryDay[]
  licence: LicenceInfo
  online_ordering: false
  online_payment: false
  home_delivery: false
}

export interface Announcement {
  id: string
  kind: 'banner' | 'announcement' | 'offer'
  title: string
  body: string | null
  image_url: string | null
  link_url: string | null
  starts_on: string | null
  ends_on: string | null
  branch_id: string | null
  branch_name: string | null
  status?: string
}

export interface SitePayload {
  branding: BrandingContent
  home: HomeContent | null
  contact: ContactContent | null
  published_pages: string[]
  compliance: ComplianceInfo
  announcements: Announcement[]
  timezone: string
  version: number
}

export interface PreviewPayload {
  preview: true
  branding: BrandingContent
  home: HomeContent | null
  contact: ContactContent | null
  pages: Partial<Record<PageKey, unknown>>
  announcements: Announcement[]
}

export interface ContentPage<T> {
  key: string
  content: T
  published_at: string
}

export interface Category {
  id: string
  name: string
  description: string | null
  product_count: number
}

export interface ProductSummary {
  id: string
  name: string
  brand: string | null
  product_type: string
  volume_ml: number | null
  unit: string | null
  country_of_origin: string | null
  vintage_year: number | null
  image_url: string | null
  alcohol_percentage: number | null
  price: number | null
  description: string | null
  is_featured: boolean
  category_id: string | null
  category_name: string | null
  /** Stock in at least one published branch; null when public availability is switched off. */
  in_stock: boolean | null
}

export interface ProductAvailability {
  branch_id: string
  branch_name: string
  city: string | null
  in_stock: boolean
}

export interface ProductDetail extends ProductSummary {
  variants: { id: string; name: string; volume_ml: number | null; price: number | null }[]
  related: ProductSummary[]
  availability: ProductAvailability[] | null
}

export interface DayHours {
  closed: boolean
  open: string
  close: string
}

export type BranchHours = Partial<Record<DayKey, DayHours>> | null

export interface Branch {
  id: string
  name: string
  address_line: string | null
  city: string | null
  state: string | null
  postal_code: string | null
  phone: string | null
  email: string | null
  license_number: string | null
  description: string | null
  latitude: number | null
  longitude: number | null
  map_url: string | null
  hours: BranchHours
  special_closures: { date: string; reason: string }[]
}

export interface BranchDetail extends Branch {
  announcements: Announcement[]
}

export interface EnquiryInput {
  name: string
  email?: string
  phone?: string
  subject?: string
  message: string
  branch_id?: string
  website: string
}
