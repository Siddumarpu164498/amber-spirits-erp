import type { SizeCode } from '@/types/stocks'

export const SIZE_LABEL: Record<SizeCode, string> = {
  L: 'L · 1000 ml',
  Q: 'Q · 750 ml',
  P: 'P · 375 ml',
  N: 'N · 180 ml',
  D: 'D · 90 ml',
}

export const MATERIAL_OPTIONS = [
  'Bottles',
  'Caps',
  'Front Labels',
  'Back Labels',
  'Labels',
  'CC Boxes',
  'Monocartons',
  'BOPP 65 M',
  'BOPP 650 M',
]

export const PAYMENT_TERMS = ['100% Advance', '15days from date of invoice', '30days from Invoice', '45days from invoice', '60days from invoice']

export const today = () => new Date().toLocaleDateString('en-CA')

export const num = (value: string | number | null | undefined) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/** Indian-style amount in words, e.g. 158356 → "Rupees One Lakh Fifty Eight Thousand Three Hundred and Fifty Six only". */
export function amountInWords(value: number) {
  const n = Math.round(value || 0)
  if (n <= 0) return 'Rupees Zero only'
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
  const two = (v: number) => (v < 20 ? ones[v] : tens[Math.floor(v / 10)] + (v % 10 ? ` ${ones[v % 10]}` : ''))
  const three = (v: number) => {
    const h = Math.floor(v / 100)
    const r = v % 100
    return (h ? `${ones[h]} Hundred${r ? ' and ' : ''}` : '') + (r ? two(r) : '')
  }
  const parts: string[] = []
  const crore = Math.floor(n / 1e7)
  const lakh = Math.floor((n % 1e7) / 1e5)
  const thousand = Math.floor((n % 1e5) / 1e3)
  const rest = n % 1e3
  if (crore) parts.push(`${two(crore)} Crore`)
  if (lakh) parts.push(`${two(lakh)} Lakh`)
  if (thousand) parts.push(`${two(thousand)} Thousand`)
  if (rest) parts.push(three(rest))
  return `Rupees ${parts.join(' ')} only`
}
