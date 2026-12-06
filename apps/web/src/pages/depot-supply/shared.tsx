import { Badge } from '@/components/ui/Feedback'
import { Input, Select } from '@/components/ui/Field'
import { toneFor } from '@/components/data/Stats'
import type { DepotRegion, DispatchStatus, DispatchVehicle } from '@/types/depot-supply'
import { DISPATCH_STATUS_LABELS } from '@/types/depot-supply'

export function DispatchStatusBadge({ status }: { status: DispatchStatus }) {
  return (
    <Badge tone={toneFor(status)} dot>
      {DISPATCH_STATUS_LABELS[status] ?? status}
    </Badge>
  )
}

/** Depot picker grouped by corporation region. */
export function DepotSelect({
  regions,
  value,
  onChange,
  label,
  required,
  error,
  allLabel,
  wrapperClassName,
}: {
  regions: DepotRegion[]
  value: string
  onChange: (id: string) => void
  label?: string
  required?: boolean
  error?: string
  /** When set, adds an "all depots" option (filters). */
  allLabel?: string
  wrapperClassName?: string
}) {
  return (
    <Select
      label={label}
      aria-label={label ?? 'Depot'}
      required={required}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      error={error}
      wrapperClassName={wrapperClassName}
    >
      <option value="">{allLabel ?? 'Select depot'}</option>
      {regions.map((region) => (
        <optgroup key={region.id} label={region.name}>
          {region.depots.map((depot) => (
            <option key={depot.id} value={depot.id}>
              {depot.name}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  )
}

export interface VehicleState {
  vehicle_id: string
  vehicle_number: string
  driver_name: string
  driver_phone: string
}

/** Fleet vehicle select with a free-text registration for hired / transporter vehicles, plus driver fields. */
export function VehicleFields({
  vehicles,
  value,
  onChange,
  errors,
  required,
}: {
  vehicles: DispatchVehicle[]
  value: VehicleState
  onChange: (next: VehicleState) => void
  errors: Record<string, string>
  required?: boolean
}) {
  return (
    <>
      <Select
        label="Vehicle"
        required={required}
        value={value.vehicle_id}
        onChange={(e) => onChange({ ...value, vehicle_id: e.target.value })}
        error={errors.vehicle_id}
        hint={vehicles.length ? undefined : 'No fleet vehicles for this unit — enter the hired vehicle number.'}
      >
        <option value="">Hired / transporter vehicle</option>
        {vehicles.map((v) => (
          <option key={v.id} value={v.id}>
            {v.registration_number} · {v.vehicle_type}
            {v.status !== 'available' ? ` (${v.status.replace(/_/g, ' ')})` : ''}
          </option>
        ))}
      </Select>
      <Input
        label="Vehicle number"
        required={required && !value.vehicle_id}
        placeholder={value.vehicle_id ? 'Fleet vehicle selected' : 'e.g. TS09 UA 1234'}
        disabled={!!value.vehicle_id}
        value={value.vehicle_id ? (vehicles.find((v) => v.id === value.vehicle_id)?.registration_number ?? '') : value.vehicle_number}
        onChange={(e) => onChange({ ...value, vehicle_number: e.target.value.toUpperCase() })}
        error={errors.vehicle_number}
        maxLength={20}
      />
      <Input
        label="Driver name"
        kind="person"
        value={value.driver_name}
        onChange={(e) => onChange({ ...value, driver_name: e.target.value })}
        error={errors.driver_name}
        maxLength={120}
      />
      <Input
        label="Driver phone"
        type="tel"
        value={value.driver_phone}
        onChange={(e) => onChange({ ...value, driver_phone: e.target.value })}
        error={errors.driver_phone}
        maxLength={20}
      />
    </>
  )
}
