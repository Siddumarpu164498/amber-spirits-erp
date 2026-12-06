-- Vehicle tracking: real coordinates for a trip's source and destination, and the planned road route.

alter table vehicle_trips
  add column start_lat            numeric(9,6) check (start_lat between -90 and 90),
  add column start_lng            numeric(9,6) check (start_lng between -180 and 180),
  add column dest_lat             numeric(9,6) check (dest_lat between -90 and 90),
  add column dest_lng             numeric(9,6) check (dest_lng between -180 and 180),
  add column planned_distance_km  numeric(10,1) check (planned_distance_km >= 0),
  add column planned_duration_min integer check (planned_duration_min >= 0),
  add constraint ck_trip_start_coords check ((start_lat is null) = (start_lng is null)),
  add constraint ck_trip_dest_coords check ((dest_lat is null) = (dest_lng is null));

-- The road route is kept apart from vehicle_trips so trip lists stay light.
create table vehicle_trip_routes (
  trip_id      uuid primary key references vehicle_trips(id) on delete cascade,
  geometry     jsonb not null,            -- [[lat, lng], ...] simplified road path
  distance_km  numeric(10,1) not null check (distance_km >= 0),
  duration_min integer not null check (duration_min >= 0),
  provider     text not null default 'osrm',
  created_at   timestamptz not null default now()
);
