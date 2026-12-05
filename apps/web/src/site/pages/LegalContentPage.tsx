import { useEffect, useState } from 'react'
import { ApiError } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { fetchContent } from '../api'
import { HealthWarning } from '../components/HealthWarning'
import { PlainText } from '../components/PlainText'
import type { LegalPageContent, PageKey, StoreInfoContent } from '../types'
import { useDocumentMeta, useSite } from '../useSiteData'

/** Shared loader for terms / privacy / legal / store_info CMS pages. */
export function LegalContentPage({
  pageKey,
  fallbackTitle,
  includeLicence = false,
}: {
  pageKey: Extract<PageKey, 'terms' | 'privacy' | 'legal' | 'store_info'>
  fallbackTitle: string
  includeLicence?: boolean
}) {
  const { preview, getPreviewContent, publishedPages, compliance, siteName } = useSite()
  const [content, setContent] = useState<LegalPageContent | StoreInfoContent | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const title = (content as LegalPageContent | null)?.title || fallbackTitle
  useDocumentMeta(title, `${title} — ${siteName}`)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      if (preview) {
        const draft = getPreviewContent<LegalPageContent | StoreInfoContent>(pageKey)
        if (!cancelled) {
          setContent(draft)
          setMissing(!draft)
          setLoading(false)
        }
        return
      }
      if (!publishedPages.has(pageKey)) {
        if (!cancelled) {
          setMissing(true)
          setContent(null)
          setLoading(false)
        }
        return
      }
      try {
        const page = await fetchContent<LegalPageContent | StoreInfoContent>(pageKey)
        if (!cancelled) {
          setContent(page.content)
          setMissing(false)
        }
      } catch (err) {
        if (!cancelled) {
          if (err instanceof ApiError && err.status === 404) setMissing(true)
          else setError(err instanceof Error ? err.message : 'Unable to load this page')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [preview, getPreviewContent, publishedPages, pageKey])

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl animate-pulse px-4 py-12 sm:px-6">
        <div className="h-10 w-64 rounded bg-zinc-200" />
        <div className="mt-6 h-48 rounded bg-zinc-100" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="font-display text-3xl text-wine-950">{fallbackTitle}</h1>
        <p className="mt-3 text-sm text-zinc-600">{error}</p>
      </div>
    )
  }

  const licence = compliance?.licence
  const effective = (content as LegalPageContent | null)?.effective_date

  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-display text-4xl text-wine-950">{title}</h1>
      {effective && <p className="mt-2 text-sm text-zinc-500">Effective {formatDate(effective)}</p>}

      {missing || !content?.body ? (
        <p className="mt-8 text-sm text-zinc-600">This page is being prepared. Please check back soon.</p>
      ) : (
        <PlainText text={content.body} className="mt-8 space-y-4 text-base leading-relaxed text-zinc-700" />
      )}

      {includeLicence && (
        <section className="mt-12 rounded-2xl border border-zinc-200 bg-white p-6">
          <h2 className="font-display text-2xl text-wine-950">Licence details</h2>
          {licence?.holder || licence?.number ? (
            <dl className="mt-4 space-y-2 text-sm text-zinc-700">
              {licence.holder && (
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-zinc-500">Holder</dt>
                  <dd>{licence.holder}</dd>
                </div>
              )}
              {licence.number && (
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-zinc-500">Number</dt>
                  <dd>{licence.number}</dd>
                </div>
              )}
              {licence.type && (
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-zinc-500">Type</dt>
                  <dd>{licence.type}</dd>
                </div>
              )}
              {licence.state && (
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-zinc-500">State</dt>
                  <dd>{licence.state}</dd>
                </div>
              )}
              {licence.valid_until && (
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-zinc-500">Valid until</dt>
                  <dd>{formatDate(licence.valid_until)}</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="mt-3 text-sm text-zinc-600">Licence details will appear here when published.</p>
          )}
          <HealthWarning text={compliance?.health_warning} className="mt-6 border-t border-zinc-100 pt-4" />
        </section>
      )}

      {pageKey === 'store_info' && !!compliance?.upcoming_dry_days?.length && (
        <section className="mt-10">
          <h2 className="font-display text-2xl text-wine-950">Upcoming dry days</h2>
          <ul className="mt-4 space-y-2 text-sm text-zinc-700">
            {compliance.upcoming_dry_days.map((day) => (
              <li key={day.date} className="rounded-xl border border-zinc-200 bg-white px-4 py-3">
                <span className="font-medium">{formatDate(day.date)}</span>
                {day.reason ? ` — ${day.reason}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  )
}
