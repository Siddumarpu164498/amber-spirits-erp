import { escapeHtml, printHtml } from '@/lib/export'
import { formatDate, formatNumber } from '@/lib/format'
import type { DepotDispatchDetail } from '@/types/depot-supply'

const e = (value: string | number | null | undefined) => escapeHtml(value == null || value === '' ? '—' : String(value))
const d = (value: string | null | undefined) => e(value ? formatDate(value) : null)

/** Opens a print-friendly delivery challan for a depot dispatch (same print path as finance receipts). */
export function printDeliveryChallan(dispatch: DepotDispatchDetail) {
  const company = dispatch.company
  const companyName = company?.legal_name || company?.name || 'Amber Spirits Pvt Ltd'
  const watermark =
    dispatch.status === 'draft' ? 'DRAFT' : dispatch.status === 'cancelled' ? 'CANCELLED' : dispatch.status === 'rejected' ? 'REJECTED' : ''
  const unitAddress = [dispatch.branch_address, dispatch.branch_city, dispatch.branch_state].filter(Boolean).join(', ')
  const totalBottles = dispatch.items.reduce((sum, item) => sum + item.bottles, 0)

  const rows = dispatch.items
    .map(
      (item, index) => `
      <tr>
        <td>${index + 1}</td>
        <td>${e(item.brand_name)}</td>
        <td style="text-align:right">${e(item.pack_size_ml)} ml</td>
        <td>${e(item.batch_number)}</td>
        <td style="text-align:right">${e(item.bottles_per_case)}</td>
        <td style="text-align:right">${escapeHtml(formatNumber(item.cases))}</td>
        <td style="text-align:right">${escapeHtml(formatNumber(item.bottles))}</td>
      </tr>`,
    )
    .join('')

  const html = `
    <div style="position:relative;max-width:820px;margin:0 auto">
      ${watermark ? `<div style="position:absolute;inset:38% 0;text-align:center;font-size:72px;font-weight:700;color:rgba(185,28,28,0.15);transform:rotate(-18deg);letter-spacing:0.2em;pointer-events:none">${watermark}</div>` : ''}
      <div style="text-align:center;margin-bottom:12px">
        <h1 style="margin:0;font-size:20px">${escapeHtml(companyName)}</h1>
        ${company?.address ? `<p class="muted" style="margin:2px 0">${escapeHtml(company.address)}</p>` : ''}
        ${company?.gstin ? `<p class="muted" style="margin:2px 0">GSTIN: ${escapeHtml(company.gstin)}</p>` : ''}
        ${[company?.phone, company?.email].filter(Boolean).length ? `<p class="muted" style="margin:2px 0">${escapeHtml([company?.phone, company?.email].filter(Boolean).join(' · '))}</p>` : ''}
      </div>
      <h2 style="margin:8px 0;font-size:16px;text-align:center;letter-spacing:.08em">DELIVERY CHALLAN</h2>
      <table>
        <tr><th style="width:22%">Challan / Dispatch no.</th><td>${e(dispatch.dispatch_number)}</td>
            <th style="width:18%">Dispatch date</th><td>${d(dispatch.dispatch_date)}</td></tr>
        <tr><th>From (unit)</th><td>${e(dispatch.branch_name)} (${e(dispatch.branch_code)})${unitAddress ? `<br><span class="muted">${escapeHtml(unitAddress)}</span>` : ''}${dispatch.branch_license ? `<br><span class="muted">Licence: ${escapeHtml(dispatch.branch_license)}</span>` : ''}</td>
            <th>To (depot)</th><td>${e(dispatch.depot_name)} (${e(dispatch.depot_code)})<br><span class="muted">${e(dispatch.region_name)}</span></td></tr>
        <tr><th>Indent no.</th><td>${e(dispatch.indent_number)}</td><th>Indent date</th><td>${d(dispatch.indent_date)}</td></tr>
        <tr><th>Transport permit no.</th><td>${e(dispatch.transport_permit_number)}</td><th>Permit valid until</th><td>${d(dispatch.permit_valid_until)}</td></tr>
        <tr><th>Vehicle no.</th><td>${e(dispatch.vehicle_number || dispatch.fleet_vehicle_number)}</td><th>Expected delivery</th><td>${d(dispatch.expected_delivery_date)}</td></tr>
        <tr><th>Driver</th><td>${e(dispatch.driver_name)}</td><th>Driver phone</th><td>${e(dispatch.driver_phone)}</td></tr>
        ${dispatch.status === 'delivered' ? `<tr><th>Delivered on</th><td>${d(dispatch.delivered_on)}</td><th>Received by</th><td>${e(dispatch.received_by)}</td></tr>` : ''}
      </table>
      <table style="margin-top:16px">
        <thead>
          <tr><th style="width:6%">#</th><th>Brand</th><th style="text-align:right">Size</th><th>Batch no.</th>
              <th style="text-align:right">Btl / case</th><th style="text-align:right">Cases</th><th style="text-align:right">Bottles</th></tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr><th colspan="5" style="text-align:right">Total</th>
              <th style="text-align:right">${escapeHtml(formatNumber(dispatch.total_cases))}</th>
              <th style="text-align:right">${escapeHtml(formatNumber(totalBottles))}</th></tr>
        </tfoot>
      </table>
      ${dispatch.notes ? `<p style="margin-top:12px"><strong>Notes:</strong> ${escapeHtml(dispatch.notes)}</p>` : ''}
      ${dispatch.cancel_reason ? `<p style="margin-top:8px;color:#b91c1c"><strong>Cancelled:</strong> ${escapeHtml(dispatch.cancel_reason)}</p>` : ''}
      ${dispatch.rejection_reason ? `<p style="margin-top:8px;color:#b91c1c"><strong>Rejected at depot:</strong> ${escapeHtml(dispatch.rejection_reason)}</p>` : ''}
      <p class="muted" style="margin-top:12px">Goods carried under the excise transport permit quoted above. Received the above consignment in good condition with seals intact.</p>
      <div style="display:flex;justify-content:space-between;gap:24px;margin-top:56px;text-align:center">
        <div style="flex:1;border-top:1px solid #a1a1aa;padding-top:6px">Dispatched by (unit)</div>
        <div style="flex:1;border-top:1px solid #a1a1aa;padding-top:6px">Driver</div>
        <div style="flex:1;border-top:1px solid #a1a1aa;padding-top:6px">Received by (depot) — seal &amp; signature</div>
      </div>
    </div>`
  printHtml(`Delivery challan ${dispatch.dispatch_number}`, html)
}
