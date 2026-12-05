import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useSession } from '@/context/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError, errorMessage } from '@/lib/api'
import { vehicleService } from '@/services/vehicle.service'
import type { FuelType, Vehicle, VehicleInput, VehicleType } from '@/types/vehicles'

const VEHICLE_TYPES: VehicleType[] = ['van', 'truck', 'bike', 'car', 'other']
const FUEL_TYPES: FuelType[] = ['petrol', 'diesel', 'cng', 'electric', 'hybrid', 'other']

const empty = (branchId: string): VehicleInput => ({
  branch_id: branchId,
  registration_number: '',
  vehicle_type: 'van',
  model: '',
  capacity: '',
  fuel_type: null,
  driver_user_id: null,
  insurance_expiry: '',
  odometer_km: null,
  next_service_due: '',
  gps_provider: '',
  gps_device_id: '',
  notes: '',
})

export function VehicleFormModal({
  open,
  vehicle,
  onClose,
  onSaved,
}: {
  open: boolean
  vehicle: Vehicle | null
  onClose: () => void
  onSaved: () => void
}) {
  const session = useSession()
  const defaultBranch = session.branches[0]?.id ?? ''
  const [form, setForm] = useState<VehicleInput>(empty(defaultBranch))
  const [fields, setFields] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setFields({})
    setFormError(null)
    if (vehicle) {
      setForm({
        branch_id: vehicle.branch_id,
        registration_number: vehicle.registration_number,
        vehicle_type: vehicle.vehicle_type,
        model: vehicle.model ?? '',
        capacity: vehicle.capacity ?? '',
        fuel_type: vehicle.fuel_type,
        driver_user_id: vehicle.driver_user_id,
        insurance_expiry: vehicle.insurance_expiry ?? '',
        odometer_km: vehicle.odometer_km,
        next_service_due: vehicle.next_service_due ?? '',
        gps_provider: vehicle.gps_provider ?? '',
        gps_device_id: vehicle.gps_device_id ?? '',
        notes: vehicle.notes ?? '',
      })
    } else {
      setForm(empty(defaultBranch))
    }
  }, [open, vehicle, defaultBranch])

  const drivers = useAsync(
    () => (form.branch_id ? vehicleService.drivers(form.branch_id) : Promise.resolve([])),
    [form.branch_id],
    open && !!form.branch_id,
  )

  const set = <K extends keyof VehicleInput>(key: K, value: VehicleInput[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    setFields((prev) => {
      if (!prev[key as string]) return prev
      const next = { ...prev }
      delete next[key as string]
      return next
    })
  }

  const submit = async () => {
    setSaving(true)
    setFormError(null)
    setFields({})
    const body: VehicleInput = {
      ...form,
      registration_number: form.registration_number.trim().toUpperCase(),
      model: form.model || null,
      capacity: form.capacity || null,
      fuel_type: form.fuel_type || null,
      driver_user_id: form.driver_user_id || null,
      insurance_expiry: form.insurance_expiry || null,
      next_service_due: form.next_service_due || null,
      gps_provider: form.gps_provider || null,
      gps_device_id: form.gps_device_id || null,
      notes: form.notes || null,
      odometer_km: form.odometer_km === null || form.odometer_km === undefined || Number.isNaN(Number(form.odometer_km))
        ? null
        : Number(form.odometer_km),
    }
    try {
      if (vehicle) await vehicleService.update(vehicle.id, body)
      else await vehicleService.create(body)
      onSaved()
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setFields(err.fields)
      setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={vehicle ? 'Edit vehicle' : 'Add vehicle'}
      description="Registration, branch, driver and service details."
      size="lg"
      locked={saving}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={() => void submit()} loading={saving}>{vehicle ? 'Save changes' : 'Create vehicle'}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {formError && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{formError}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Branch" value={form.branch_id} onChange={(e) => set('branch_id', e.target.value)} error={fields.branch_id} required>
            {session.branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </Select>
          <Input
            label="Registration number"
            value={form.registration_number}
            onChange={(e) => set('registration_number', e.target.value.toUpperCase())}
            error={fields.registration_number}
            placeholder="TN01AB1234"
            required
          />
          <Select label="Vehicle type" value={form.vehicle_type} onChange={(e) => set('vehicle_type', e.target.value as VehicleType)} error={fields.vehicle_type}>
            {VEHICLE_TYPES.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </Select>
          <Select
            label="Fuel type"
            value={form.fuel_type ?? ''}
            onChange={(e) => set('fuel_type', (e.target.value || null) as FuelType | null)}
            error={fields.fuel_type}
          >
            <option value="">Not set</option>
            {FUEL_TYPES.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </Select>
          <Input label="Model" value={form.model ?? ''} onChange={(e) => set('model', e.target.value)} error={fields.model} />
          <Input label="Capacity" value={form.capacity ?? ''} onChange={(e) => set('capacity', e.target.value)} error={fields.capacity} placeholder="e.g. 1.5 ton" />
          <Select
            label="Assigned driver"
            value={form.driver_user_id ?? ''}
            onChange={(e) => set('driver_user_id', e.target.value || null)}
            error={fields.driver_user_id}
          >
            <option value="">Unassigned</option>
            {drivers.data?.map((d) => (
              <option key={d.id} value={d.id}>{d.full_name}{d.role_code === 'driver' ? '' : ` (${d.role_name})`}</option>
            ))}
          </Select>
          <Input
            label="Odometer (km)"
            type="number"
            min={0}
            value={form.odometer_km ?? ''}
            onChange={(e) => set('odometer_km', e.target.value === '' ? null : Number(e.target.value))}
            error={fields.odometer_km}
          />
          <Input
            label="Insurance expiry"
            type="date"
            value={form.insurance_expiry ?? ''}
            onChange={(e) => set('insurance_expiry', e.target.value)}
            error={fields.insurance_expiry}
          />
          <Input
            label="Next service due"
            type="date"
            value={form.next_service_due ?? ''}
            onChange={(e) => set('next_service_due', e.target.value)}
            error={fields.next_service_due}
          />
          <Input label="GPS provider" value={form.gps_provider ?? ''} onChange={(e) => set('gps_provider', e.target.value)} error={fields.gps_provider} />
          <Input label="GPS device ID" value={form.gps_device_id ?? ''} onChange={(e) => set('gps_device_id', e.target.value)} error={fields.gps_device_id} />
        </div>
        <Textarea label="Notes" value={form.notes ?? ''} onChange={(e) => set('notes', e.target.value)} error={fields.notes} rows={3} />
      </div>
    </Modal>
  )
}
