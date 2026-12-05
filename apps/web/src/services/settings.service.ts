import { get, send } from '@/lib/api'

export interface BusinessRules {
  max_discount_percent: number
  sale_void_window_hours: number | null
  return_window_days: number | null
  notify_new_sales: boolean
  receipt_footer: string | null
}

export interface CompanyProfile {
  name: string | null
  legal_name: string | null
  gstin: string | null
  address: string | null
  phone: string | null
  email: string | null
}

export interface BusinessSettings {
  rules: BusinessRules
  company: CompanyProfile
}

export const settingsService = {
  getBusiness: () => get<BusinessSettings>('/settings/business'),
  updateRules: (body: BusinessRules) => send<BusinessRules>('put', '/settings/business-rules', body),
  updateCompany: (body: CompanyProfile) => send<CompanyProfile>('put', '/settings/company-profile', body),
}
