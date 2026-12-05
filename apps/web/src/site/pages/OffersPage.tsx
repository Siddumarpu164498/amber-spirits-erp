import { useEffect, useState } from 'react'
import { Megaphone } from 'lucide-react'
import { fetchAnnouncements } from '../api'
import { AnnouncementCard } from '../components/AnnouncementList'
import type { Announcement } from '../types'
import { useDocumentMeta, useSite } from '../useSiteData'

export function OffersPage() {
  const { announcements: siteAnnouncements, compliance, siteName, preview } = useSite()
  const [items, setItems] = useState<Announcement[]>(preview ? siteAnnouncements : [])
  const [loading, setLoading] = useState(!preview)
  const [error, setError] = useState<string | null>(null)

  useDocumentMeta('Offers & announcements', `Latest notices from ${siteName}`)

  useEffect(() => {
    if (preview) {
      setItems(siteAnnouncements)
      setLoading(false)
      return
    }
    let cancelled = false
    ;(async () => {
      setLoading(true)
      try {
        const data = await fetchAnnouncements()
        if (!cancelled) setItems(data)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load announcements')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [preview, siteAnnouncements])

  const offers = items.filter((i) => i.kind === 'offer')
  const others = items.filter((i) => i.kind !== 'offer')

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <h1 className="font-display text-4xl text-wine-950">Offers & announcements</h1>
      <p className="mt-2 text-sm text-zinc-600">Official notices from our stores. Content is managed by our team.</p>

      {loading && (
        <div className="mt-10 space-y-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-2xl bg-zinc-200/70" />
          ))}
        </div>
      )}

      {error && <p className="mt-8 text-sm text-red-700">{error}</p>}

      {!loading && !error && !items.length && (
        <div className="mt-12 rounded-3xl border border-dashed border-zinc-300 bg-white/70 px-6 py-16 text-center">
          <Megaphone className="mx-auto h-10 w-10 text-wine-300" aria-hidden />
          <h2 className="mt-4 font-display text-2xl text-wine-950">No announcements right now</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-zinc-600">
            Check back later for store notices
            {compliance?.offers_enabled ? ' and offers' : ''}.
          </p>
        </div>
      )}

      {!loading && !!offers.length && (
        <section className="mt-10 space-y-4">
          <h2 className="font-display text-2xl text-wine-950">Offers</h2>
          {offers.map((item) => (
            <AnnouncementCard key={item.id} item={item} />
          ))}
        </section>
      )}

      {!loading && !!others.length && (
        <section className="mt-10 space-y-4">
          <h2 className="font-display text-2xl text-wine-950">Announcements</h2>
          {others.map((item) => (
            <AnnouncementCard key={item.id} item={item} />
          ))}
        </section>
      )}
    </div>
  )
}
