export const COMPLIANCE_DOC_TYPES = [
  'excise_licence',
  'bottling_licence',
  'brand_label_registration',
  'fssai',
  'pollution_control',
  'factory_licence',
  'trade_licence',
  'gst',
  'transport_permit',
  'other',
] as const
export type ComplianceDocType = (typeof COMPLIANCE_DOC_TYPES)[number]

export const COMPLIANCE_DOC_TYPE_LABELS: Record<ComplianceDocType, string> = {
  excise_licence: 'Excise licence',
  bottling_licence: 'Bottling licence',
  brand_label_registration: 'Brand / label registration',
  fssai: 'FSSAI licence',
  pollution_control: 'Pollution control consent',
  factory_licence: 'Factory licence',
  trade_licence: 'Trade licence',
  gst: 'GST registration',
  transport_permit: 'Transport permit',
  other: 'Other',
}

export type ComplianceStatus = 'valid' | 'expiring' | 'expired'

export interface ComplianceDocument {
  id: string
  /** null = company-level record. */
  branch_id: string | null
  doc_type: ComplianceDocType
  title: string
  reference_number: string | null
  issuing_authority: string | null
  issued_on: string | null
  valid_from: string | null
  /** null = no expiry. */
  expires_on: string | null
  renewal_lead_days: number
  notes: string | null
  renewed_from_id: string | null
  is_archived: boolean
  created_by: string | null
  created_at: string
  updated_at: string
  status: ComplianceStatus
  days_to_expiry: number | null
  branch_name: string | null
  created_by_name: string | null
  renewed_from_title: string | null
  renewed_from_expires_on: string | null
  renewed_to_id: string | null
  document_count: number
}

export interface ComplianceHistoryItem {
  id: string
  title: string
  reference_number: string | null
  valid_from: string | null
  expires_on: string | null
  is_archived: boolean
  status: ComplianceStatus
}

export interface ComplianceDocumentDetail extends ComplianceDocument {
  history: ComplianceHistoryItem[]
}

export interface ComplianceSummary {
  valid: number
  expiring: number
  expired: number
  total: number
  upcoming: ComplianceDocument[]
}

export interface ComplianceInput {
  branch_id: string | null
  doc_type: ComplianceDocType
  title: string
  reference_number: string | null
  issuing_authority: string | null
  issued_on: string | null
  valid_from: string | null
  expires_on: string | null
  renewal_lead_days: number
  notes: string | null
}

export interface ComplianceRenewInput {
  reference_number: string | null
  issuing_authority: string | null
  issued_on: string | null
  valid_from: string
  expires_on: string | null
  renewal_lead_days?: number
  notes: string | null
}
