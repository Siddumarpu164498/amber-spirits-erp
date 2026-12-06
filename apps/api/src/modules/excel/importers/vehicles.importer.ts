/**
 * Vehicles importer. Creates vehicles like POST /vehicles (status defaults to "available") and, with
 * confirmation, updates the details of vehicles already registered in the selected branch.
 */
import { query, queryOne } from '../../../db/pool.js';
import { conflict } from '../../../lib/errors.js';
import { fail, markDuplicate, num, str, usable, type Importer, type WorkRow } from '../excel.importer-kit.js';

const REGISTRATION = /^[A-Z0-9 -]{4,20}$/;

/** Stored form, same as the create route: trimmed and upper-cased. */
const registration = (row: WorkRow) => str(row, 'registration_number')?.trim().replace(/\s+/g, ' ').toUpperCase() ?? null;
/** Comparison form: letters and digits only, so "TN 01 AB 1234" and "TN01AB1234" are the same vehicle. */
const regKey = (value: string | null | undefined) => (value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export const vehiclesImporter: Importer = {
  type: 'vehicles',
  label: 'Vehicles',
  description: 'Fleet vehicles for the selected branch. Registration numbers are unique (spaces and hyphens are ignored when matching). Existing vehicles in this branch are only updated with confirmation; empty cells keep the current values.',
  branchRequired: true,
  supportsUpdate: true,
  fields: [
    { key: 'registration_number', label: 'Registration number', type: 'text', required: true, aliases: ['registration', 'reg no', 'vehicle no', 'vehicle number', 'number plate', 'rc number'], maxLength: 20 },
    {
      key: 'vehicle_type', label: 'Vehicle type', type: 'enum', required: true, aliases: ['type', 'category'],
      options: { van: 'van', tempo: 'van', truck: 'truck', lorry: 'truck', mini_truck: 'truck', bike: 'bike', two_wheeler: 'bike', motorcycle: 'bike', scooter: 'bike', car: 'car', other: 'other' },
    },
    { key: 'model', label: 'Model', type: 'text', aliases: ['make', 'make / model', 'vehicle model'], maxLength: 100 },
    { key: 'capacity', label: 'Capacity', type: 'text', aliases: ['load capacity', 'payload'], maxLength: 60, help: 'Free text, e.g. "2 tonnes" or "150 cases"' },
    {
      key: 'fuel_type', label: 'Fuel type', type: 'enum', aliases: ['fuel'],
      options: { petrol: 'petrol', gasoline: 'petrol', diesel: 'diesel', cng: 'cng', electric: 'electric', ev: 'electric', hybrid: 'hybrid', other: 'other' },
    },
    { key: 'insurance_expiry', label: 'Insurance expiry', type: 'date', aliases: ['insurance', 'insurance valid till', 'insurance due'] },
    { key: 'next_service_due', label: 'Next service due', type: 'date', aliases: ['next service', 'service due'] },
    { key: 'odometer_km', label: 'Odometer (km)', type: 'number', min: 0, max: 9_999_999, aliases: ['odometer', 'km', 'kms', 'reading'] },
    { key: 'driver', label: 'Driver (username or email)', type: 'text', aliases: ['driver', 'driver username', 'driver email', 'assigned driver'], maxLength: 150, help: 'Must be an active user of this branch' },
    { key: 'gps_provider', label: 'GPS provider', type: 'text', aliases: ['gps vendor', 'tracker'], maxLength: 80 },
    { key: 'gps_device_id', label: 'GPS device ID', type: 'text', aliases: ['gps id', 'imei', 'device id', 'tracker id'], maxLength: 120 },
    { key: 'notes', label: 'Notes', type: 'text', aliases: ['remarks'], maxLength: 1000 },
  ],
  async check(ctx, rows) {
    const seen = new Map<string, number>();
    const gpsSeen = new Map<string, number>();
    for (const row of rows) {
      const reg = registration(row);
      if (reg && !REGISTRATION.test(reg)) fail(row, `Registration number "${str(row, 'registration_number')}" is not valid (4-20 letters, digits, spaces or hyphens)`);
      if (reg) {
        const key = regKey(reg);
        if (seen.has(key)) fail(row, `Same registration number as row ${seen.get(key)}`);
        else seen.set(key, row.rowNumber);
      }
      const gps = str(row, 'gps_device_id');
      if (gps) {
        if (gpsSeen.has(gps)) fail(row, `GPS device ID ${gps} is also used in row ${gpsSeen.get(gps)}`);
        else gpsSeen.set(gps, row.rowNumber);
      }
    }

    const drivers = [...new Set(rows.map((r) => str(r, 'driver')?.toLowerCase()).filter(Boolean))] as string[];
    const [existing, users, gpsTaken] = await Promise.all([
      query<{ id: string; key: string; registration_number: string; branch_id: string; branch_name: string; status: string; odometer_km: number | null }>(
        `select v.id, regexp_replace(upper(v.registration_number), '[^A-Z0-9]', '', 'g') as key, v.registration_number, v.branch_id,
                b.name as branch_name, v.status, v.odometer_km
           from vehicles v join branches b on b.id = v.branch_id
          where regexp_replace(upper(v.registration_number), '[^A-Z0-9]', '', 'g') = any($1)`,
        [[...seen.keys()]],
      ),
      drivers.length
        ? query<{ id: string; username: string; email: string; is_active: boolean; in_branch: boolean }>(
          `select u.id, lower(u.username) as username, lower(u.email) as email, u.is_active,
                  exists (select 1 from user_branches ub where ub.user_id = u.id and ub.branch_id = $2) as in_branch
             from users u where lower(u.username) = any($1) or lower(u.email) = any($1)`,
          [drivers, ctx.branchId],
        )
        : [],
      gpsSeen.size
        ? query<{ id: string; gps_device_id: string; registration_number: string }>(
          `select id, gps_device_id, registration_number from vehicles where gps_device_id = any($1)`, [[...gpsSeen.keys()]],
        )
        : [],
    ]);

    for (const row of rows) {
      if (!usable(row)) continue;
      const driverRef = str(row, 'driver')?.toLowerCase();
      if (driverRef) {
        const matches = users.filter((u) => u.username === driverRef || u.email === driverRef);
        const user = matches.find((u) => u.username === driverRef) ?? matches[0];
        if (!user) fail(row, `No user with username or email "${str(row, 'driver')}"`);
        else if (!user.is_active) fail(row, `Driver "${str(row, 'driver')}" is not an active user`);
        else if (!user.in_branch) fail(row, `Driver "${str(row, 'driver')}" is not a user of this branch`);
        else row.meta.driverId = user.id;
      }
      const match = existing.find((e) => e.key === regKey(registration(row)));
      const gps = str(row, 'gps_device_id');
      const gpsOwner = gps ? gpsTaken.find((g) => g.gps_device_id === gps) : null;
      if (gpsOwner && gpsOwner.id !== match?.id) fail(row, `GPS device ID ${gps} is already used by vehicle ${gpsOwner.registration_number}`);
      if (!match) continue;
      if (match.branch_id !== ctx.branchId) {
        fail(row, `Vehicle ${match.registration_number} is already registered in ${match.branch_name}; move it between branches in the Vehicles module`);
        continue;
      }
      const odometer = num(row, 'odometer_km');
      if (odometer != null && match.odometer_km != null && odometer < Number(match.odometer_km)) {
        fail(row, `Odometer ${odometer} km is lower than the vehicle's current reading (${match.odometer_km} km)`);
        continue;
      }
      row.meta.existingId = match.id;
      markDuplicate(row, `Vehicle ${match.registration_number} already exists (${match.status}); updating will replace the details given in this row`);
    }
  },
  async run(client, ctx, rows, mode) {
    const row = rows[0]!;
    const reg = registration(row)!;
    const details = [str(row, 'vehicle_type'), str(row, 'model'), str(row, 'capacity'), str(row, 'fuel_type'), row.meta.driverId ?? null,
      str(row, 'insurance_expiry'), num(row, 'odometer_km'), str(row, 'next_service_due'), str(row, 'gps_provider'), str(row, 'gps_device_id'), str(row, 'notes')];
    if (mode === 'update' && row.meta.existingId) {
      const updated = await queryOne<{ id: string }>(
        `update vehicles set vehicle_type = $3, model = coalesce($4, model), capacity = coalesce($5, capacity), fuel_type = coalesce($6, fuel_type),
                driver_user_id = coalesce($7, driver_user_id), insurance_expiry = coalesce($8, insurance_expiry),
                odometer_km = greatest(coalesce(odometer_km, 0), coalesce($9, odometer_km, 0)), next_service_due = coalesce($10, next_service_due),
                gps_provider = coalesce($11, gps_provider), gps_device_id = coalesce($12, gps_device_id), notes = coalesce($13, notes)
          where id = $1 and branch_id = $2 returning id`,
        [row.meta.existingId, ctx.branchId, ...details],
        client,
      );
      if (!updated) throw conflict(`Vehicle ${reg} was moved or deleted after validation; re-validate the file`);
      await client.query(
        `insert into activity_logs (user_id, branch_id, action, entity_type, entity_id, details) values ($1,$2,'vehicle.updated','vehicle',$3,$4)`,
        [ctx.userId, ctx.branchId, updated.id, JSON.stringify({ registration: reg, import_id: ctx.importId })],
      );
      return { entityId: updated.id, status: 'updated' };
    }
    const taken = await queryOne(
      `select 1 from vehicles where regexp_replace(upper(registration_number), '[^A-Z0-9]', '', 'g') = $1`, [regKey(reg)], client,
    );
    if (taken) throw conflict(`Vehicle ${reg} was registered after validation; re-validate to update it`);
    const inserted = await queryOne<{ id: string }>(
      `insert into vehicles (branch_id, registration_number, vehicle_type, model, capacity, fuel_type, driver_user_id, insurance_expiry,
                             odometer_km, next_service_due, gps_provider, gps_device_id, notes)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
      [ctx.branchId, reg, ...details],
      client,
    );
    if (!inserted) throw new Error('Vehicle insert failed');
    await client.query(
      `insert into activity_logs (user_id, branch_id, action, entity_type, entity_id, details) values ($1,$2,'vehicle.created','vehicle',$3,$4)`,
      [ctx.userId, ctx.branchId, inserted.id, JSON.stringify({ registration: reg, import_id: ctx.importId })],
    );
    return { entityId: inserted.id, status: 'imported' };
  },
};
