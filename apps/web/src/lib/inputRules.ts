/**
 * Typing rules for form fields, applied by the shared <Input> component.
 * The API enforces the same rules (apps/api/src/lib/validation.ts); these give instant feedback
 * so users cannot type letters into numbers, digits into names, or text into phone numbers.
 */

export type InputKind = 'text' | 'number' | 'decimal' | 'phone' | 'person'

/** Characters each kind accepts (checked per typed character). */
const ALLOWED: Record<Exclude<InputKind, 'text'>, RegExp> = {
  number: /^[0-9.-]$/,
  decimal: /^[0-9.]$/,
  phone: /^[0-9+\-\s()]$/,
  person: /^[\p{L}\p{M}\s.'-]$/u,
}

/** Removes every character a kind does not accept (used for paste / autofill). */
export function sanitize(kind: InputKind, value: string, allowNegative = true): string {
  if (kind === 'text') return value
  let out = Array.from(value).filter((ch) => ALLOWED[kind].test(ch)).join('')
  if (kind === 'number' || kind === 'decimal') {
    const negative = allowNegative && kind === 'number' && out.trimStart().startsWith('-')
    out = out.replace(/-/g, '')
    const [whole, ...rest] = out.split('.')
    out = rest.length ? `${whole}.${rest.join('')}` : whole
    if (negative) out = `-${out}`
  }
  if (kind === 'phone') out = out.slice(0, 20)
  return out
}

/** Whether a single typed character is allowed for the kind. */
export function isAllowedChar(kind: InputKind, ch: string, allowNegative = true): boolean {
  if (kind === 'text') return true
  if (ch === '-' && (kind === 'number' || kind === 'decimal') && !allowNegative) return false
  return ALLOWED[kind].test(ch)
}

/** Picks the rule for a field from its explicit kind, type and label. */
export function resolveKind(
  kind: InputKind | undefined,
  type: string | undefined,
  label: string | undefined,
  inputMode?: string,
): InputKind {
  if (kind) return kind
  if (type === 'number') return 'number'
  if (inputMode === 'decimal' || inputMode === 'numeric') return 'decimal'
  if (type === 'tel') return 'phone'
  if (label && /^(phone|mobile|contact number|whatsapp|alternate phone)\b/i.test(label.trim())) return 'phone'
  if (label && /^(full name|contact person|driver name|customer name|employee name)$/i.test(label.trim())) return 'person'
  return 'text'
}
