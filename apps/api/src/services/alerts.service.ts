import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { addDays, businessToday } from '../lib/dates.js';
import { notifyAdminsAndBranch } from './notification.service.js';

/**
 * Scans for time-based conditions (due cheques, overdue orders, payments due, vehicle service and
 * insurance) and raises notifications. Each alert carries a dedupe key, so repeated scans never
 * notify the same user twice about the same thing.
 */
export async function runAlertScan() {
  const today = businessToday();
  const soon = addDays(today, 3);

  const cheques = await query<{ id: string; branch_id: string; direction: string; cheque_number: string; bank_name: string; amount: number; cheque_date: string; party_name: string; status: string }>(
    `select id, branch_id, direction, cheque_number, bank_name, amount, cheque_date, party_name, status from cheques
      where status in ('received', 'deposited') and cheque_date <= $1`,
    [addDays(today, 1)],
  );
  for (const c of cheques) {
    const deposited = c.status === 'deposited';
    await notifyAdminsAndBranch({
      type: 'warning',
      title: c.direction === 'received' ? (deposited ? 'Cheque awaiting clearance' : 'Cheque due for deposit') : 'Issued cheque due',
      message: c.direction === 'received'
        ? `Cheque #${c.cheque_number} (${c.bank_name}) from ${c.party_name} for ${c.amount.toFixed(2)} dated ${c.cheque_date} ${deposited ? 'has not been confirmed as cleared' : 'should be deposited'}.`
        : `Cheque #${c.cheque_number} to ${c.party_name} for ${c.amount.toFixed(2)} is dated ${c.cheque_date}. Ensure funds are available.`,
      link: `/cheques?id=${c.id}`, branchId: c.branch_id,
      dedupeKey: `cheque_due:${c.id}:${c.status}`,
    }, { roles: ['accountant'] });
  }

  const overdue = await query<{ id: string; branch_id: string; purchase_number: string; supplier: string; expected_date: string }>(
    `select p.id, p.branch_id, p.purchase_number, s.name as supplier, p.expected_date from purchases p join suppliers s on s.id = p.supplier_id
      where p.status in ('ordered', 'partially_received') and p.expected_date < $1`,
    [today],
  );
  for (const p of overdue) {
    await notifyAdminsAndBranch({
      type: 'warning', title: 'Purchase order overdue',
      message: `${p.purchase_number} from ${p.supplier} was expected on ${p.expected_date} and is not fully received.`,
      link: `/purchases?id=${p.id}`, branchId: p.branch_id, dedupeKey: `po_overdue:${p.id}`,
    }, { roles: ['stock_manager'] });
  }

  const unverified = await query<{ id: string; branch_id: string; receipt_number: string; purchase_id: string }>(
    `select id, branch_id, receipt_number, purchase_id from purchase_receipts where status = 'pending' and created_at < now() - interval '1 day'`,
  );
  for (const r of unverified) {
    await notifyAdminsAndBranch({
      type: 'info', title: 'Goods receipt awaiting verification',
      message: `${r.receipt_number} has not been verified, so its stock has not been added yet.`,
      link: `/purchases?id=${r.purchase_id}`, branchId: r.branch_id, dedupeKey: `grn_pending:${r.id}`,
    }, { roles: ['stock_manager'] });
  }

  const due = await query<{ id: string; branch_id: string; purchase_number: string; supplier: string; balance: number; due_date: string }>(
    `select p.id, p.branch_id, p.purchase_number, s.name as supplier, p.total_amount - p.paid_amount as balance,
            (p.purchase_date + coalesce(s.payment_terms_days, 0))::date as due_date
       from purchases p join suppliers s on s.id = p.supplier_id
      where p.status not in ('draft', 'cancelled') and p.total_amount - p.paid_amount > 0
        and s.payment_terms_days is not null and p.purchase_date + s.payment_terms_days <= $1::date`,
    [soon],
  );
  for (const p of due) {
    const overdueNow = p.due_date < today;
    await notifyAdminsAndBranch({
      type: overdueNow ? 'error' : 'warning', title: overdueNow ? 'Supplier payment overdue' : 'Supplier payment due',
      message: `${p.balance.toFixed(2)} for ${p.purchase_number} (${p.supplier}) ${overdueNow ? 'was' : 'is'} due on ${p.due_date}.`,
      link: `/purchases?id=${p.id}`, branchId: p.branch_id, dedupeKey: `supplier_due:${p.id}:${overdueNow ? 'overdue' : 'due'}`,
    }, { roles: ['accountant'] });
  }

  const service = await query<{ id: string; branch_id: string; registration_number: string; next_service_due: string | null; insurance_expiry: string | null }>(
    `select id, branch_id, registration_number, next_service_due, insurance_expiry from vehicles
      where status <> 'inactive' and (next_service_due <= $1 or insurance_expiry <= $2)`,
    [addDays(today, 7), addDays(today, 15)],
  );
  for (const v of service) {
    if (v.next_service_due && v.next_service_due <= addDays(today, 7)) {
      await notifyAdminsAndBranch({
        type: v.next_service_due < today ? 'error' : 'warning', title: 'Vehicle maintenance due',
        message: `${v.registration_number} is due for service on ${v.next_service_due}.`,
        link: `/vehicles?id=${v.id}`, branchId: v.branch_id, dedupeKey: `vehicle_service:${v.id}:${v.next_service_due}`,
      });
    }
    if (v.insurance_expiry && v.insurance_expiry <= addDays(today, 15)) {
      await notifyAdminsAndBranch({
        type: v.insurance_expiry < today ? 'error' : 'warning', title: 'Vehicle insurance expiring',
        message: `Insurance for ${v.registration_number} ${v.insurance_expiry < today ? 'expired' : 'expires'} on ${v.insurance_expiry}.`,
        link: `/vehicles?id=${v.id}`, branchId: v.branch_id, dedupeKey: `vehicle_insurance:${v.id}:${v.insurance_expiry}`,
      });
    }
  }

  const scheduled = await query<{ id: string; branch_id: string; vehicle_id: string; registration_number: string; service_type: string; service_date: string }>(
    `select m.id, m.branch_id, m.vehicle_id, v.registration_number, m.service_type, m.service_date from vehicle_maintenance m
       join vehicles v on v.id = m.vehicle_id where m.status = 'scheduled' and m.service_date <= $1`,
    [soon],
  );
  for (const m of scheduled) {
    await notifyAdminsAndBranch({
      type: 'warning', title: 'Scheduled vehicle maintenance',
      message: `${m.service_type} for ${m.registration_number} is scheduled on ${m.service_date}.`,
      link: `/vehicles?id=${m.vehicle_id}`, branchId: m.branch_id, dedupeKey: `maintenance:${m.id}`,
    });
  }

  await scanComplianceExpiry(today).catch((error) => console.error('Compliance expiry scan failed', error));
}

/**
 * Licence & Compliance Register: warns when a current (non-archived) licence enters its renewal window
 * and again once it has expired. The dedupe key includes the expiry date, so editing the expiry or
 * renewing (new row) re-arms the reminder while repeated scans stay silent.
 */
async function scanComplianceExpiry(today: string) {
  const docs = await query<{ id: string; branch_id: string | null; title: string; reference_number: string | null; expires_on: string; days_left: number }>(
    `select id, branch_id, title, reference_number, expires_on, (expires_on - $1::date)::int as days_left
       from compliance_documents
      where not is_archived and expires_on is not null and expires_on <= $1::date + renewal_lead_days`,
    [today],
  );
  for (const d of docs) {
    const expired = d.expires_on < today;
    const label = d.reference_number ? `${d.title} (${d.reference_number})` : d.title;
    await notifyAdminsAndBranch({
      type: expired ? 'error' : 'warning',
      title: expired ? 'Licence expired' : 'Licence renewal due',
      message: expired
        ? `${label} expired on ${d.expires_on}. Renew it and upload the new licence.`
        : `${label} expires on ${d.expires_on} (${d.days_left === 0 ? 'today' : `in ${d.days_left} day${d.days_left === 1 ? '' : 's'}`}). Start the renewal.`,
      link: `/compliance?id=${d.id}`, branchId: d.branch_id,
      dedupeKey: `compliance_${expired ? 'expired' : 'expiring'}:${d.id}:${d.expires_on}`,
    }, { roles: ['accountant'] });
  }
}

let timer: NodeJS.Timeout | null = null;

export function startAlertScanner() {
  if (env.ALERT_SCAN_INTERVAL_MINUTES === 0 || env.NODE_ENV === 'test') return;
  const run = () => runAlertScan().catch((error) => console.error('Alert scan failed', error));
  setTimeout(run, 15_000).unref();
  timer = setInterval(run, env.ALERT_SCAN_INTERVAL_MINUTES * 60_000);
  timer.unref();
}

export function stopAlertScanner() {
  if (timer) clearInterval(timer);
  timer = null;
}
