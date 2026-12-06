import { Badge } from '@/components/ui/Feedback'
import type { ComplianceDocument, ComplianceDocType } from '@/types/compliance'
import { COMPLIANCE_DOC_TYPE_LABELS } from '@/types/compliance'

export const docTypeLabel = (type: ComplianceDocType) => COMPLIANCE_DOC_TYPE_LABELS[type] ?? type

const plural = (n: number) => `${n} day${n === 1 ? '' : 's'}`

export function expiryText(doc: Pick<ComplianceDocument, 'expires_on' | 'days_to_expiry'>) {
  if (!doc.expires_on || doc.days_to_expiry === null) return 'No expiry'
  const days = doc.days_to_expiry
  if (days < 0) return `Expired ${plural(-days)} ago`
  if (days === 0) return 'Expires today'
  return `in ${plural(days)}`
}

export function ComplianceStatusBadge({ doc }: { doc: Pick<ComplianceDocument, 'status' | 'expires_on' | 'days_to_expiry' | 'is_archived'> }) {
  if (doc.is_archived) return <Badge tone="neutral" dot>Archived</Badge>
  if (doc.status === 'expired') return <Badge tone="danger" dot>Expired</Badge>
  if (doc.status === 'expiring') return <Badge tone="warning" dot>Expiring {expiryText(doc)}</Badge>
  return <Badge tone="success" dot>Valid</Badge>
}

/** Today's date in the browser's local timezone (YYYY-MM-DD). */
export function localToday() {
  const now = new Date()
  const offset = now.getTimezoneOffset() * 60_000
  return new Date(now.getTime() - offset).toISOString().slice(0, 10)
}
