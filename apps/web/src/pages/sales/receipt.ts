import { escapeHtml, printHtml } from '@/lib/export'
import { formatCurrency, formatDateTime } from '@/lib/format'
import type { SaleDetail } from '@/types/sales'

/** Thermal-style receipt / invoice print for a loaded sale. */
export function printSaleReceipt(sale: SaleDetail, footer?: string | null) {
  const company = sale.company
  const companyName = company.name || company.legal_name || 'Amber Spirits Pvt. Ltd.'
  const lines = sale.items
    .map((item) => {
      const name = escapeHtml(item.product_name)
      const qty = item.quantity
      const total = formatCurrency(item.line_total).replace(/₹/g, 'Rs. ')
      return `<tr>
        <td>${name}${item.sku ? `<div class="muted">${escapeHtml(item.sku)}</div>` : ''}</td>
        <td class="r">${qty}</td>
        <td class="r">${total}</td>
      </tr>`
    })
    .join('')

  const payments = sale.payments
    .filter((p) => p.status !== 'void')
    .map(
      (p) =>
        `<tr><td>${escapeHtml(p.method)}${p.reference ? ` · ${escapeHtml(p.reference)}` : ''}</td><td class="r">${formatCurrency(p.direction === 'out' ? -p.amount : p.amount).replace(/₹/g, 'Rs. ')}</td></tr>`,
    )
    .join('')

  const cheques = sale.cheques
    .map(
      (c) =>
        `<tr><td>Cheque #${escapeHtml(c.cheque_number)} · ${escapeHtml(c.bank_name)} (${escapeHtml(c.status)})</td><td class="r">${formatCurrency(c.amount).replace(/₹/g, 'Rs. ')}</td></tr>`,
    )
    .join('')

  printHtml(`Receipt ${sale.invoice_number}`, `
    <style>
      body{font-family:ui-monospace,Consolas,monospace;max-width:320px;margin:0 auto;font-size:12px}
      h1{font-size:15px;text-align:center;margin:0 0 4px}
      .center{text-align:center}.muted{color:#71717a;font-size:10px}.r{text-align:right}
      table{width:100%;border-collapse:collapse} td{padding:3px 0;vertical-align:top}
      .rule{border-top:1px dashed #a1a1aa;margin:8px 0}
      .tot td{font-weight:700;padding-top:4px}
    </style>
    <h1>${escapeHtml(companyName)}</h1>
    <div class="center muted">
      ${company.address ? `${escapeHtml(company.address)}<br/>` : ''}
      ${company.phone ? `Ph: ${escapeHtml(company.phone)}<br/>` : ''}
      ${company.gstin ? `GSTIN: ${escapeHtml(company.gstin)}<br/>` : ''}
    </div>
    <div class="center" style="margin-top:6px">
      <strong>${escapeHtml(sale.branch_name)}</strong>
      ${sale.branch_address || sale.branch_city ? `<div class="muted">${escapeHtml([sale.branch_address, sale.branch_city].filter(Boolean).join(', '))}</div>` : ''}
      ${sale.branch_phone ? `<div class="muted">Ph: ${escapeHtml(sale.branch_phone)}</div>` : ''}
      ${sale.branch_license ? `<div class="muted">Licence: ${escapeHtml(sale.branch_license)}</div>` : ''}
    </div>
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
      <tr class="muted"><td>Item</td><td class="r">Qty</td><td class="r">Amount</td></tr>
      ${lines}
    </table>
    <div class="rule"></div>
    <table>
      <tr><td>Subtotal</td><td class="r">${formatCurrency(sale.subtotal).replace(/₹/g, 'Rs. ')}</td></tr>
      ${sale.discount_amount > 0 ? `<tr><td>Discount</td><td class="r">-${formatCurrency(sale.discount_amount).replace(/₹/g, 'Rs. ')}</td></tr>` : ''}
      <tr><td>Tax</td><td class="r">${formatCurrency(sale.tax_amount).replace(/₹/g, 'Rs. ')}</td></tr>
      <tr class="tot"><td>Total</td><td class="r">${formatCurrency(sale.total_amount).replace(/₹/g, 'Rs. ')}</td></tr>
      ${sale.refunded_amount > 0 ? `<tr><td>Refunded</td><td class="r">-${formatCurrency(sale.refunded_amount).replace(/₹/g, 'Rs. ')}</td></tr>` : ''}
      <tr><td>Paid</td><td class="r">${formatCurrency(sale.paid_amount).replace(/₹/g, 'Rs. ')}</td></tr>
      ${sale.balance_due > 0 ? `<tr class="tot"><td>Balance due</td><td class="r">${formatCurrency(sale.balance_due).replace(/₹/g, 'Rs. ')}</td></tr>` : ''}
    </table>
    ${(payments || cheques) ? `<div class="rule"></div><table>${payments}${cheques}</table>` : ''}
    ${sale.notes ? `<div class="rule"></div><div class="muted">Note: ${escapeHtml(sale.notes)}</div>` : ''}
    ${footer ? `<div class="rule"></div><div class="center muted">${escapeHtml(footer)}</div>` : ''}
    <div class="rule"></div>
    <div class="center muted">Thank you</div>
  `)
}
