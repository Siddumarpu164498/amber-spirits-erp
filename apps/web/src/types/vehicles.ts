export type VehicleStatus = 'available' | 'on_trip' | 'maintenance' | 'inactive'
export type VehicleType = 'van' | 'truck' | 'bike' | 'car' | 'other'
export type FuelType = 'petrol' | 'diesel' | 'cng' | 'electric' | 'hybrid' | 'other'
export type TripStatus = 'planned' | 'in_progress' | 'completed' | 'cancelled'
export type MaintenanceStatus = 'scheduled' | 'completed' | 'cancelled'
export type LocationSource = 'driver_app' | 'device' | string

export interface Vehicle {
  id: string
  branch_id: string
  registration_number: string
  vehicle_type: VehicleType
  model: string | null
  capacity: string | null
  fuel_type: FuelType | null
  driver_user_id: string | null
  insurance_expiry: string | null
  status: VehicleStatus
  odometer_km: number | null
  last_service_date: string | null
  next_service_due: string | null
  gps_provider: string | null
  gps_device_id: string | null
  notes: string | null
  created_at: string
  updated_at: string
  branch_name: string
  driver_name: string | null
  driver_phone: string | null
  latitude: number | null
  longitude: number | null
  speed_kmh: number | null
  heading: number | null
  location_at: string | null
  location_source: LocationSource | null
  active_trip_id: string | null
  active_trip_number: string | null
  active_trip_destination: string | null
  fuel_this_month: number
  next_scheduled_service: string | null
}

export interface VehicleInput {
  branch_id: string
  registration_number: string
  vehicle_type: VehicleType
  model?: string | null
  capacity?: string | null
  fuel_type?: FuelType | null
  driver_user_id?: string | null
  insurance_expiry?: string | null
  odometer_km?: number | null
  next_service_due?: string | null
  gps_provider?: string | null
  gps_device_id?: string | null
  notes?: string | null
}

export interface VehicleStatusCount {
  status: VehicleStatus
  count: number
}

export interface VehicleListResult {
  data: Vehicle[]
  pagination: { page: number; pageSize: number; total: number }
  counts: VehicleStatusCount[]
  gps_ingest_enabled: boolean
}

export interface LiveVehicle {
  id: string
  registration_number: string
  vehicle_type: VehicleType
  status: VehicleStatus
  gps_provider: string | null
  gps_device_id: string | null
  branch_name: string
  driver_name: string | null
  latitude: number | null
  longitude: number | null
  speed_kmh: number | null
  heading: number | null
  accuracy_m: number | null
  recorded_at: string | null
  source: LocationSource | null
  trip_id: string | null
  trip_number: string | null
  start_location: string | null
  destination: string | null
  trip_started_at: string | null
  start_lat: number | null
  start_lng: number | null
  dest_lat: number | null
  dest_lng: number | null
  planned_distance_km: number | null
  planned_duration_min: number | null
}

export interface LiveVehiclesResult {
  data: LiveVehicle[]
  gps_ingest_enabled: boolean
}

export interface VehicleDriver {
  id: string
  full_name: string
  phone: string | null
  role_code: string
  role_name: string
}

export interface VehicleTrip {
  id: string
  vehicle_id: string
  branch_id: string
  driver_user_id: string | null
  trip_number: string
  purpose: string | null
  start_location: string
  destination: string
  start_time: string | null
  end_time: string | null
  start_odometer: number | null
  end_odometer: number | null
  distance_km: number | null
  status: TripStatus
  notes: string | null
  start_lat: number | null
  start_lng: number | null
  dest_lat: number | null
  dest_lng: number | null
  planned_distance_km: number | null
  planned_duration_min: number | null
  created_by: string | null
  created_at: string
  updated_at: string
  driver_name?: string | null
  registration_number?: string
  branch_name?: string
  duration_minutes?: number | null
  fuel_cost?: number
}

export interface TripInput {
  vehicle_id: string
  driver_user_id?: string | null
  purpose?: string | null
  start_location: string
  destination: string
  start_lat?: number | null
  start_lng?: number | null
  dest_lat?: number | null
  dest_lng?: number | null
  start_odometer?: number | null
  start_now?: boolean
  notes?: string | null
}

export interface FuelLog {
  id: string
  vehicle_id: string
  branch_id: string
  trip_id: string | null
  fill_date: string
  litres: number
  amount: number
  odometer_km: number | null
  station: string | null
  expense_id: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  registration_number?: string
  branch_name?: string
  trip_number?: string | null
  expense_status?: string | null
  created_by_name?: string | null
}

export interface FuelInput {
  vehicle_id: string
  trip_id?: string | null
  fill_date: string
  litres: number
  amount: number
  odometer_km?: number | null
  station?: string | null
  create_expense?: boolean
}

export interface FuelListResult {
  data: FuelLog[]
  pagination: { page: number; pageSize: number; total: number }
  totals: { amount: number; litres: number; count: number }
  range: { preset: string; from: string; to: string; days: number }
}

export interface MaintenanceRecord {
  id: string
  vehicle_id: string
  branch_id: string
  service_date: string
  service_type: string
  description: string | null
  cost: number
  odometer_km: number | null
  vendor: string | null
  next_due_date: string | null
  status: MaintenanceStatus
  expense_id: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  registration_number?: string
  branch_name?: string
  expense_status?: string | null
}

export interface MaintenanceInput {
  vehicle_id: string
  service_date: string
  service_type: string
  description?: string | null
  cost?: number
  odometer_km?: number | null
  vendor?: string | null
  next_due_date?: string | null
  status?: 'scheduled' | 'completed'
  create_expense?: boolean
}

export interface CompleteMaintenanceInput {
  service_date: string
  cost: number
  odometer_km?: number | null
  next_due_date?: string | null
  create_expense?: boolean
}

export interface VehicleLocation {
  latitude: number
  longitude: number
  speed_kmh: number | null
  heading: number | null
  accuracy_m: number | null
  source: LocationSource
  recorded_at: string
  trip_id: string | null
}

export interface LocationPointInput {
  latitude: number
  longitude: number
  speed_kmh?: number | null
  heading?: number | null
  accuracy_m?: number | null
  recorded_at?: string
}

export interface VehicleStats {
  total_km: number
  completed_trips: number
  total_fuel_cost: number
  total_litres: number
  total_maintenance_cost: number
}

export interface VehicleDetail extends Vehicle {
  trips: VehicleTrip[]
  fuel: FuelLog[]
  maintenance: MaintenanceRecord[]
  stats: VehicleStats
}

/** A place picked for a trip: what people read, plus its position when known. */
export interface Place {
  label: string
  short: string
  lat: number
  lng: number
  kind?: 'branch' | 'recent' | 'search' | 'gps' | 'map'
}

export interface TripPlacesInput {
  start_location: string
  destination: string
  start_lat: number | null
  start_lng: number | null
  dest_lat: number | null
  dest_lng: number | null
}

export interface RoadRoute {
  distance_km: number
  duration_min: number
  geometry: [number, number][]
  provider: string
}

export interface TripMapData {
  trip: VehicleTrip & { vehicle_status: VehicleStatus; driver_phone: string | null }
  route: RoadRoute | null
  track: { latitude: number; longitude: number; speed_kmh: number | null; heading: number | null; recorded_at: string }[]
}
