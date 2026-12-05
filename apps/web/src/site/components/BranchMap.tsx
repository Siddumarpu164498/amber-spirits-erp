import { useEffect, useMemo } from 'react'
import { MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { Branch } from '../types'
import { useSite } from '../useSiteData'
import { branchOpenStatus } from '../utils'

function markerIcon(open: boolean) {
  return L.divIcon({
    className: '',
    html: `<div style="width:28px;height:28px;border-radius:9999px;background:${open ? '#962246' : '#71717a'};border:3px solid #f8f0dc;box-shadow:0 2px 8px rgba(0,0,0,.35)"></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  })
}

function FitBounds({ points }: { points: [number, number][] }) {
  const map = useMap()
  useEffect(() => {
    if (!points.length) return
    if (points.length === 1) {
      map.setView(points[0], 13)
      return
    }
    map.fitBounds(L.latLngBounds(points), { padding: [40, 40] })
  }, [map, points])
  return null
}

export function BranchMap({ branches }: { branches: Branch[] }) {
  const { timezone, link } = useSite()
  const withCoords = useMemo(
    () => branches.filter((b) => b.latitude != null && b.longitude != null),
    [branches],
  )
  const points = useMemo(
    () => withCoords.map((b) => [Number(b.latitude), Number(b.longitude)] as [number, number]),
    [withCoords],
  )

  if (!withCoords.length) {
    return (
      <div className="flex h-64 items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-gradient-to-br from-wine-50 to-stone-100 text-sm text-zinc-500">
        Map coordinates are not available for our branches yet.
      </div>
    )
  }

  const center = points[0]

  return (
    <div className="h-72 overflow-hidden rounded-2xl border border-zinc-200 shadow-sm sm:h-96">
      <MapContainer center={center} zoom={12} className="h-full w-full" scrollWheelZoom={false}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitBounds points={points} />
        {withCoords.map((branch) => {
          const status = branchOpenStatus(branch.hours, timezone, branch.special_closures)
          return (
            <Marker
              key={branch.id}
              position={[Number(branch.latitude), Number(branch.longitude)]}
              icon={markerIcon(status.open)}
            >
              <Popup>
                <div className="space-y-1 text-sm">
                  <p className="font-semibold text-wine-900">{branch.name}</p>
                  {branch.city && <p className="text-zinc-600">{branch.city}</p>}
                  <p className={status.open ? 'text-emerald-700' : 'text-zinc-500'}>{status.label}</p>
                  <a href={link(`/branches/${branch.id}`)} className="text-wine-700 underline">
                    View details
                  </a>
                </div>
              </Popup>
            </Marker>
          )
        })}
      </MapContainer>
    </div>
  )
}
