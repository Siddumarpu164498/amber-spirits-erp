import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { query, queryOne, withTransaction } from '../../db/pool.js';
import { assertBranchAccess, resolveBranchFilter } from '../../lib/branchScope.js';
import { businessToday, resolveDateRange } from '../../lib/dates.js';
import { AppError, badRequest, conflict, forbidden, notFound, unauthorized } from '../../lib/errors.js';
import { pagedQuery, round2 } from '../../lib/paging.js';
import { nullableText, paginationSchema, parse, uuidParam } from '../../lib/validation.js';
import { getAuth, requirePermission } from '../../middleware/auth.js';
import { logActivity } from '../../services/activity.service.js';
import { notifyAdminsAndBranch } from '../../services/notification.service.js';
import { nextDocumentNumber } from '../../services/sequence.service.js';
import { reversePlace, roadRoute, searchPlaces } from './geo.service.js';

const router = Router();
type Auth = ReturnType<typeof getAuth>;

const optionalUuid = z.preprocess((v) => (v === '' ? null : v), z.guid().nullable().optional());
const optionalDate = z.preprocess((v) => (v === '' ? null : v), z.iso.date('Use YYYY-MM-DD').nullable().optional());
const optionalNumber = z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().min(0).max(9_999_999).nullable().optional());

/** Fleet managers hold vehicles.create; drivers only hold vehicles.update for their own vehicle. */
const isFleetManager = (auth: Auth) => auth.permissions.has('vehicles.create');

async function loadVehicle(id: string) {
  const vehicle = await queryOne<{ id: string; branch_id: string; status: string; driver_user_id: string | null; registration_number: string; odometer_km: number | null }>(
    `select id, branch_id, status, driver_user_id, registration_number, odometer_km from vehicles where id = $1`, [id],
  );
  if (!vehicle) throw notFound('Vehicle not found');
  return vehicle;
}

function assertDriverOrManager(auth: Auth, vehicle: { branch_id: string; driver_user_id: string | null }, tripDriver?: string | null) {
  assertBranchAccess(auth, vehicle.branch_id);
  if (isFleetManager(auth)) return;
  if (vehicle.driver_user_id === auth.user.id || tripDriver === auth.user.id) return;
  throw forbidden('Only the assigned driver or a fleet manager can do this');
}

const VEHICLE_SELECT = `
  v.*, b.name as branch_name, du.full_name as driver_name, du.phone as driver_phone,
  loc.latitude, loc.longitude, loc.speed_kmh, loc.heading, loc.recorded_at as location_at, loc.source as location_source,
  tr.id as active_trip_id, tr.trip_number as active_trip_number, tr.destination as active_trip_destination,
  (select coalesce(sum(f.amount), 0) from vehicle_fuel_logs f where f.vehicle_id = v.id and f.fill_date >= date_trunc('month', current_date)) as fuel_this_month,
  (select min(m.service_date) from vehicle_maintenance m where m.vehicle_id = v.id and m.status = 'scheduled') as next_scheduled_service`;
const VEHICLE_FROM = `
  from vehicles v
  join branches b on b.id = v.branch_id
  left join users du on du.id = v.driver_user_id
  left join lateral (select latitude, longitude, speed_kmh, heading, recorded_at, source from vehicle_locations l
                      where l.vehicle_id = v.id order by recorded_at desc limit 1) loc on true
  left join vehicle_trips tr on tr.vehicle_id = v.id and tr.status = 'in_progress'`;

router.get('/', requirePermission('vehicles.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    search: z.string().trim().max(100).optional(),
    status: z.enum(['available', 'on_trip', 'maintenance', 'inactive']).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const where = `
    where ($1::uuid[] is null or v.branch_id = any($1))
      and ($2::text is null or v.registration_number ilike '%' || $2 || '%' or v.model ilike '%' || $2 || '%' or du.full_name ilike '%' || $2 || '%')
      and ($3::text is null or v.status = $3)`;
  const params = [branchIds, filters.search || null, filters.status ?? null];
  const [result, counts] = await Promise.all([
    pagedQuery({ select: VEHICLE_SELECT, from: `${VEHICLE_FROM} ${where}`, orderBy: 'v.registration_number', params, page: filters.page, pageSize: filters.pageSize }),
    query(`select v.status, count(*)::int as count from vehicles v where ($1::uuid[] is null or v.branch_id = any($1)) group by 1`, [branchIds]),
  ]);
  res.json({ ...result, counts, gps_ingest_enabled: Boolean(env.GPS_INGEST_API_KEY) });
});

router.get('/drivers', requirePermission('vehicles.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchId = parse(uuidParam, req.query.branch_id);
  assertBranchAccess(auth, branchId);
  const rows = await query(
    `select u.id, u.full_name, u.phone, r.code as role_code, r.name as role_name
       from users u join roles r on r.id = u.role_id join user_branches ub on ub.user_id = u.id and ub.branch_id = $1
      where u.is_active order by (r.code = 'driver') desc, u.full_name`,
    [branchId],
  );
  res.json({ data: rows });
});

/** Latest real position of each vehicle. Vehicles that never reported a position are listed without coordinates. */
router.get('/live', requirePermission('vehicles.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const rows = await query(
    `select v.id, v.registration_number, v.vehicle_type, v.status, v.gps_provider, v.gps_device_id, b.name as branch_name, du.full_name as driver_name,
            loc.latitude, loc.longitude, loc.speed_kmh, loc.heading, loc.accuracy_m, loc.recorded_at, loc.source,
            tr.id as trip_id, tr.trip_number, tr.start_location, tr.destination, tr.start_time as trip_started_at,
            tr.start_lat, tr.start_lng, tr.dest_lat, tr.dest_lng, tr.planned_distance_km, tr.planned_duration_min
       from vehicles v join branches b on b.id = v.branch_id left join users du on du.id = v.driver_user_id
       left join lateral (select latitude, longitude, speed_kmh, heading, accuracy_m, recorded_at, source from vehicle_locations l
                           where l.vehicle_id = v.id order by recorded_at desc limit 1) loc on true
       left join vehicle_trips tr on tr.vehicle_id = v.id and tr.status = 'in_progress'
      where ($1::uuid[] is null or v.branch_id = any($1)) and v.status <> 'inactive'
      order by v.registration_number`,
    [branchIds],
  );
  res.json({ data: rows, gps_ingest_enabled: Boolean(env.GPS_INGEST_API_KEY) });
});


// ---------------------------------------------------------------------
// Maps: place search, reverse geocoding, saved places and road routes
// (declared before '/:id' so these paths are not read as vehicle ids)
// ---------------------------------------------------------------------

const latSchema = z.coerce.number().min(-90).max(90);
const lngSchema = z.coerce.number().min(-180).max(180);

router.get('/geo/search', requirePermission('vehicles.view'), async (req, res) => {
  const q = parse(z.object({ q: z.string().trim().max(200).default(''), lat: latSchema.optional(), lng: lngSchema.optional() }), req.query);
  const near = q.lat != null && q.lng != null ? { lat: q.lat, lng: q.lng } : undefined;
  res.json({ data: await searchPlaces(q.q, near) });
});

router.get('/geo/reverse', requirePermission('vehicles.view'), async (req, res) => {
  const q = parse(z.object({ lat: latSchema, lng: lngSchema }), req.query);
  const place = await reversePlace(q.lat, q.lng);
  res.json({ data: place ?? { label: `${q.lat.toFixed(5)}, ${q.lng.toFixed(5)}`, short: `${q.lat.toFixed(5)}, ${q.lng.toFixed(5)}`, lat: q.lat, lng: q.lng } });
});

/** Quick picks: branches with a map position, and places used on recent trips. */
router.get('/geo/places', requirePermission('vehicles.view'), async (req, res) => {
  const auth = getAuth(req);
  const branchIds = resolveBranchFilter(auth, req.query.branch_id);
  const [branches, recent] = await Promise.all([
    query(
      `select b.name || coalesce(' · ' || b.city, '') as short, b.name || ', ' || b.address_line || coalesce(', ' || b.city, '') as label,
              wb.latitude as lat, wb.longitude as lng, 'branch' as kind
         from branches b join website_branches wb on wb.branch_id = b.id
        where wb.latitude is not null and ($1::uuid[] is null or b.id = any($1))
        order by b.name`,
      [branchIds],
    ),
    query(
      `select distinct on (lower(place)) place as short, place as label, lat, lng, 'recent' as kind
         from (
           select start_location as place, start_lat as lat, start_lng as lng, created_at from vehicle_trips
            where start_lat is not null and ($1::uuid[] is null or branch_id = any($1))
           union all
           select destination, dest_lat, dest_lng, created_at from vehicle_trips
            where dest_lat is not null and ($1::uuid[] is null or branch_id = any($1))
         ) p
        order by lower(place), created_at desc
        limit 30`,
      [branchIds],
    ),
  ]);
  res.json({ data: [...branches, ...recent] });
});

const pointPairSchema = z.object({ from_lat: latSchema, from_lng: lngSchema, to_lat: latSchema, to_lng: lngSchema });

router.get('/geo/route', requirePermission('vehicles.view'), async (req, res) => {
  const q = parse(pointPairSchema, req.query);
  res.json({ data: await roadRoute({ lat: q.from_lat, lng: q.from_lng }, { lat: q.to_lat, lng: q.to_lng }) });
});

router.get('/:id', requirePermission('vehicles.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const vehicle = await queryOne<{ branch_id: string }>(`select ${VEHICLE_SELECT} ${VEHICLE_FROM} where v.id = $1`, [id]);
  if (!vehicle) throw notFound('Vehicle not found');
  assertBranchAccess(auth, vehicle.branch_id);
  const [trips, fuel, maintenance, stats] = await Promise.all([
    query(`select t.*, u.full_name as driver_name from vehicle_trips t left join users u on u.id = t.driver_user_id where t.vehicle_id = $1 order by t.created_at desc limit 10`, [id]),
    query(`select * from vehicle_fuel_logs where vehicle_id = $1 order by fill_date desc, created_at desc limit 10`, [id]),
    query(`select * from vehicle_maintenance where vehicle_id = $1 order by service_date desc limit 10`, [id]),
    queryOne(
      `select (select coalesce(sum(distance_km), 0) from vehicle_trips where vehicle_id = $1 and status = 'completed') as total_km,
              (select count(*)::int from vehicle_trips where vehicle_id = $1 and status = 'completed') as completed_trips,
              (select coalesce(sum(amount), 0) from vehicle_fuel_logs where vehicle_id = $1) as total_fuel_cost,
              (select coalesce(sum(litres), 0) from vehicle_fuel_logs where vehicle_id = $1) as total_litres,
              (select coalesce(sum(cost), 0) from vehicle_maintenance where vehicle_id = $1 and status = 'completed') as total_maintenance_cost`,
      [id],
    ),
  ]);
  res.json({ data: { ...vehicle, trips, fuel, maintenance, stats } });
});

const vehicleSchema = z.object({
  branch_id: z.guid('Select a branch'),
  registration_number: z.string().trim().toUpperCase().regex(/^[A-Z0-9 -]{4,20}$/, 'Enter a valid registration number'),
  vehicle_type: z.enum(['van', 'truck', 'bike', 'car', 'other']),
  model: nullableText(100),
  capacity: nullableText(60),
  fuel_type: z.preprocess((v) => (v === '' ? null : v), z.enum(['petrol', 'diesel', 'cng', 'electric', 'hybrid', 'other']).nullable().optional()),
  driver_user_id: optionalUuid,
  insurance_expiry: optionalDate,
  odometer_km: optionalNumber,
  next_service_due: optionalDate,
  gps_provider: nullableText(80),
  gps_device_id: nullableText(120),
  notes: nullableText(1000),
});

async function assertDriver(branchId: string, driverId: string | null | undefined) {
  if (!driverId) return;
  const ok = await queryOne(`select 1 from users u join user_branches ub on ub.user_id = u.id where u.id = $1 and ub.branch_id = $2 and u.is_active`, [driverId, branchId]);
  if (!ok) throw badRequest('The driver must be an active user of this branch', { driver_user_id: 'Invalid driver' });
}

router.post('/', requirePermission('vehicles.create'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(vehicleSchema, req.body);
  assertBranchAccess(auth, body.branch_id);
  await assertDriver(body.branch_id, body.driver_user_id);
  const row = await queryOne<{ id: string }>(
    `insert into vehicles (branch_id, registration_number, vehicle_type, model, capacity, fuel_type, driver_user_id, insurance_expiry,
                           odometer_km, next_service_due, gps_provider, gps_device_id, notes)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
    [body.branch_id, body.registration_number, body.vehicle_type, body.model ?? null, body.capacity ?? null, body.fuel_type ?? null,
      body.driver_user_id ?? null, body.insurance_expiry ?? null, body.odometer_km ?? null, body.next_service_due ?? null,
      body.gps_provider ?? null, body.gps_device_id ?? null, body.notes ?? null],
  );
  await logActivity(req, { userId: auth.user.id, action: 'vehicle.created', entityType: 'vehicle', entityId: row?.id, branchId: body.branch_id, details: { registration: body.registration_number } });
  res.status(201).json({ data: row });
});

router.put('/:id', requirePermission('vehicles.create', 'vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(vehicleSchema, req.body);
  const existing = await loadVehicle(id);
  assertBranchAccess(auth, existing.branch_id);
  assertBranchAccess(auth, body.branch_id);
  await assertDriver(body.branch_id, body.driver_user_id);
  if (existing.status === 'on_trip' && existing.branch_id !== body.branch_id) throw conflict('Finish the current trip before moving the vehicle to another branch');
  await query(
    `update vehicles set branch_id=$2, registration_number=$3, vehicle_type=$4, model=$5, capacity=$6, fuel_type=$7, driver_user_id=$8,
            insurance_expiry=$9, odometer_km=$10, next_service_due=$11, gps_provider=$12, gps_device_id=$13, notes=$14 where id = $1`,
    [id, body.branch_id, body.registration_number, body.vehicle_type, body.model ?? null, body.capacity ?? null, body.fuel_type ?? null,
      body.driver_user_id ?? null, body.insurance_expiry ?? null, body.odometer_km ?? null, body.next_service_due ?? null,
      body.gps_provider ?? null, body.gps_device_id ?? null, body.notes ?? null],
  );
  await logActivity(req, { userId: auth.user.id, action: 'vehicle.updated', entityType: 'vehicle', entityId: id, branchId: body.branch_id, details: { registration: body.registration_number } });
  res.json({ data: { id } });
});

router.patch('/:id/status', requirePermission('vehicles.create', 'vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { status } = parse(z.object({ status: z.enum(['available', 'maintenance', 'inactive']) }), req.body);
  const vehicle = await loadVehicle(id);
  assertBranchAccess(auth, vehicle.branch_id);
  if (vehicle.status === 'on_trip') throw conflict('End or cancel the active trip first');
  await query(`update vehicles set status = $2 where id = $1`, [id, status]);
  await logActivity(req, { userId: auth.user.id, action: 'vehicle.status_changed', entityType: 'vehicle', entityId: id, branchId: vehicle.branch_id, details: { from: vehicle.status, to: status } });
  res.json({ data: { id, status } });
});

router.delete('/:id', requirePermission('vehicles.delete'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const vehicle = await loadVehicle(id);
  assertBranchAccess(auth, vehicle.branch_id);
  const used = await queryOne(
    `select 1 where exists (select 1 from vehicle_trips where vehicle_id = $1) or exists (select 1 from vehicle_fuel_logs where vehicle_id = $1)
       or exists (select 1 from vehicle_maintenance where vehicle_id = $1)`,
    [id],
  );
  if (used) throw conflict('This vehicle has trip, fuel or maintenance history. Mark it inactive instead.');
  await query(`delete from vehicles where id = $1`, [id]);
  await logActivity(req, { userId: auth.user.id, action: 'vehicle.deleted', entityType: 'vehicle', entityId: id, branchId: vehicle.branch_id, details: { registration: vehicle.registration_number } });
  res.json({ data: { id } });
});

// ---------------------------------------------------------------------
// Trips
// ---------------------------------------------------------------------

router.get('/trips/list', requirePermission('vehicles.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    vehicle_id: z.guid().optional(),
    status: z.enum(['planned', 'in_progress', 'completed', 'cancelled']).optional(),
    search: z.string().trim().max(100).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const range = resolveDateRange(req.query, 'last_30_days');
  const result = await pagedQuery({
    select: `t.*, v.registration_number, b.name as branch_name, u.full_name as driver_name,
             round(extract(epoch from (coalesce(t.end_time, now()) - t.start_time)) / 60.0) as duration_minutes,
             (select coalesce(sum(amount), 0) from vehicle_fuel_logs f where f.trip_id = t.id) as fuel_cost`,
    from: `from vehicle_trips t join vehicles v on v.id = t.vehicle_id join branches b on b.id = t.branch_id left join users u on u.id = t.driver_user_id
           where ($1::uuid[] is null or t.branch_id = any($1)) and t.created_at >= $2::date and t.created_at < $3::date + 1
             and ($4::uuid is null or t.vehicle_id = $4) and ($5::text is null or t.status = $5)
             and ($6::text is null or t.trip_number ilike '%' || $6 || '%' or t.destination ilike '%' || $6 || '%' or t.start_location ilike '%' || $6 || '%')`,
    orderBy: 't.created_at desc',
    params: [branchIds, range.from, range.to, filters.vehicle_id ?? null, filters.status ?? null, filters.search || null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json({ ...result, range });
});

const optionalLat = z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(-90).max(90).nullable().optional());
const optionalLng = z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(-180).max(180).nullable().optional());
const tripCoordsShape = { start_lat: optionalLat, start_lng: optionalLng, dest_lat: optionalLat, dest_lng: optionalLng };

function checkTripCoords(v: { start_lat?: number | null; start_lng?: number | null; dest_lat?: number | null; dest_lng?: number | null }, ctx: z.RefinementCtx) {
  if ((v.start_lat == null) !== (v.start_lng == null)) ctx.addIssue({ code: 'custom', path: ['start_location'], message: 'Pick the start point again' });
  if ((v.dest_lat == null) !== (v.dest_lng == null)) ctx.addIssue({ code: 'custom', path: ['destination'], message: 'Pick the destination again' });
  if (v.start_lat != null && v.dest_lat != null && v.start_lat === v.dest_lat && v.start_lng === v.dest_lng) {
    ctx.addIssue({ code: 'custom', path: ['destination'], message: 'Destination is the same place as the start' });
  }
}

type TripCoords = { start_lat?: number | null; start_lng?: number | null; dest_lat?: number | null; dest_lng?: number | null };

/** Road route between the trip's two points; null when either point is missing or the route service is down. */
async function planRoute(c: TripCoords) {
  if (c.start_lat == null || c.start_lng == null || c.dest_lat == null || c.dest_lng == null) return null;
  try {
    return await roadRoute({ lat: c.start_lat, lng: c.start_lng }, { lat: c.dest_lat, lng: c.dest_lng });
  } catch (error) {
    console.warn('Trip route not planned:', error instanceof Error ? error.message : error);
    return null;
  }
}

async function saveRoute(client: Parameters<Parameters<typeof withTransaction>[0]>[0], tripId: string, route: Awaited<ReturnType<typeof planRoute>>) {
  await client.query(`update vehicle_trips set planned_distance_km = $2, planned_duration_min = $3 where id = $1`, [tripId, route?.distance_km ?? null, route?.duration_min ?? null]);
  if (!route) {
    await client.query(`delete from vehicle_trip_routes where trip_id = $1`, [tripId]);
    return;
  }
  await client.query(
    `insert into vehicle_trip_routes (trip_id, geometry, distance_km, duration_min, provider) values ($1, $2, $3, $4, $5)
     on conflict (trip_id) do update set geometry = excluded.geometry, distance_km = excluded.distance_km,
       duration_min = excluded.duration_min, provider = excluded.provider, created_at = now()`,
    [tripId, JSON.stringify(route.geometry), route.distance_km, route.duration_min, route.provider],
  );
}

const tripSchema = z.object({
  vehicle_id: z.guid('Select a vehicle'),
  driver_user_id: optionalUuid,
  purpose: nullableText(200),
  start_location: z.string().trim().min(2, 'Enter the start location').max(200),
  destination: z.string().trim().min(2, 'Enter the destination').max(200),
  ...tripCoordsShape,
  start_odometer: optionalNumber,
  start_now: z.boolean().default(false),
  notes: nullableText(500),
}).superRefine(checkTripCoords);

async function startTrip(client: Parameters<Parameters<typeof withTransaction>[0]>[0], tripId: string, vehicleId: string, odometer: number | null) {
  const vehicle = await queryOne<{ status: string }>(`select status from vehicles where id = $1 for update`, [vehicleId], client);
  if (vehicle?.status !== 'available') throw conflict(`The vehicle is ${vehicle?.status ?? 'unavailable'} and cannot start a trip`);
  // Without a reading at the start, the vehicle's last known odometer is the trip's starting point.
  await client.query(
    `update vehicle_trips set status = 'in_progress', start_time = now(),
            start_odometer = coalesce($2, greatest(start_odometer, (select odometer_km from vehicles where id = $3))) where id = $1`,
    [tripId, odometer, vehicleId],
  );
  await client.query(`update vehicles set status = 'on_trip', odometer_km = greatest(coalesce(odometer_km, 0), coalesce($2, 0)) where id = $1`, [vehicleId, odometer]);
}

router.post('/trips', requirePermission('vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(tripSchema, req.body);
  const vehicle = await loadVehicle(body.vehicle_id);
  assertDriverOrManager(auth, vehicle);
  // Drivers plan trips for themselves only; fleet managers may assign any driver of the branch.
  if (!isFleetManager(auth) && body.driver_user_id && body.driver_user_id !== auth.user.id) {
    throw forbidden('Drivers can only plan trips for themselves');
  }
  const driverId = isFleetManager(auth) ? body.driver_user_id ?? vehicle.driver_user_id ?? null : auth.user.id;
  await assertDriver(vehicle.branch_id, driverId);
  if (vehicle.status === 'inactive') throw conflict('This vehicle is inactive');
  if (body.start_odometer != null && vehicle.odometer_km != null && body.start_odometer < vehicle.odometer_km) {
    throw badRequest(`Odometer cannot be lower than the last reading (${vehicle.odometer_km} km)`, { start_odometer: 'Too low' });
  }
  const route = await planRoute(body);
  const id = await withTransaction(async (client) => {
    const number = await nextDocumentNumber(client, vehicle.branch_id, 'TRP');
    const row = await queryOne<{ id: string }>(
      `insert into vehicle_trips (vehicle_id, branch_id, driver_user_id, trip_number, purpose, start_location, destination, start_odometer, notes, created_by,
                                  start_lat, start_lng, dest_lat, dest_lng)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
      [vehicle.id, vehicle.branch_id, driverId, number, body.purpose ?? null, body.start_location, body.destination, body.start_odometer ?? null, body.notes ?? null, auth.user.id,
       body.start_lat ?? null, body.start_lng ?? null, body.dest_lat ?? null, body.dest_lng ?? null],
      client,
    );
    if (!row) throw new Error('Trip insert failed');
    await saveRoute(client, row.id, route);
    if (body.start_now) await startTrip(client, row.id, vehicle.id, body.start_odometer ?? null);
    await logActivity(req, {
      userId: auth.user.id, action: body.start_now ? 'trip.started' : 'trip.planned', entityType: 'vehicle_trip', entityId: row.id,
      branchId: vehicle.branch_id, details: { trip: number, vehicle: vehicle.registration_number, to: body.destination },
    }, client);
    return row.id;
  });
  res.status(201).json({ data: { id } });
});

async function loadTrip(id: string) {
  const trip = await queryOne<{ id: string; vehicle_id: string; branch_id: string; status: string; driver_user_id: string | null; start_odometer: number | null; trip_number: string }>(
    `select id, vehicle_id, branch_id, status, driver_user_id, start_odometer, trip_number from vehicle_trips where id = $1`, [id],
  );
  if (!trip) throw notFound('Trip not found');
  return trip;
}

/** Everything the trip map needs: both points, the planned road route and the GPS track driven so far. */
router.get('/trips/:id/map', requirePermission('vehicles.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const trip = await queryOne<{ branch_id: string; vehicle_id: string }>(
    `select t.*, v.registration_number, v.status as vehicle_status, u.full_name as driver_name, u.phone as driver_phone, b.name as branch_name,
            round(extract(epoch from (coalesce(t.end_time, now()) - t.start_time)) / 60.0) as duration_minutes
       from vehicle_trips t join vehicles v on v.id = t.vehicle_id join branches b on b.id = t.branch_id
       left join users u on u.id = t.driver_user_id
      where t.id = $1`,
    [id],
  );
  if (!trip) throw notFound('Trip not found');
  assertBranchAccess(auth, trip.branch_id);
  const [route, track] = await Promise.all([
    queryOne(`select geometry, distance_km, duration_min, provider from vehicle_trip_routes where trip_id = $1`, [id]),
    query(
      `select latitude, longitude, speed_kmh, heading, recorded_at from vehicle_locations where trip_id = $1 order by recorded_at limit 5000`,
      [id],
    ),
  ]);
  res.json({ data: { trip, route, track } });
});

const tripPlacesSchema = z.object({
  start_location: z.string().trim().min(2, 'Enter the start location').max(200),
  destination: z.string().trim().min(2, 'Enter the destination').max(200),
  ...tripCoordsShape,
}).superRefine(checkTripCoords);

/** Set or correct a trip's source/destination (and re-plan its road route) while it is planned or running. */
router.put('/trips/:id/places', requirePermission('vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(tripPlacesSchema, req.body);
  const trip = await loadTrip(id);
  const vehicle = await loadVehicle(trip.vehicle_id);
  assertDriverOrManager(auth, vehicle, trip.driver_user_id);
  if (!['planned', 'in_progress'].includes(trip.status)) throw conflict(`This trip is already ${trip.status} and its route can no longer change`);
  const route = await planRoute(body);
  await withTransaction(async (client) => {
    await client.query(
      `update vehicle_trips set start_location = $2, destination = $3, start_lat = $4, start_lng = $5, dest_lat = $6, dest_lng = $7, updated_at = now() where id = $1`,
      [id, body.start_location, body.destination, body.start_lat ?? null, body.start_lng ?? null, body.dest_lat ?? null, body.dest_lng ?? null],
    );
    await saveRoute(client, id, route);
    await logActivity(req, { userId: auth.user.id, action: 'trip.route_updated', entityType: 'vehicle_trip', entityId: id, branchId: trip.branch_id, details: { trip: trip.trip_number, to: body.destination } }, client);
  });
  res.json({ data: { id, planned_distance_km: route?.distance_km ?? null, planned_duration_min: route?.duration_min ?? null } });
});

router.post('/trips/:id/start', requirePermission('vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { start_odometer } = parse(z.object({ start_odometer: optionalNumber }), req.body);
  const trip = await loadTrip(id);
  const vehicle = await loadVehicle(trip.vehicle_id);
  assertDriverOrManager(auth, vehicle, trip.driver_user_id);
  if (trip.status !== 'planned') throw conflict(`This trip is already ${trip.status.replace('_', ' ')}`);
  if (start_odometer != null && vehicle.odometer_km != null && start_odometer < vehicle.odometer_km) {
    throw badRequest(`Odometer cannot be lower than the last reading (${vehicle.odometer_km} km)`, { start_odometer: 'Too low' });
  }
  await withTransaction(async (client) => {
    await startTrip(client, id, trip.vehicle_id, start_odometer ?? null);
    await logActivity(req, { userId: auth.user.id, action: 'trip.started', entityType: 'vehicle_trip', entityId: id, branchId: trip.branch_id, details: { trip: trip.trip_number } }, client);
  });
  res.json({ data: { id } });
});

router.post('/trips/:id/end', requirePermission('vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({ end_odometer: optionalNumber, distance_km: optionalNumber, notes: nullableText(500) }), req.body);
  const trip = await loadTrip(id);
  const vehicle = await loadVehicle(trip.vehicle_id);
  assertDriverOrManager(auth, vehicle, trip.driver_user_id);
  if (trip.status !== 'in_progress') throw conflict('Only trips in progress can be ended');
  if (body.end_odometer != null && trip.start_odometer != null && body.end_odometer < trip.start_odometer) {
    throw badRequest('End odometer cannot be lower than the start reading', { end_odometer: 'Too low' });
  }
  if (body.end_odometer != null && vehicle.odometer_km != null && body.end_odometer < vehicle.odometer_km) {
    throw badRequest(`End odometer cannot be lower than the last reading (${vehicle.odometer_km} km)`, { end_odometer: 'Too low' });
  }
  const distance = body.end_odometer != null && trip.start_odometer != null ? round2(body.end_odometer - trip.start_odometer) : body.distance_km ?? null;
  if (distance == null) throw badRequest('Enter the end odometer reading or the distance travelled', { end_odometer: 'Required' });
  await withTransaction(async (client) => {
    await client.query(
      `update vehicle_trips set status = 'completed', end_time = now(), end_odometer = $2, distance_km = $3, notes = coalesce($4, notes) where id = $1`,
      [id, body.end_odometer ?? null, distance, body.notes ?? null],
    );
    await client.query(
      `update vehicles set status = 'available', odometer_km = greatest(coalesce(odometer_km, 0), coalesce($2::numeric, coalesce(odometer_km, 0) + $3::numeric)) where id = $1`,
      [trip.vehicle_id, body.end_odometer ?? null, distance],
    );
    await logActivity(req, { userId: auth.user.id, action: 'trip.completed', entityType: 'vehicle_trip', entityId: id, branchId: trip.branch_id, details: { trip: trip.trip_number, distance_km: distance } }, client);
  });
  res.json({ data: { id, distance_km: distance } });
});

router.post('/trips/:id/cancel', requirePermission('vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const { reason } = parse(z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) }), req.body);
  const trip = await loadTrip(id);
  const vehicle = await loadVehicle(trip.vehicle_id);
  assertDriverOrManager(auth, vehicle, trip.driver_user_id);
  if (!['planned', 'in_progress'].includes(trip.status)) throw conflict(`This trip is already ${trip.status}`);
  await withTransaction(async (client) => {
    await client.query(`update vehicle_trips set status = 'cancelled', end_time = case when start_time is not null then now() end, notes = trim(coalesce(notes, '') || ' Cancelled: ' || $2) where id = $1`, [id, reason]);
    if (trip.status === 'in_progress') await client.query(`update vehicles set status = 'available' where id = $1 and status = 'on_trip'`, [trip.vehicle_id]);
    await logActivity(req, { userId: auth.user.id, action: 'trip.cancelled', entityType: 'vehicle_trip', entityId: id, branchId: trip.branch_id, details: { trip: trip.trip_number, reason } }, client);
  });
  res.json({ data: { id } });
});

// ---------------------------------------------------------------------
// Fuel and maintenance (optionally raising a transportation/maintenance expense for approval)
// ---------------------------------------------------------------------

/** Tells approvers about an expense raised from a fuel or maintenance entry (after the transaction commits). */
async function notifyRaisedExpense(input: { branchId: string; category: string; amount: number; description: string; userId: string }) {
  await notifyAdminsAndBranch({
    type: 'info', title: 'Expense awaiting approval', message: `${input.category} · ${input.amount.toFixed(2)} — ${input.description}`,
    link: '/expenses?status=pending', branchId: input.branchId,
  }, { excludeUserId: input.userId, roles: ['accountant'] });
}

async function raiseExpense(client: Parameters<Parameters<typeof withTransaction>[0]>[0], input: { branchId: string; category: 'transportation' | 'maintenance'; description: string; amount: number; date: string; vendor: string | null; userId: string }) {
  const row = await queryOne<{ id: string }>(
    `insert into expenses (branch_id, category, description, amount, expense_date, vendor, status, created_by)
     values ($1,$2,$3,$4,$5,$6,'pending',$7) returning id`,
    [input.branchId, input.category, input.description, input.amount, input.date, input.vendor, input.userId], client,
  );
  return row?.id ?? null;
}

router.get('/fuel/list', requirePermission('vehicles.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({ branch_id: z.string().optional(), vehicle_id: z.guid().optional() }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const range = resolveDateRange(req.query, 'this_month');
  const where = `where ($1::uuid[] is null or f.branch_id = any($1)) and f.fill_date between $2 and $3 and ($4::uuid is null or f.vehicle_id = $4)`;
  const params = [branchIds, range.from, range.to, filters.vehicle_id ?? null];
  const [result, totals] = await Promise.all([
    pagedQuery({
      select: `f.*, v.registration_number, b.name as branch_name, t.trip_number, e.status as expense_status, u.full_name as created_by_name`,
      from: `from vehicle_fuel_logs f join vehicles v on v.id = f.vehicle_id join branches b on b.id = f.branch_id
             left join vehicle_trips t on t.id = f.trip_id left join expenses e on e.id = f.expense_id left join users u on u.id = f.created_by ${where}`,
      orderBy: 'f.fill_date desc, f.created_at desc', params, page: filters.page, pageSize: filters.pageSize,
    }),
    queryOne(`select coalesce(sum(f.amount), 0) as amount, coalesce(sum(f.litres), 0) as litres, count(*)::int as count from vehicle_fuel_logs f ${where}`, params),
  ]);
  res.json({ ...result, totals, range });
});

const fuelSchema = z.object({
  vehicle_id: z.guid('Select a vehicle'),
  trip_id: optionalUuid,
  fill_date: z.iso.date('Enter the date'),
  litres: z.coerce.number().positive('Enter litres').max(10_000),
  amount: z.coerce.number().positive('Enter the amount').max(10_000_000),
  odometer_km: optionalNumber,
  station: nullableText(150),
  create_expense: z.boolean().default(true),
});

router.post('/fuel', requirePermission('vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(fuelSchema, req.body);
  const vehicle = await loadVehicle(body.vehicle_id);
  assertDriverOrManager(auth, vehicle);
  if (body.fill_date > businessToday()) throw badRequest('Fuel date cannot be in the future', { fill_date: 'Invalid' });
  if (body.trip_id) {
    const trip = await loadTrip(body.trip_id);
    if (trip.vehicle_id !== vehicle.id) throw badRequest('That trip belongs to another vehicle', { trip_id: 'Invalid' });
  }
  const id = await withTransaction(async (client) => {
    const expenseId = body.create_expense
      ? await raiseExpense(client, {
        branchId: vehicle.branch_id, category: 'transportation', amount: body.amount, date: body.fill_date, vendor: body.station ?? null,
        description: `Fuel ${body.litres} L for ${vehicle.registration_number}`, userId: auth.user.id,
      })
      : null;
    const row = await queryOne<{ id: string }>(
      `insert into vehicle_fuel_logs (vehicle_id, branch_id, trip_id, fill_date, litres, amount, odometer_km, station, expense_id, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
      [vehicle.id, vehicle.branch_id, body.trip_id ?? null, body.fill_date, body.litres, body.amount, body.odometer_km ?? null, body.station ?? null, expenseId, auth.user.id],
      client,
    );
    if (body.odometer_km != null) {
      await client.query(`update vehicles set odometer_km = greatest(coalesce(odometer_km, 0), $2) where id = $1`, [vehicle.id, body.odometer_km]);
    }
    await logActivity(req, { userId: auth.user.id, action: 'vehicle.fuel_logged', entityType: 'vehicle', entityId: vehicle.id, branchId: vehicle.branch_id, details: { litres: body.litres, amount: body.amount, expense_id: expenseId } }, client);
    return row?.id;
  });
  if (body.create_expense) {
    await notifyRaisedExpense({
      branchId: vehicle.branch_id, category: 'transportation', amount: body.amount,
      description: `Fuel ${body.litres} L for ${vehicle.registration_number}`, userId: auth.user.id,
    });
  }
  res.status(201).json({ data: { id } });
});

router.delete('/fuel/:id', requirePermission('vehicles.create', 'vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const log = await queryOne<{ branch_id: string; vehicle_id: string; expense_id: string | null; expense_status: string | null; amount: number }>(
    `select f.branch_id, f.vehicle_id, f.expense_id, e.status as expense_status, f.amount from vehicle_fuel_logs f left join expenses e on e.id = f.expense_id where f.id = $1`, [id],
  );
  if (!log) throw notFound('Fuel entry not found');
  assertBranchAccess(auth, log.branch_id);
  if (log.expense_status && !['pending', 'rejected'].includes(log.expense_status)) throw conflict('The linked expense is already approved. Ask finance to reverse it first.');
  await withTransaction(async (client) => {
    await client.query(`delete from vehicle_fuel_logs where id = $1`, [id]);
    if (log.expense_id) await client.query(`delete from expenses where id = $1`, [log.expense_id]);
    await logActivity(req, { userId: auth.user.id, action: 'vehicle.fuel_deleted', entityType: 'vehicle', entityId: log.vehicle_id, branchId: log.branch_id, details: { amount: log.amount } }, client);
  });
  res.json({ data: { id } });
});

router.get('/maintenance/list', requirePermission('vehicles.view'), async (req, res) => {
  const auth = getAuth(req);
  const filters = parse(paginationSchema.extend({
    branch_id: z.string().optional(),
    vehicle_id: z.guid().optional(),
    status: z.enum(['scheduled', 'completed', 'cancelled']).optional(),
  }), req.query);
  const branchIds = resolveBranchFilter(auth, filters.branch_id);
  const result = await pagedQuery({
    select: `m.*, v.registration_number, b.name as branch_name, e.status as expense_status`,
    from: `from vehicle_maintenance m join vehicles v on v.id = m.vehicle_id join branches b on b.id = m.branch_id left join expenses e on e.id = m.expense_id
           where ($1::uuid[] is null or m.branch_id = any($1)) and ($2::uuid is null or m.vehicle_id = $2) and ($3::text is null or m.status = $3)`,
    orderBy: `case m.status when 'scheduled' then 0 else 1 end, m.service_date desc`,
    params: [branchIds, filters.vehicle_id ?? null, filters.status ?? null],
    page: filters.page,
    pageSize: filters.pageSize,
  });
  res.json(result);
});

const maintenanceSchema = z.object({
  vehicle_id: z.guid('Select a vehicle'),
  service_date: z.iso.date('Enter the service date'),
  service_type: z.string().trim().min(2, 'Enter the service type').max(100),
  description: nullableText(1000),
  cost: z.coerce.number().min(0).max(10_000_000).default(0),
  odometer_km: optionalNumber,
  vendor: nullableText(150),
  next_due_date: optionalDate,
  status: z.enum(['scheduled', 'completed']).default('scheduled'),
  create_expense: z.boolean().default(true),
});

async function applyCompletedService(client: Parameters<Parameters<typeof withTransaction>[0]>[0], vehicleId: string, serviceDate: string, nextDue: string | null, odometer: number | null) {
  await client.query(
    `update vehicles set last_service_date = greatest(coalesce(last_service_date, $2::date), $2::date), next_service_due = coalesce($3, next_service_due),
            odometer_km = greatest(coalesce(odometer_km, 0), coalesce($4, 0)), status = case when status = 'maintenance' then 'available' else status end
      where id = $1`,
    [vehicleId, serviceDate, nextDue, odometer],
  );
}

router.post('/maintenance', requirePermission('vehicles.create', 'vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const body = parse(maintenanceSchema, req.body);
  const vehicle = await loadVehicle(body.vehicle_id);
  assertBranchAccess(auth, vehicle.branch_id);
  if (body.next_due_date && body.next_due_date <= body.service_date) throw badRequest('Next due date must be after the service date', { next_due_date: 'Invalid' });
  if (body.status === 'completed' && body.service_date > businessToday()) {
    throw badRequest('A completed service cannot be dated in the future', { service_date: 'Invalid' });
  }
  const raisesExpense = body.status === 'completed' && body.create_expense && body.cost > 0;
  const id = await withTransaction(async (client) => {
    const expenseId = raisesExpense
      ? await raiseExpense(client, {
        branchId: vehicle.branch_id, category: 'maintenance', amount: body.cost, date: body.service_date, vendor: body.vendor ?? null,
        description: `${body.service_type} — ${vehicle.registration_number}`, userId: auth.user.id,
      })
      : null;
    const row = await queryOne<{ id: string }>(
      `insert into vehicle_maintenance (vehicle_id, branch_id, service_date, service_type, description, cost, odometer_km, vendor, next_due_date, status, expense_id, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
      [vehicle.id, vehicle.branch_id, body.service_date, body.service_type, body.description ?? null, body.cost, body.odometer_km ?? null,
        body.vendor ?? null, body.next_due_date ?? null, body.status, expenseId, auth.user.id],
      client,
    );
    if (body.status === 'completed') await applyCompletedService(client, vehicle.id, body.service_date, body.next_due_date ?? null, body.odometer_km ?? null);
    await logActivity(req, { userId: auth.user.id, action: `vehicle.maintenance_${body.status}`, entityType: 'vehicle', entityId: vehicle.id, branchId: vehicle.branch_id, details: { type: body.service_type, cost: body.cost } }, client);
    return row?.id;
  });
  if (raisesExpense) {
    await notifyRaisedExpense({
      branchId: vehicle.branch_id, category: 'maintenance', amount: body.cost,
      description: `${body.service_type} — ${vehicle.registration_number}`, userId: auth.user.id,
    });
  }
  res.status(201).json({ data: { id } });
});

router.post('/maintenance/:id/complete', requirePermission('vehicles.create', 'vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const body = parse(z.object({
    service_date: z.iso.date('Enter the service date'),
    cost: z.coerce.number().min(0).max(10_000_000),
    odometer_km: optionalNumber,
    next_due_date: optionalDate,
    create_expense: z.boolean().default(true),
  }), req.body);
  const record = await queryOne<{ vehicle_id: string; branch_id: string; status: string; service_type: string; vendor: string | null; registration_number: string }>(
    `select m.vehicle_id, m.branch_id, m.status, m.service_type, m.vendor, v.registration_number from vehicle_maintenance m join vehicles v on v.id = m.vehicle_id where m.id = $1`, [id],
  );
  if (!record) throw notFound('Maintenance record not found');
  assertBranchAccess(auth, record.branch_id);
  if (record.status !== 'scheduled') throw conflict(`This service is already ${record.status}`);
  if (body.service_date > businessToday()) throw badRequest('A completed service cannot be dated in the future', { service_date: 'Invalid' });
  await withTransaction(async (client) => {
    const expenseId = body.create_expense && body.cost > 0
      ? await raiseExpense(client, {
        branchId: record.branch_id, category: 'maintenance', amount: body.cost, date: body.service_date, vendor: record.vendor,
        description: `${record.service_type} — ${record.registration_number}`, userId: auth.user.id,
      })
      : null;
    await client.query(
      `update vehicle_maintenance set status = 'completed', service_date = $2, cost = $3, odometer_km = $4, next_due_date = coalesce($5, next_due_date), expense_id = $6 where id = $1`,
      [id, body.service_date, body.cost, body.odometer_km ?? null, body.next_due_date ?? null, expenseId],
    );
    await applyCompletedService(client, record.vehicle_id, body.service_date, body.next_due_date ?? null, body.odometer_km ?? null);
    await logActivity(req, { userId: auth.user.id, action: 'vehicle.maintenance_completed', entityType: 'vehicle', entityId: record.vehicle_id, branchId: record.branch_id, details: { type: record.service_type, cost: body.cost } }, client);
  });
  if (body.create_expense && body.cost > 0) {
    await notifyRaisedExpense({
      branchId: record.branch_id, category: 'maintenance', amount: body.cost,
      description: `${record.service_type} — ${record.registration_number}`, userId: auth.user.id,
    });
  }
  res.json({ data: { id } });
});

router.post('/maintenance/:id/cancel', requirePermission('vehicles.create', 'vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const record = await queryOne<{ vehicle_id: string; branch_id: string; status: string }>(`select vehicle_id, branch_id, status from vehicle_maintenance where id = $1`, [id]);
  if (!record) throw notFound('Maintenance record not found');
  assertBranchAccess(auth, record.branch_id);
  if (record.status !== 'scheduled') throw conflict(`This service is already ${record.status}`);
  await query(`update vehicle_maintenance set status = 'cancelled' where id = $1`, [id]);
  await logActivity(req, { userId: auth.user.id, action: 'vehicle.maintenance_cancelled', entityType: 'vehicle', entityId: record.vehicle_id, branchId: record.branch_id });
  res.json({ data: { id } });
});

// ---------------------------------------------------------------------
// Location history and driver-app tracking (browser geolocation, with the driver's consent)
// ---------------------------------------------------------------------

router.get('/:id/locations', requirePermission('vehicles.view'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const vehicle = await loadVehicle(id);
  assertBranchAccess(auth, vehicle.branch_id);
  const filters = parse(z.object({ trip_id: z.guid().optional() }), req.query);
  const range = resolveDateRange(req.query, 'today');
  const rows = await query(
    `select latitude, longitude, speed_kmh, heading, accuracy_m, source, recorded_at, trip_id from vehicle_locations
      where vehicle_id = $1 and (($4::uuid is not null and trip_id = $4) or ($4::uuid is null and recorded_at >= $2::date and recorded_at < $3::date + 1))
      order by recorded_at limit 5000`,
    [id, range.from, range.to, filters.trip_id ?? null],
  );
  res.json({ data: rows, range });
});

const pointSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  speed_kmh: z.coerce.number().min(0).max(400).nullable().optional(),
  heading: z.coerce.number().min(0).max(360).nullable().optional(),
  accuracy_m: z.coerce.number().min(0).max(100_000).nullable().optional(),
  recorded_at: z.iso.datetime({ offset: true }).optional(),
});

/** Points older than a day or from the future are rejected so history cannot be back-filled with made-up data. */
function validRecordedAt(value: string | undefined) {
  const at = value ? new Date(value) : new Date();
  const now = Date.now();
  if (at.getTime() > now + 2 * 60_000 || at.getTime() < now - 24 * 3_600_000) return null;
  return at.toISOString();
}

router.post('/:id/locations', requirePermission('vehicles.update'), async (req, res) => {
  const auth = getAuth(req);
  const id = parse(uuidParam, req.params.id);
  const point = parse(pointSchema, req.body);
  const vehicle = await loadVehicle(id);
  const trip = await queryOne<{ id: string; driver_user_id: string | null }>(`select id, driver_user_id from vehicle_trips where vehicle_id = $1 and status = 'in_progress'`, [id]);
  if (!isFleetManager(auth) && vehicle.driver_user_id !== auth.user.id && trip?.driver_user_id !== auth.user.id) {
    throw forbidden('Only the driver assigned to this vehicle or a fleet manager can share its location');
  }
  assertBranchAccess(auth, vehicle.branch_id);
  const recordedAt = validRecordedAt(point.recorded_at);
  if (!recordedAt) throw badRequest('Location timestamp is out of range');
  await query(
    `insert into vehicle_locations (vehicle_id, branch_id, latitude, longitude, speed_kmh, heading, accuracy_m, recorded_at, trip_id, source)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'driver_app')`,
    [id, vehicle.branch_id, point.latitude, point.longitude, point.speed_kmh ?? null, point.heading ?? null, point.accuracy_m ?? null, recordedAt, trip?.id ?? null],
  );
  res.status(201).json({ data: { recorded_at: recordedAt } });
});

export default router;

// ---------------------------------------------------------------------
// GPS device / provider ingest (no session; authenticated with GPS_INGEST_API_KEY)
// ---------------------------------------------------------------------

export const gpsIngestRouter = Router();

const ingestSchema = z.object({
  device_id: z.string().trim().min(1).max(120),
  points: z.array(pointSchema).min(1).max(500),
});

function keyMatches(provided: unknown) {
  if (typeof provided !== 'string' || !env.GPS_INGEST_API_KEY) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(env.GPS_INGEST_API_KEY);
  return a.length === b.length && timingSafeEqual(a, b);
}

gpsIngestRouter.post('/ingest', async (req, res) => {
  if (!env.GPS_INGEST_API_KEY) throw new AppError(503, 'GPS device ingest is not configured', 'GPS_DISABLED');
  if (!keyMatches(req.get('x-gps-key'))) throw unauthorized('Invalid GPS key');
  const body = parse(ingestSchema, req.body);
  const vehicle = await queryOne<{ id: string; branch_id: string; status: string }>(
    `select id, branch_id, status from vehicles where gps_device_id = $1`, [body.device_id],
  );
  if (!vehicle) throw notFound('No vehicle is registered with this GPS device ID');
  const trip = await queryOne<{ id: string }>(`select id from vehicle_trips where vehicle_id = $1 and status = 'in_progress'`, [vehicle.id]);
  let accepted = 0;
  for (const point of body.points) {
    const recordedAt = validRecordedAt(point.recorded_at);
    if (!recordedAt) continue;
    await query(
      `insert into vehicle_locations (vehicle_id, branch_id, latitude, longitude, speed_kmh, heading, accuracy_m, recorded_at, trip_id, source)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'device')`,
      [vehicle.id, vehicle.branch_id, point.latitude, point.longitude, point.speed_kmh ?? null, point.heading ?? null, point.accuracy_m ?? null, recordedAt, trip?.id ?? null],
    );
    accepted += 1;
  }
  res.status(202).json({ data: { accepted, rejected: body.points.length - accepted } });
});
