import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Clock, Mail, MapPin, Phone } from 'lucide-react'
import { ApiError } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { fetchBranch } from '../api'
import { DAY_LABELS } from '../base'
import { AnnouncementCard } from '../components/AnnouncementList'
import { PlainText } from '../components/PlainText'
import type { BranchDetail } from '../types'
import { useDocumentMeta, useSite } from '../useSiteData'
import { addressLines, branchOpenStatus, directionsUrl, orderedHours } from '../utils'

export function BranchDetailPage() {
  const { id = '' } = useParams()
  const { link, timezone, compliance } = useSite()
  const [branch, setBranch] = useState<BranchDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useDocumentMeta(branch?.name || 'Branch', branch?.description?.slice(0, 160) || undefined)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      setMissing(false)
      try {
        const data = await fetchBranch(id)
        if (!cancelled) setBranch(data)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiError && err.status === 404) setMissing(true)
        else setError(err instanceof Error ? err.message : 'Unable to load branch')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [id])

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl animate-pulse px-4 py-12 sm:px-6">
        <div className="h-10 w-64 rounded bg-zinc-200" />
        <div className="mt-6 h-40 rounded bg-zinc-100" />
      </div>
    )
  }

  if (missing) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center">
        <h1 className="font-display text-3xl text-wine-950">Branch not found</h1>
        <Link to={link('/branches')} className="mt-4 inline-block text-sm text-wine-800 hover:underline">
          Back to branches
        </Link>
      </div>
    )
  }

  if (error || !branch) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center">
        <h1 className="font-display text-3xl text-wine-950">Unable to load</h1>
        <p className="mt-3 text-sm text-zinc-600">{error}</p>
      </div>
    )
  }

  const status = branchOpenStatus(branch.hours, timezone, branch.special_closures)
  const dirs = directionsUrl(branch)
  const lines = addressLines(branch)

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <nav className="text-sm text-zinc-500">
        <Link to={link('/branches')} className="hover:text-wine-800">
          Branches
        </Link>
        <span className="mx-2">/</span>
        <span className="text-zinc-800">{branch.name}</span>
      </nav>

      <div className="mt-6 flex flex-wrap items-start justify-between gap-4">
        <h1 className="font-display text-4xl text-wine-950">{branch.name}</h1>
        <span
          className={`rounded-full px-3 py-1 text-sm font-medium ${
            status.open ? 'bg-emerald-50 text-emerald-800' : 'bg-zinc-100 text-zinc-600'
          }`}
        >
          {status.label}
        </span>
      </div>

      <PlainText text={branch.description} className="mt-6 space-y-4 text-base leading-relaxed text-zinc-700" />

      <section className="mt-8 space-y-3 rounded-2xl border border-zinc-200 bg-white p-6">
        {lines.length > 0 && (
          <p className="flex gap-3 text-sm text-zinc-700">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-wine-700" aria-hidden />
            <span>{lines.join(', ')}</span>
          </p>
        )}
        {branch.phone && (
          <p className="flex gap-3 text-sm text-zinc-700">
            <Phone className="mt-0.5 h-4 w-4 shrink-0 text-wine-700" aria-hidden />
            <a href={`tel:${branch.phone}`} className="hover:underline">
              {branch.phone}
            </a>
          </p>
        )}
        {branch.email && (
          <p className="flex gap-3 text-sm text-zinc-700">
            <Mail className="mt-0.5 h-4 w-4 shrink-0 text-wine-700" aria-hidden />
            <a href={`mailto:${branch.email}`} className="hover:underline">
              {branch.email}
            </a>
          </p>
        )}
        {branch.license_number && (
          <p className="text-sm text-zinc-500">Licence no.: {branch.license_number}</p>
        )}
        {dirs && (
          <a
            href={dirs}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex rounded-full bg-wine-900 px-4 py-2 text-sm font-medium text-white hover:bg-wine-800"
          >
            Get directions
          </a>
        )}
      </section>

      <section className="mt-10">
        <h2 className="flex items-center gap-2 font-display text-2xl text-wine-950">
          <Clock className="h-5 w-5 text-wine-700" aria-hidden />
          Opening hours
        </h2>
        {branch.hours ? (
          <ul className="mt-4 divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white">
            {orderedHours(branch.hours).map(({ key, hours }) => (
              <li key={key} className="flex items-center justify-between px-4 py-3 text-sm">
                <span className="font-medium text-zinc-800">{DAY_LABELS[key]}</span>
                <span className="text-zinc-600">
                  {!hours || hours.closed ? 'Closed' : `${hours.open} – ${hours.close}`}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-zinc-600">Hours are not published for this branch.</p>
        )}
      </section>

      {!!branch.special_closures?.length && (
        <section className="mt-10">
          <h2 className="font-display text-2xl text-wine-950">Special closures</h2>
          <ul className="mt-4 space-y-2 text-sm">
            {branch.special_closures.map((c) => (
              <li key={`${c.date}-${c.reason}`} className="rounded-xl border border-zinc-200 bg-white px-4 py-3">
                <span className="font-medium">{formatDate(c.date)}</span>
                {c.reason ? ` — ${c.reason}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!compliance?.upcoming_dry_days?.length && (
        <section className="mt-10">
          <h2 className="font-display text-2xl text-wine-950">Upcoming dry days</h2>
          <ul className="mt-4 space-y-2 text-sm">
            {compliance.upcoming_dry_days.map((day) => (
              <li key={day.date} className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-950">
                <span className="font-medium">{formatDate(day.date)}</span>
                {day.reason ? ` — ${day.reason}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!branch.announcements?.length && (
        <section className="mt-10 space-y-4">
          <h2 className="font-display text-2xl text-wine-950">Notices</h2>
          {branch.announcements.map((item) => (
            <AnnouncementCard key={item.id} item={item} />
          ))}
        </section>
      )}
    </div>
  )
}
