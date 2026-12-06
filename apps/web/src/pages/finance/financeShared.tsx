import type { ReactNode } from 'react'
import { useTheme } from '@/context/ThemeContext'
import { EmptyState } from '@/components/ui/Feedback'
import { escapeHtml, printHtml } from '@/lib/export'
import { formatCurrency } from '@/lib/format'
import type { ReceiptDetail } from '@/types/finance'

export const PIE_COLORS = ['#d4af37', '#d4af37', '#0ea5e9', '#10b981', '#8b5cf6', '#f97316', '#64748b']

export function useChartColors() {
  const { resolved } = useTheme()
  const dark = resolved === 'dark'
  return {
    grid: dark ? 'rgba(255,255,255,0.06)' : '#f4f4f5',
    axis: dark ? '#a1a1aa' : '#71717a',
    tooltipBg: dark ? '#18181b' : '#ffffff',
    tooltipBorder: dark ? 'rgba(255,255,255,0.1)' : '#e4e4e7',
    text: dark ? '#e4e4e7' : '#27272a',
  }
}

export function ChartEmpty({ icon, title, description }: { icon: ReactNode; title: string; description: string }) {
  return (
    <div className="flex h-full items-center justify-center">
      <EmptyState className="py-0" icon={icon} title={title} description={description} />
    </div>
  )
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

function twoDigits(n: number) {
  if (n < 20) return ONES[n]
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`.trim()
}

function threeDigits(n: number) {
  if (n < 100) return twoDigits(n)
  return `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${twoDigits(n % 100)}` : ''}`.trim()
}

/** Indian numbering: crore / lakh / thousand. */
export function amountInWords(amount: number) {
  const rupees = Math.floor(Math.abs(amount))
  const paise = Math.round((Math.abs(amount) - rupees) * 100)
  if (rupees === 0 && paise === 0) return 'Zero Rupees Only'

  const crore = Math.floor(rupees / 10_000_000)
  const lakh = Math.floor((rupees % 10_000_000) / 100_000)
  const thousand = Math.floor((rupees % 100_000) / 1000)
  const hundred = rupees % 1000

  const parts: string[] = []
  if (crore) parts.push(`${threeDigits(crore)} Crore`)
  if (lakh) parts.push(`${threeDigits(lakh)} Lakh`)
  if (thousand) parts.push(`${threeDigits(thousand)} Thousand`)
  if (hundred) parts.push(threeDigits(hundred))

  let text = `${parts.join(' ')} Rupees`
  if (paise) text += ` and ${twoDigits(paise)} Paise`
  return `${text} Only`
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10)
}

export function printReceipt(receipt: ReceiptDetail) {
  const company = receipt.company
  const companyName = company.legal_name || company.name || receipt.branch_name
  const voided = receipt.payment_status === 'void' || (receipt.notes ?? '').toUpperCase().includes('VOID')
  const html = `
    <div style="position:relative;max-width:640px;margin:0 auto">
      ${voided ? '<div style="position:absolute;inset:40% 0;text-align:center;font-size:64px;font-weight:700;color:rgba(185,28,28,0.18);transform:rotate(-18deg);letter-spacing:0.2em">VOID</div>' : ''}
      <div style="text-align:center;margin-bottom:16px">
        <h1 style="margin:0;font-size:20px">${escapeHtml(companyName)}</h1>
        ${company.address || receipt.branch_address ? `<p class="muted">${escapeHtml([company.address, receipt.branch_address].filter(Boolean).join(' · '))}</p>` : ''}
        ${company.gstin ? `<p class="muted">GSTIN: ${escapeHtml(company.gstin)}</p>` : ''}
        <p class="muted">${escapeHtml([company.phone || receipt.branch_phone, company.email].filter(Boolean).join(' · '))}</p>
      </div>
      <h2 style="margin:0 0 8px;font-size:16px">Payment Receipt</h2>
      <table>
        <tr><th>Receipt no.</th><td>${escapeHtml(receipt.receipt_number)}</td></tr>
        <tr><th>Date</th><td>${escapeHtml(receipt.issued_date)}</td></tr>
        <tr><th>Branch</th><td>${escapeHtml(receipt.branch_name)} (${escapeHtml(receipt.branch_code)})</td></tr>
        <tr><th>Received from</th><td>${escapeHtml(receipt.issued_to || receipt.party_name || '—')}</td></tr>
        <tr><th>Invoice</th><td>${escapeHtml(receipt.invoice_number || '—')}</td></tr>
        <tr><th>Method</th><td>${escapeHtml((receipt.payment_method ?? '—').replace(/_/g, ' '))}</td></tr>
        <tr><th>Reference</th><td>${escapeHtml(receipt.reference || '—')}</td></tr>
        <tr><th>Amount</th><td style="font-size:16px;font-weight:700">${escapeHtml(formatCurrency(receipt.amount))}</td></tr>
        <tr><th>In words</th><td>${escapeHtml(amountInWords(receipt.amount))}</td></tr>
        ${receipt.notes ? `<tr><th>Notes</th><td>${escapeHtml(receipt.notes)}</td></tr>` : ''}
        <tr><th>Issued by</th><td>${escapeHtml(receipt.employee_name || '—')}</td></tr>
      </table>
      ${voided ? '<p style="margin-top:16px;color:#b91c1c;font-weight:600">This receipt has been voided and is not valid for payment.</p>' : ''}
    </div>`
  printHtml(`Receipt ${receipt.receipt_number}`, html)
}
