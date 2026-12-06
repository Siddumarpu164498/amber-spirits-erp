import { api, get, getPage, send } from '@/lib/api'
import type {
  CompleteMaintenanceInput,
  FuelInput,
  FuelListResult,
  LiveVehiclesResult,
  LocationPointInput,
  MaintenanceInput,
  MaintenanceRecord,
  Place,
  RoadRoute,
  TripMapData,
  TripPlacesInput,
  TripInput,
  Vehicle,
  VehicleDetail,
  VehicleDriver,
  VehicleInput,
  VehicleListResult,
  VehicleLocation,
  VehicleStatus,
  VehicleTrip,
} from '@/types/vehicles'

type ListParams = Record<string, string | number | boolean | undefined | null>

export const vehicleService = {
  list: async (params: ListParams = {}) => {
    const { data } = await api.get<VehicleListResult>('/vehicles', { params })
    return data
  },

  live: async (params: ListParams = {}) => {
    const { data } = await api.get<LiveVehiclesResult>('/vehicles/live', { params })
    return data
  },

  drivers: (branchId: string) => get<VehicleDriver[]>('/vehicles/drivers', { branch_id: branchId }),

  get: (id: string) => get<VehicleDetail>(`/vehicles/${id}`),

  create: (body: VehicleInput) => send<{ id: string }>('post', '/vehicles', body),

  update: (id: string, body: VehicleInput) => send<{ id: string }>('put', `/vehicles/${id}`, body),

  setStatus: (id: string, status: Exclude<VehicleStatus, 'on_trip'>) =>
    send<{ id: string; status: VehicleStatus }>('patch', `/vehicles/${id}/status`, { status }),

  remove: (id: string) => send<{ id: string }>('delete', `/vehicles/${id}`),

  listTrips: async (params: ListParams = {}) => {
    const { data } = await api.get<{
      data: VehicleTrip[]
      pagination: { page: number; pageSize: number; total: number }
      range: { preset: string; from: string; to: string; days: number }
    }>('/vehicles/trips/list', { params })
    return data
  },

  createTrip: (body: TripInput) => send<{ id: string }>('post', '/vehicles/trips', body),

  tripMap: (id: string) => get<TripMapData>(`/vehicles/trips/${id}/map`),

  updateTripPlaces: (id: string, body: TripPlacesInput) =>
    send<{ id: string; planned_distance_km: number | null; planned_duration_min: number | null }>('put', `/vehicles/trips/${id}/places`, body),

  searchPlaces: (q: string, near?: { lat: number; lng: number } | null) =>
    get<Place[]>('/vehicles/geo/search', { q, lat: near?.lat, lng: near?.lng }),

  reversePlace: (lat: number, lng: number) => get<Place>('/vehicles/geo/reverse', { lat, lng }),

  savedPlaces: (params: ListParams = {}) => get<Place[]>('/vehicles/geo/places', params),

  roadRoute: (from: { lat: number; lng: number }, to: { lat: number; lng: number }) =>
    get<RoadRoute>('/vehicles/geo/route', { from_lat: from.lat, from_lng: from.lng, to_lat: to.lat, to_lng: to.lng }),

  startTrip: (id: string, body: { start_odometer?: number | null } = {}) =>
    send<{ id: string }>('post', `/vehicles/trips/${id}/start`, body),

  endTrip: (id: string, body: { end_odometer?: number | null; distance_km?: number | null; notes?: string | null }) =>
    send<{ id: string; distance_km: number }>('post', `/vehicles/trips/${id}/end`, body),

  cancelTrip: (id: string, reason: string) =>
    send<{ id: string }>('post', `/vehicles/trips/${id}/cancel`, { reason }),

  listFuel: async (params: ListParams = {}) => {
    const { data } = await api.get<FuelListResult>('/vehicles/fuel/list', { params })
    return data
  },

  createFuel: (body: FuelInput) => send<{ id: string }>('post', '/vehicles/fuel', body),

  deleteFuel: (id: string) => send<{ id: string }>('delete', `/vehicles/fuel/${id}`),

  listMaintenance: (params: ListParams = {}) => getPage<MaintenanceRecord>('/vehicles/maintenance/list', params),

  createMaintenance: (body: MaintenanceInput) => send<{ id: string }>('post', '/vehicles/maintenance', body),

  completeMaintenance: (id: string, body: CompleteMaintenanceInput) =>
    send<{ id: string }>('post', `/vehicles/maintenance/${id}/complete`, body),

  cancelMaintenance: (id: string) => send<{ id: string }>('post', `/vehicles/maintenance/${id}/cancel`),

  locations: async (vehicleId: string, params: ListParams = {}) => {
    const { data } = await api.get<{ data: VehicleLocation[]; range: { preset: string; from: string; to: string; days: number } }>(
      `/vehicles/${vehicleId}/locations`,
      { params },
    )
    return data
  },

  pushLocation: (vehicleId: string, point: LocationPointInput) =>
    send<{ recorded_at: string }>('post', `/vehicles/${vehicleId}/locations`, point),

  /** Convenience: thin page of vehicles for select dropdowns. */
  options: async (params: ListParams = {}) => {
    const result = await vehicleService.list({ page: 1, pageSize: 100, ...params })
    return result.data as Vehicle[]
  },
}
