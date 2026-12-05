import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Clock, MapPin, Phone } from 'lucide-react'
import { formatDate } from '@/lib/format'
import { fetchBranches } from '../api'
import { BranchMap } from '../components/BranchMap'
import type { Branch } from '../types'
import { useDocumentMeta, useSite } from '../useSiteData'
import { addressLines, branchOpenStatus, directionsUrl } from '../utils'

export function BranchesPage() {
  const { link, timezone, compliance, siteName } = useSite()
  const [branches, setBranches] = useState<Branch[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useDocumentMeta('Our branches', `Find ${siteName} store locations and hours`)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      try {
        const data = await fetchBranches()
        if (!cancelled) setBranches(data)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load branches')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <div className="max-w-2xl">
        <h1 className="font-display text-4xl text-wine-950">Our branches</h1>
        <p className="mt-2 text-sm text-zinc-600">Visit a licensed store near you. Hours are shown in local business time.</p>
      </div>

      {!!compliance?.upcoming_dry_days?.length && (
        <section className="mt-8 rounded-2xl border border-amber-200 bg-amber-50/80 px-5 py-4">
          <h2 className="text-sm font-semibold text-amber-950">Upcoming dry days</h2>
          <ul className="mt-2 space-y-1 text-sm text-amber-900/90">
            {compliance.upcoming_dry_days.map((day) => (
              <li key={day.date}>
                {formatDate(day.date)}
                {day.reason ? ` — ${day.reason}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-8">
        {loading ? (
          <div className="h-72 animate-pulse rounded-2xl bg-zinc-200" />
        ) : (
          <BranchMap branches={branches} />
        )}
      </div>

      {error && <p className="mt-6 text-sm text-red-700">{error}</p>}

      {!loading && !branches.length && !error && (
        <p className="mt-10 text-center text-sm text-zinc-600">Branch information is being updated. Please check back soon.</p>
      )}

      <div className="mt-10 grid gap-6 md:grid-cols-2">
        {branches.map((branch) => {
          const status = branchOpenStatus(branch.hours, timezone, branch.special_closures)
          const dirs = directionsUrl(branch)
          const lines = addressLines(branch)
          return (
            <article key={branch.id} className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-display text-2xl text-wine-950">
                  <Link to={link(`/branches/${branch.id}`)} className="hover:underline">
                    {branch.name}
                  </Link>
                </h2>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${
                    status.open ? 'bg-emerald-50 text-emerald-800' : 'bg-zinc-100 text-zinc-600'
                  }`}
                >
                  {status.open ? 'Open now' : 'Closed'}
                </span>
              </div>
              {lines.length > 0 && (
                <p className="mt-3 flex gap-2 text-sm text-zinc-600">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-wine-700" aria-hidden />
                  <span>{lines.join(', ')}</span>
                </p>
              )}
              <p className="mt-2 flex gap-2 text-sm text-zinc-600">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-wine-700" aria-hidden />
                {status.label}
              </p>
              {branch.phone && (
                <p className="mt-2 flex gap-2 text-sm text-zinc-600">
                  <Phone className="mt-0.5 h-4 w-4 shrink-0 text-wine-700" aria-hidden />
                  <a href={`tel:${branch.phone}`} className="hover:underline">
                    {branch.phone}
                  </a>
                </p>
              )}
              <div className="mt-5 flex flex-wrap gap-3">
                <Link
                  to={link(`/branches/${branch.id}`)}
                  className="rounded-full bg-wine-900 px-4 py-2 text-sm font-medium text-white hover:bg-wine-800"
                >
                  Details
                </Link>
                {dirs && (
                  <a
                    href={dirs}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-full border border-zinc-300 px-4 py-2 text-sm font-medium text-wine-900 hover:bg-wine-50"
                  >
                    Directions
                  </a>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </div>
  )
}
