import { escapeHtml, printHtml } from '@/lib/export'
import { formatCurrency, formatDateTime } from '@/lib/format'
import type { SaleDetail } from '@/types/sales'

const money = (n: number) => formatCurrency(n).replace(/₹/g, 'Rs. ')
const pct = (n: number) => `${Number(n.toFixed(2))}%`

/** GST tax invoice / receipt print for a loaded sale. Company details come from Settings → Business. */
export function printSaleReceipt(sale: SaleDetail, footer?: string | null) {
  const company = sale.company
  const tradeName = company.name || company.legal_name || sale.branch_name
  const legalName = company.legal_name && company.legal_name !== tradeName ? company.legal_name : null
  const lines = sale.items
    .map((item) => {
      const name = escapeHtml(item.product_name)
      const meta = [item.sku, item.hsn_code ? `HSN ${item.hsn_code}` : 'HSN —', `GST ${pct(item.tax_rate)}`]
        .filter(Boolean)
        .map((part) => escapeHtml(String(part)))
        .join(' · ')
      return `<tr>
        <td>${name}<div class="muted">${meta}</div></td>
        <td class="r">${item.quantity}</td>
        <td class="r">${money(item.unit_price)}</td>
        <td class="r">${money(item.line_total)}</td>
      </tr>`
    })
    .join('')

  const tax = sale.tax_summary
  const taxRows = (tax?.rows ?? [])
    .map(
      (row) => `<tr>
        <td>${pct(row.rate)}</td>
        <td class="r">${money(row.taxable)}</td>
        <td class="r">${money(row.cgst)}</td>
        <td class="r">${money(row.sgst)}</td>
        <td class="r">${money(row.total)}</td>
      </tr>`,
    )
    .join('')
  const taxTable = tax && tax.rows.length
    ? `<div class="rule"></div>
    <div class="center muted" style="margin-bottom:4px">GST summary (intra-state: CGST + SGST)</div>
    <table class="tax">
      <tr class="muted"><td>Rate</td><td class="r">Taxable</td><td class="r">CGST</td><td class="r">SGST</td><td class="r">Total</td></tr>
      ${taxRows}
      <tr class="tot"><td>Total</td><td class="r">${money(tax.taxable)}</td><td class="r">${money(tax.cgst)}</td><td class="r">${money(tax.sgst)}</td><td class="r">${money(tax.total)}</td></tr>
    </table>`
    : ''

  const payments = sale.payments
    .filter((p) => p.status !== 'void')
    .map(
      (p) =>
        `<tr><td>${escapeHtml(p.method)}${p.reference ? ` · ${escapeHtml(p.reference)}` : ''}</td><td class="r">${money(p.direction === 'out' ? -p.amount : p.amount)}</td></tr>`,
    )
    .join('')

  const cheques = sale.cheques
    .map(
      (c) =>
        `<tr><td>Cheque #${escapeHtml(c.cheque_number)} · ${escapeHtml(c.bank_name)} (${escapeHtml(c.status)})</td><td class="r">${money(c.amount)}</td></tr>`,
    )
    .join('')

  printHtml(`Tax invoice ${sale.invoice_number}`, `
    <style>
      body{font-family:ui-monospace,Consolas,monospace;max-width:380px;margin:0 auto;font-size:12px}
      h1{font-size:15px;text-align:center;margin:0 0 4px}
      h2{font-size:12px;text-align:center;margin:6px 0 0;letter-spacing:.08em}
      .center{text-align:center}.muted{color:#71717a;font-size:10px}.r{text-align:right}
      table{width:100%;border-collapse:collapse} td{padding:3px 0;vertical-align:top}
      table.tax td{padding:2px 0;font-size:10px}
      .rule{border-top:1px dashed #a1a1aa;margin:8px 0}
      .tot td{font-weight:700;padding-top:4px}
    </style>
    <h1>${escapeHtml(tradeName)}</h1>
    <div class="center muted">
      ${legalName ? `${escapeHtml(legalName)}<br/>` : ''}
      ${company.address ? `${escapeHtml(company.address)}<br/>` : ''}
      ${company.phone ? `Ph: ${escapeHtml(company.phone)}<br/>` : ''}
      ${company.email ? `${escapeHtml(company.email)}<br/>` : ''}
      ${company.gstin ? `<strong>GSTIN: ${escapeHtml(company.gstin)}</strong>` : 'GSTIN: not set (Settings → Business)'}
    </div>
    <div class="center" style="margin-top:6px">
      <strong>${escapeHtml(sale.branch_name)}</strong>
      ${sale.branch_address || sale.branch_city ? `<div class="muted">${escapeHtml([sale.branch_address, sale.branch_city].filter(Boolean).join(', '))}</div>` : ''}
      ${sale.branch_phone ? `<div class="muted">Ph: ${escapeHtml(sale.branch_phone)}</div>` : ''}
      ${sale.branch_license ? `<div class="muted">Licence: ${escapeHtml(sale.branch_license)}</div>` : ''}
    </div>
    <h2>TAX INVOICE</h2>
    <div class="rule"></div>
    <table>
      <tr><td>Invoice</td><td class="r"><strong>${escapeHtml(sale.invoice_number)}</strong></td></tr>
      <tr><td>Date</td><td class="r">${escapeHtml(formatDateTime(sale.sale_date))}</td></tr>
      <tr><td>Cashier</td><td class="r">${escapeHtml(sale.cashier_name ?? '—')}</td></tr>
      <tr><td>Customer</td><td class="r">${escapeHtml(sale.customer_name ?? 'Walk-in')}</td></tr>
      <tr><td>Status</td><td class="r">${escapeHtml(sale.status)} / ${escapeHtml(sale.payment_status)}</td></tr>
    </table>
    <div class="rule"></div>
    <table>
      <tr class="muted"><td>Item</td><td class="r">Qty</td><td class="r">Rate</td><td class="r">Amount</td></tr>
      ${lines}
    </table>
    ${taxTable}
    <div class="rule"></div>
    <table>
      <tr><td>Subtotal</td><td class="r">${money(sale.subtotal)}</td></tr>
      ${sale.discount_amount > 0 ? `<tr><td>Discount</td><td class="r">-${money(sale.discount_amount)}</td></tr>` : ''}
      ${tax ? `<tr><td>Taxable value</td><td class="r">${money(tax.taxable)}</td></tr>
      <tr><td>CGST</td><td class="r">${money(tax.cgst)}</td></tr>
      <tr><td>SGST</td><td class="r">${money(tax.sgst)}</td></tr>` : `<tr><td>Tax</td><td class="r">${money(sale.tax_amount)}</td></tr>`}
      <tr class="tot"><td>Total</td><td class="r">${money(sale.total_amount)}</td></tr>
      ${sale.refunded_amount > 0 ? `<tr><td>Refunded</td><td class="r">-${money(sale.refunded_amount)}</td></tr>` : ''}
      <tr><td>Paid</td><td class="r">${money(sale.paid_amount)}</td></tr>
      ${sale.balance_due > 0 ? `<tr class="tot"><td>Balance due</td><td class="r">${money(sale.balance_due)}</td></tr>` : ''}
    </table>
    ${(payments || cheques) ? `<div class="rule"></div><table>${payments}${cheques}</table>` : ''}
    ${sale.notes ? `<div class="rule"></div><div class="muted">Note: ${escapeHtml(sale.notes)}</div>` : ''}
    ${footer ? `<div class="rule"></div><div class="center muted">${escapeHtml(footer)}</div>` : ''}
    <div class="rule"></div>
    <div class="center muted">Thank you</div>
  `)
}
