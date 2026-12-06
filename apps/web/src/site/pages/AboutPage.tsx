import { useEffect, useState } from 'react'
import { ApiError } from '@/lib/api'
import { fetchContent } from '../api'
import { PlainText } from '../components/PlainText'
import { SiteImage } from '../components/SiteImage'
import type { AboutContent } from '../types'
import { useDocumentMeta, useSite } from '../useSiteData'

export function AboutPage() {
  const { preview, getPreviewContent, siteName, publishedPages } = useSite()
  const [content, setContent] = useState<AboutContent | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useDocumentMeta(content?.title || 'About us', `Learn about ${siteName}`)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      if (preview) {
        const draft = getPreviewContent<AboutContent>('about')
        if (!cancelled) {
          setContent(draft)
          setMissing(!draft)
          setLoading(false)
        }
        return
      }
      if (!publishedPages.has('about')) {
        if (!cancelled) {
          setMissing(true)
          setContent(null)
          setLoading(false)
        }
        return
      }
      try {
        const page = await fetchContent<AboutContent>('about')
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
  }, [preview, getPreviewContent, publishedPages])

  if (loading) {
    return <PageSkeleton />
  }

  if (error) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="font-display text-3xl text-wine-950">About us</h1>
        <p className="mt-3 text-sm text-zinc-600">{error}</p>
      </div>
    )
  }

  if (missing || !content) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="font-display text-3xl text-wine-950">About us</h1>
        <p className="mt-3 text-sm text-zinc-600">This page is being prepared. Please check back soon.</p>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <div className="grid gap-10 lg:grid-cols-2 lg:items-start">
        <div>
          <h1 className="font-display text-4xl text-wine-950 sm:text-5xl">{content.title || 'About us'}</h1>
          <PlainText text={content.body} className="mt-6 space-y-4 text-base leading-relaxed text-zinc-700" />
        </div>
        <SiteImage
          src={content.image_url}
          alt={content.title || 'About us'}
          className="aspect-[4/5] w-full rounded-3xl object-cover shadow-md"
          fallback={<div className="h-full w-full bg-[radial-gradient(circle_at_30%_30%,rgba(201,154,53,0.35),transparent_55%),linear-gradient(160deg,#6a1d38,#0a0a0a)]" />}
        />
      </div>
      {!!content.values?.length && (
        <section className="mt-16">
          <h2 className="font-display text-3xl text-wine-950">Our values</h2>
          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {content.values.map((item, i) => (
              <div key={`${item.title}-${i}`} className="rounded-2xl border border-zinc-200 bg-white p-6">
                <h3 className="font-display text-xl text-wine-900">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-600">{item.body}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function PageSkeleton() {
  return (
    <div className="mx-auto max-w-6xl animate-pulse px-4 py-12 sm:px-6">
      <div className="h-10 w-48 rounded bg-zinc-200" />
      <div className="mt-6 h-40 rounded bg-zinc-100" />
    </div>
  )
}
