import { Fuel, MapPinned, Navigation, Route, Truck, Wrench } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { PageHeader } from '@/components/ui/Card'
import { Tabs } from '@/components/ui/Misc'
import { useAuth, useSession } from '@/context/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam } from '@/hooks/useListQuery'
import { vehicleService } from '@/services/vehicle.service'
import { DriverModeTab } from './DriverModeTab'
import { FuelTab } from './FuelTab'
import { LiveMapTab } from './LiveMapTab'
import { MaintenanceTab } from './MaintenanceTab'
import { TripsTab } from './TripsTab'
import { VehiclesTab } from './VehiclesTab'

type TabId = 'live' | 'vehicles' | 'trips' | 'driver' | 'fuel' | 'maintenance'

export function VehiclesPage() {
  return (
    <>
      <PageHeader
        title="Vehicle Tracking"
        description="Fleet list, live GPS from driver app or device ingest, trips, fuel and maintenance — no simulated positions."
      />
      <VehiclesPanel />
    </>
  )
}

/** Vehicle Tracking panel — reused inside the Finance portal. */
export function VehiclesPanel({ defaultTab = 'live' }: { defaultTab?: TabId }) {
  const { can } = useAuth()
  const session = useSession()
  const branch = useBranchParam()
  const [tab, setTab] = useState<TabId>(defaultTab)

  const trips = useAsync(
    () =>
      vehicleService.listTrips({
        ...branch,
        status: 'in_progress',
        page: 1,
        pageSize: 20,
        range: 'last_30_days',
      }),
    [branch.branch_id],
  )
  const vehicles = useAsync(() => vehicleService.list({ ...branch, page: 1, pageSize: 50 }), [branch.branch_id])

  const showDriverTab = useMemo(() => {
    if (session.user.role.code === 'driver') return true
    const myTrips = (trips.data?.data ?? []).filter((t) => t.driver_user_id === session.user.id)
    if (myTrips.length) return true
    return (vehicles.data?.data ?? []).some(
      (v) => v.driver_user_id === session.user.id && !!v.active_trip_id,
    )
  }, [session.user.id, session.user.role.code, trips.data, vehicles.data])

  const tabs = useMemo(() => {
    const items: { id: TabId; label: string; icon: ReactNode }[] = [
      { id: 'live', label: 'Live map', icon: <MapPinned /> },
      { id: 'vehicles', label: 'Vehicles', icon: <Truck /> },
      { id: 'trips', label: 'Trips', icon: <Route /> },
    ]
    if (showDriverTab || can('vehicles.update')) {
      items.push({ id: 'driver', label: 'Driver mode', icon: <Navigation /> })
    }
    items.push(
      { id: 'fuel', label: 'Fuel', icon: <Fuel /> },
      { id: 'maintenance', label: 'Maintenance', icon: <Wrench /> },
    )
    return items
  }, [showDriverTab, can])

  const active = tabs.some((t) => t.id === tab) ? tab : 'live'

  return (
    <>
      <div className="mb-5">
        <Tabs tabs={tabs} active={active} onChange={(id) => setTab(id as TabId)} />
      </div>

      {active === 'live' && <LiveMapTab />}
      {active === 'vehicles' && <VehiclesTab />}
      {active === 'trips' && <TripsTab />}
      {active === 'driver' && <DriverModeTab />}
      {active === 'fuel' && <FuelTab />}
      {active === 'maintenance' && <MaintenanceTab />}
    </>
  )
}
