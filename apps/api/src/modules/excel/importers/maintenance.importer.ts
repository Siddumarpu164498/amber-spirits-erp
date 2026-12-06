/**
 * Vehicle maintenance importer. Creates records like POST /vehicles/maintenance: status "scheduled" or
 * "completed"; completed services with a cost raise a pending "maintenance" expense (unless "Raise expense" is No)
 * and update the vehicle's last/next service dates and odometer. The branch always comes from the vehicle.
 */
import { query, queryOne } from '../../../db/pool.js';
import { canAccessBranch } from '../../../lib/branchScope.js';
import { businessToday } from '../../../lib/dates.js';
import { conflict } from '../../../lib/errors.js';
import { fail, markDuplicate, num, str, usable, type Importer, type WorkRow } from '../excel.importer-kit.js';

const regKey = (value: string | null | undefined) => (value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const typeKey = (value: string | null | undefined) => (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

export const maintenanceImporter: Importer = {
  type: 'maintenance',
  label: 'Vehicle maintenance',
  description: 'Service and repair records matched to the vehicle by registration number (the branch comes from the vehicle). Status is "completed" or "scheduled"; when left empty, past/today dates are completed and future dates scheduled. Completed services with a cost raise a pending maintenance expense unless "Raise expense" is No. Same vehicle, date and service type counts as already imported.',
  branchRequired: false,
  supportsUpdate: false,
  fields: [
    { key: 'registration_number', label: 'Vehicle registration', type: 'text', required: true, aliases: ['registration', 'vehicle', 'vehicle no', 'vehicle number', 'reg no'], maxLength: 20 },
    { key: 'service_date', label: 'Service date', type: 'date', required: true, aliases: ['date', 'serviced on'] },
    { key: 'service_type', label: 'Service type', type: 'text', required: true, aliases: ['service', 'type', 'work', 'job'], maxLength: 100 },
    { key: 'description', label: 'Description', type: 'text', aliases: ['details', 'work done', 'remarks', 'notes'], maxLength: 1000 },
    { key: 'cost', label: 'Cost', type: 'number', min: 0, max: 10_000_000, aliases: ['amount', 'bill amount', 'charges', 'total'], help: 'Defaults to 0' },
    { key: 'odometer_km', label: 'Odometer (km)', type: 'number', min: 0, max: 9_999_999, aliases: ['odometer', 'km', 'kms', 'reading'] },
    { key: 'vendor', label: 'Garage / vendor', type: 'text', aliases: ['garage', 'workshop', 'service centre', 'service center', 'vendor name'], maxLength: 150 },
    { key: 'next_due_date', label: 'Next service date', type: 'date', aliases: ['next due', 'next service', 'next due date', 'next service due'] },
    {
      key: 'status', label: 'Status', type: 'enum', aliases: ['state'],
      options: { completed: 'completed', done: 'completed', complete: 'completed', serviced: 'completed', scheduled: 'scheduled', planned: 'scheduled', due: 'scheduled', upcoming: 'scheduled' },
      help: 'completed or scheduled. Empty: completed for past/today dates, scheduled for future dates.',
    },
    { key: 'raise_expense', label: 'Raise expense', type: 'boolean', aliases: ['create expense', 'expense'], help: 'Yes (default) or No; only for completed services with a cost' },
  ],
  async check(ctx, rows) {
    const today = businessToday();
    for (const row of rows) {
      const type = str(row, 'service_type');
      if (type != null && type.trim().length < 2) fail(row, 'Enter the service type');
      const date = str(row, 'service_date');
      const status = str(row, 'status') ?? (date && date > today ? 'scheduled' : 'completed');
      row.meta.status = status;
      if (status === 'completed' && date && date > today) fail(row, `A completed service cannot be dated in the future (${date})`);
      const next = str(row, 'next_due_date');
      if (next && date && next <= date) fail(row, `Next service date ${next} must be after the service date ${date}`);
      row.meta.raiseExpense = row.values.raise_expense !== false;
    }

    const regs = [...new Set(rows.map((r) => regKey(str(r, 'registration_number'))).filter(Boolean))];
    const vehicles = regs.length
      ? await query<{ id: string; key: string; registration_number: string; branch_id: string }>(
        `select id, regexp_replace(upper(registration_number), '[^A-Z0-9]', '', 'g') as key, registration_number, branch_id
           from vehicles where regexp_replace(upper(registration_number), '[^A-Z0-9]', '', 'g') = any($1)`,
        [regs],
      )
      : [];
    for (const row of rows) {
      const reg = str(row, 'registration_number');
      if (!reg) continue;
      const vehicle = vehicles.find((v) => v.key === regKey(reg));
      if (!vehicle) { fail(row, `No vehicle with registration ${reg}`); continue; }
      if (ctx.branchId ? vehicle.branch_id !== ctx.branchId : !canAccessBranch(ctx.auth, vehicle.branch_id)) {
        fail(row, `Vehicle ${vehicle.registration_number} is not in ${ctx.branchId ? 'the selected branch' : 'a branch you can access'}`);
        continue;
      }
      row.meta.vehicleId = vehicle.id;
      row.meta.branchId = vehicle.branch_id;
      row.meta.registration = vehicle.registration_number;
    }

    const key = (row: WorkRow) => `${row.meta.vehicleId}|${str(row, 'service_date')}|${typeKey(str(row, 'service_type'))}`;
    const seen = new Map<string, number>();
    for (const row of rows) {
      if (!usable(row)) continue;
      if (seen.has(key(row))) fail(row, `Same vehicle, date and service type as row ${seen.get(key(row))}`);
      else seen.set(key(row), row.rowNumber);
    }
    const vehicleIds = [...new Set(rows.map((r) => r.meta.vehicleId).filter(Boolean))];
    const existing = vehicleIds.length
      ? await query<{ vehicle_id: string; service_date: string; type: string; status: string; cost: number }>(
        `select vehicle_id, service_date, lower(regexp_replace(trim(service_type), '\\s+', ' ', 'g')) as type, status, cost
           from vehicle_maintenance where vehicle_id = any($1) and status <> 'cancelled'`,
        [vehicleIds],
      )
      : [];
    for (const row of rows) {
      if (!usable(row)) continue;
      const match = existing.find((e) => e.vehicle_id === row.meta.vehicleId && e.service_date === str(row, 'service_date') && e.type === typeKey(str(row, 'service_type')));
      if (match) markDuplicate(row, `"${str(row, 'service_type')}" for ${row.meta.registration} on ${match.service_date} is already recorded (${match.status}, cost ${Number(match.cost).toFixed(2)}); it is skipped`);
    }
  },
  async run(client, ctx, rows) {
    const row = rows[0]!;
    const vehicleId = row.meta.vehicleId as string;
    const branchId = row.meta.branchId as string;
    const status = row.meta.status as 'scheduled' | 'completed';
    const serviceType = str(row, 'service_type')!.trim();
    const date = str(row, 'service_date')!;
    const cost = num(row, 'cost') ?? 0;
    const vendor = str(row, 'vendor');
    const next = str(row, 'next_due_date');
    const odometer = num(row, 'odometer_km');
    const vehicle = await queryOne<{ branch_id: string }>(`select branch_id from vehicles where id = $1 for update`, [vehicleId], client);
    if (!vehicle || vehicle.branch_id !== branchId) throw conflict(`Vehicle ${row.meta.registration} was moved or deleted after validation; re-validate the file`);
    let expenseId: string | null = null;
    if (status === 'completed' && row.meta.raiseExpense !== false && cost > 0) {
      const expense = await queryOne<{ id: string }>(
        `insert into expenses (branch_id, category, description, amount, expense_date, vendor, import_id, status, created_by)
         values ($1,'maintenance',$2,$3,$4,$5,$6,'pending',$7) returning id`,
        [branchId, `${serviceType} — ${row.meta.registration}`, cost, date, vendor, ctx.importId, ctx.userId],
        client,
      );
      expenseId = expense?.id ?? null;
    }
    const inserted = await queryOne<{ id: string }>(
      `insert into vehicle_maintenance (vehicle_id, branch_id, service_date, service_type, description, cost, odometer_km, vendor, next_due_date, status, expense_id, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
      [vehicleId, branchId, date, serviceType, str(row, 'description'), cost, odometer, vendor, next, status, expenseId, ctx.userId],
      client,
    );
    if (!inserted) throw new Error('Maintenance insert failed');
    if (status === 'completed') {
      // Same as the route's applyCompletedService, except an older (historical) service never replaces the next-due date of a newer one.
      await client.query(
        `update vehicles set last_service_date = greatest(coalesce(last_service_date, $2::date), $2::date),
                next_service_due = case when $2::date >= coalesce(last_service_date, $2::date) then coalesce($3::date, next_service_due) else next_service_due end,
                odometer_km = greatest(coalesce(odometer_km, 0), coalesce($4, 0)), status = case when status = 'maintenance' then 'available' else status end
          where id = $1`,
        [vehicleId, date, next, odometer],
      );
    }
    await client.query(
      `insert into activity_logs (user_id, branch_id, action, entity_type, entity_id, details) values ($1,$2,$3,'vehicle',$4,$5)`,
      [ctx.userId, branchId, `vehicle.maintenance_${status}`, vehicleId, JSON.stringify({ type: serviceType, cost, import_id: ctx.importId })],
    );
    return { entityId: inserted.id, status: 'imported' };
  },
};
