/**
 * Fuel log importer. Creates entries like POST /vehicles/fuel: one vehicle_fuel_logs row per fill, a pending
 * "transportation" expense for approval (unless "Raise expense" is No) and the vehicle odometer moved forward.
 * The branch always comes from the vehicle.
 */
import { query, queryOne } from '../../../db/pool.js';
import { canAccessBranch } from '../../../lib/branchScope.js';
import { conflict } from '../../../lib/errors.js';
import { round2 } from '../../../lib/paging.js';
import { fail, markDuplicate, notInFuture, num, str, usable, type Importer, type WorkRow } from '../excel.importer-kit.js';

const regKey = (value: string | null | undefined) => (value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

interface VehicleRow { id: string; key: string; registration_number: string; branch_id: string; driver_user_id: string | null }

export const fuelLogsImporter: Importer = {
  type: 'fuel_logs',
  label: 'Fuel logs',
  description: 'One row per fuel fill, matched to the vehicle by registration number (the branch comes from the vehicle). Give the amount or the price per litre. Each entry raises a pending transportation expense for approval unless "Raise expense" is No. Rows for the same vehicle, date and bill number (or litres and amount) are treated as already imported.',
  branchRequired: false,
  supportsUpdate: false,
  fields: [
    { key: 'registration_number', label: 'Vehicle registration', type: 'text', required: true, aliases: ['registration', 'vehicle', 'vehicle no', 'vehicle number', 'reg no'], maxLength: 20 },
    { key: 'fill_date', label: 'Date', type: 'date', required: true, aliases: ['fill date', 'fuel date', 'date of fill'] },
    { key: 'litres', label: 'Litres', type: 'number', required: true, min: 0.01, max: 10_000, aliases: ['liters', 'qty', 'quantity', 'ltrs', 'volume'] },
    { key: 'amount', label: 'Amount', type: 'number', min: 0.01, max: 10_000_000, aliases: ['total', 'cost', 'value', 'bill amount'], help: 'Amount or price per litre is required' },
    { key: 'price_per_litre', label: 'Price per litre', type: 'number', min: 0.01, max: 10_000, aliases: ['rate', 'price', 'rate per litre', 'price/l'] },
    { key: 'odometer_km', label: 'Odometer (km)', type: 'number', min: 0, max: 9_999_999, aliases: ['odometer', 'km', 'kms', 'reading'] },
    { key: 'station', label: 'Fuel station', type: 'text', aliases: ['station', 'pump', 'bunk', 'petrol bunk', 'vendor'], maxLength: 150 },
    { key: 'bill_number', label: 'Bill number', type: 'text', aliases: ['bill no', 'receipt no', 'invoice no', 'voucher'], maxLength: 100, help: 'Stored as the reference on the raised expense' },
    { key: 'trip_number', label: 'Trip number', type: 'text', aliases: ['trip', 'trip no'], maxLength: 40, help: 'Optional; must be a trip of the same vehicle' },
    { key: 'raise_expense', label: 'Raise expense', type: 'boolean', aliases: ['create expense', 'expense'], help: 'Yes (default) or No' },
  ],
  async check(ctx, rows) {
    const fleetManager = ctx.auth.permissions.has('vehicles.create');
    for (const row of rows) {
      notInFuture(row, 'fill_date', 'Fuel date');
      const litres = num(row, 'litres');
      const amount = num(row, 'amount');
      const price = num(row, 'price_per_litre');
      if (amount == null && price == null) fail(row, 'Give the amount or the price per litre');
      else if (litres != null && amount == null && price != null) {
        const computed = round2(litres * price);
        if (computed <= 0 || computed > 10_000_000) fail(row, `Litres × price per litre (${computed}) is out of range`);
        row.meta.amount = computed;
      } else if (litres != null && amount != null) {
        if (price != null) {
          const expected = round2(litres * price);
          if (Math.abs(expected - amount) > Math.max(1, amount * 0.005)) fail(row, `Amount ${amount} does not match ${litres} L × ${price} = ${expected}`);
        }
        row.meta.amount = amount;
      }
    }

    const regs = [...new Set(rows.map((r) => regKey(str(r, 'registration_number'))).filter(Boolean))];
    const vehicles = regs.length
      ? await query<VehicleRow>(
        `select id, regexp_replace(upper(registration_number), '[^A-Z0-9]', '', 'g') as key, registration_number, branch_id, driver_user_id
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
      // Same rule as the fuel route: drivers may only log fuel for their own vehicle.
      if (!fleetManager && vehicle.driver_user_id !== ctx.userId) {
        fail(row, `Only the assigned driver or a fleet manager can log fuel for ${vehicle.registration_number}`);
        continue;
      }
      row.meta.vehicleId = vehicle.id;
      row.meta.branchId = vehicle.branch_id;
      row.meta.registration = vehicle.registration_number;
      row.meta.raiseExpense = row.values.raise_expense !== false;
    }

    const vehicleIds = [...new Set(rows.map((r) => r.meta.vehicleId).filter(Boolean))] as string[];
    const tripNumbers = [...new Set(rows.map((r) => str(r, 'trip_number')?.toUpperCase()).filter(Boolean))] as string[];
    const [existing, trips] = await Promise.all([
      vehicleIds.length
        ? query<{ vehicle_id: string; fill_date: string; litres: number; amount: number; odometer_km: number | null; bill: string | null }>(
          `select f.vehicle_id, f.fill_date, f.litres, f.amount, f.odometer_km, upper(e.reference) as bill
             from vehicle_fuel_logs f left join expenses e on e.id = f.expense_id where f.vehicle_id = any($1)`,
          [vehicleIds],
        )
        : [],
      tripNumbers.length
        ? query<{ id: string; number: string; vehicle_id: string }>(
          `select id, upper(trip_number) as number, vehicle_id from vehicle_trips where vehicle_id = any($1) and upper(trip_number) = any($2)`,
          [vehicleIds, tripNumbers],
        )
        : [],
    ]);

    const fingerprint = (row: WorkRow) => `${row.meta.vehicleId}|${str(row, 'fill_date')}|${num(row, 'litres')}|${row.meta.amount}`;
    const billKey = (row: WorkRow) => (str(row, 'bill_number') ? `${row.meta.vehicleId}|${str(row, 'fill_date')}|bill:${str(row, 'bill_number')!.toUpperCase()}` : null);
    const seen = new Map<string, number>();
    for (const row of rows) {
      if (!usable(row)) continue;
      for (const key of [fingerprint(row), billKey(row)]) {
        if (!key) continue;
        if (seen.has(key)) { fail(row, `Same vehicle, date and ${key.includes('|bill:') ? 'bill number' : 'litres/amount'} as row ${seen.get(key)}`); break; }
        seen.set(key, row.rowNumber);
      }
    }

    // Odometer readings must not go backwards relative to other fills of the same vehicle (in the file and already recorded).
    const readings = [
      ...existing.filter((e) => e.odometer_km != null).map((e) => ({ vehicleId: e.vehicle_id, date: e.fill_date, km: Number(e.odometer_km), row: null as number | null })),
      ...rows.filter((r) => usable(r) && num(r, 'odometer_km') != null).map((r) => ({ vehicleId: r.meta.vehicleId as string, date: str(r, 'fill_date')!, km: num(r, 'odometer_km')!, row: r.rowNumber })),
    ];
    for (const row of rows) {
      if (!usable(row)) continue;
      const tripNo = str(row, 'trip_number')?.toUpperCase();
      if (tripNo) {
        const trip = trips.find((t) => t.number === tripNo && t.vehicle_id === row.meta.vehicleId);
        if (!trip) { fail(row, `Trip ${str(row, 'trip_number')} is not a trip of ${row.meta.registration}`); continue; }
        row.meta.tripId = trip.id;
      }
      const km = num(row, 'odometer_km');
      if (km != null) {
        const date = str(row, 'fill_date')!;
        const others = readings.filter((r) => r.vehicleId === row.meta.vehicleId && r.row !== row.rowNumber);
        const earlierHigher = others.find((r) => r.date < date && r.km > km);
        const laterLower = others.find((r) => r.date > date && r.km < km);
        if (earlierHigher) { fail(row, `Odometer ${km} km is lower than the ${earlierHigher.km} km recorded on ${earlierHigher.date}${earlierHigher.row ? ` (row ${earlierHigher.row})` : ''}`); continue; }
        if (laterLower) { fail(row, `Odometer ${km} km is higher than the ${laterLower.km} km recorded later on ${laterLower.date}${laterLower.row ? ` (row ${laterLower.row})` : ''}`); continue; }
      }
      const bill = str(row, 'bill_number')?.toUpperCase();
      const match = existing.find((e) => e.vehicle_id === row.meta.vehicleId && e.fill_date === str(row, 'fill_date')
        && ((bill && e.bill === bill) || (Number(e.litres) === num(row, 'litres') && Number(e.amount) === row.meta.amount)));
      if (match) markDuplicate(row, `A fuel entry for ${row.meta.registration} on ${match.fill_date} (${match.litres} L, ${Number(match.amount).toFixed(2)}) is already recorded; it is skipped`);
    }
  },
  async run(client, ctx, rows) {
    const row = rows[0]!;
    const vehicleId = row.meta.vehicleId as string;
    const branchId = row.meta.branchId as string;
    const litres = num(row, 'litres')!;
    const amount = row.meta.amount as number;
    const date = str(row, 'fill_date')!;
    const station = str(row, 'station');
    const vehicle = await queryOne<{ branch_id: string }>(`select branch_id from vehicles where id = $1 for update`, [vehicleId], client);
    if (!vehicle || vehicle.branch_id !== branchId) throw conflict(`Vehicle ${row.meta.registration} was moved or deleted after validation; re-validate the file`);
    let expenseId: string | null = null;
    if (row.meta.raiseExpense !== false) {
      const expense = await queryOne<{ id: string }>(
        `insert into expenses (branch_id, category, description, amount, expense_date, vendor, reference, import_id, status, created_by)
         values ($1,'transportation',$2,$3,$4,$5,$6,$7,'pending',$8) returning id`,
        [branchId, `Fuel ${litres} L for ${row.meta.registration}`, amount, date, station, str(row, 'bill_number'), ctx.importId, ctx.userId],
        client,
      );
      expenseId = expense?.id ?? null;
    }
    const inserted = await queryOne<{ id: string }>(
      `insert into vehicle_fuel_logs (vehicle_id, branch_id, trip_id, fill_date, litres, amount, odometer_km, station, expense_id, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [vehicleId, branchId, row.meta.tripId ?? null, date, litres, amount, num(row, 'odometer_km'), station, expenseId, ctx.userId],
      client,
    );
    if (!inserted) throw new Error('Fuel log insert failed');
    if (num(row, 'odometer_km') != null) {
      await client.query(`update vehicles set odometer_km = greatest(coalesce(odometer_km, 0), $2) where id = $1`, [vehicleId, num(row, 'odometer_km')]);
    }
    await client.query(
      `insert into activity_logs (user_id, branch_id, action, entity_type, entity_id, details) values ($1,$2,'vehicle.fuel_logged','vehicle',$3,$4)`,
      [ctx.userId, branchId, vehicleId, JSON.stringify({ litres, amount, expense_id: expenseId, import_id: ctx.importId })],
    );
    return { entityId: inserted.id, status: 'imported' };
  },
};
