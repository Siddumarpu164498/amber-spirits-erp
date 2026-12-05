import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Sparkles, Wine } from 'lucide-react'
import { fetchCategories, fetchProducts } from '../api'
import { HomeBanners } from '../components/AnnouncementList'
import { PlainText } from '../components/PlainText'
import { ProductCard } from '../components/ProductCard'
import { SiteImage } from '../components/SiteImage'
import type { Category, ProductSummary } from '../types'
import { isAgeBlocked, useDocumentMeta, useSite } from '../useSiteData'

export function HomePage() {
  const { home, siteName, branding, announcements, link, compliance, requireAgeGate } = useSite()
  const [featured, setFeatured] = useState<ProductSummary[]>([])
  const [categories, setCategories] = useState<Category[]>([])

  useDocumentMeta(
    home?.hero_title || 'Home',
    home?.hero_subtitle || branding.tagline || `${siteName} — licensed wine & liquor retailer`,
  )

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const cats = await fetchCategories()
        if (!cancelled) setCategories(cats)
      } catch {
        /* categories optional on home */
      }
      if (!compliance?.catalogue_enabled || home?.show_featured_products === false) return
      try {
        const result = await fetchProducts({ featured: 'true', pageSize: 8, sort: 'featured' })
        if (!cancelled) setFeatured(result.data)
      } catch (err) {
        if (isAgeBlocked(err)) requireAgeGate()
      }
    })()
    return () => {
      cancelled = true
    }
  }, [compliance?.catalogue_enabled, home?.show_featured_products, requireAgeGate])

  const featuredCats = (home?.featured_category_ids ?? [])
    .map((id) => categories.find((c) => c.id === id))
    .filter(Boolean) as Category[]
  const categoryStrip = featuredCats.length ? featuredCats : categories.slice(0, 6)

  const heroTitle = home?.hero_title?.trim() || siteName
  const heroSubtitle = home?.hero_subtitle?.trim() || branding.tagline || 'A curated selection, available in our licensed stores.'

  return (
    <div>
      <section className="relative isolate min-h-[70vh] overflow-hidden">
        <SiteImage
          src={home?.hero_image_url}
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
          fallback={
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(201,154,53,0.25),transparent_50%),linear-gradient(135deg,#3c0b1c_0%,#7d1f3e_45%,#3c0b1c_100%)]" />
          }
        />
        <div className="absolute inset-0 bg-gradient-to-r from-wine-950/90 via-wine-950/70 to-wine-950/40" />
        <div className="relative mx-auto flex min-h-[70vh] max-w-6xl flex-col justify-end px-4 pb-16 pt-28 sm:px-6">
          <p className="motion-safe:animate-fade-in text-xs font-semibold uppercase tracking-[0.25em] text-gold-300">{siteName}</p>
          <h1 className="motion-safe:animate-slide-up mt-3 max-w-3xl font-display text-4xl leading-tight text-white sm:text-5xl md:text-6xl">
            {heroTitle}
          </h1>
          <p className="motion-safe:animate-slide-up mt-4 max-w-xl text-base leading-relaxed text-wine-100/90 sm:text-lg">
            {heroSubtitle}
          </p>
          <div className="motion-safe:animate-fade-in mt-8 flex flex-wrap gap-3">
            <Link
              to={link('/products')}
              className="inline-flex items-center gap-2 rounded-full bg-gold-500 px-6 py-3 text-sm font-semibold text-wine-950 transition hover:bg-gold-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-300"
            >
              Browse catalogue <ArrowRight className="h-4 w-4" aria-hidden />
            </Link>
            <Link
              to={link('/branches')}
              className="inline-flex items-center gap-2 rounded-full border border-white/30 bg-white/5 px-6 py-3 text-sm font-medium text-white backdrop-blur transition hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              Find a store
            </Link>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl space-y-16 px-4 py-14 sm:px-6">
        <HomeBanners items={announcements} />

        {(home?.intro_title || home?.intro_body) && (
          <section className="grid gap-8 md:grid-cols-[1.1fr_0.9fr] md:items-center">
            <div>
              {home.intro_title && (
                <h2 className="font-display text-3xl text-wine-950 sm:text-4xl">{home.intro_title}</h2>
              )}
              <PlainText text={home.intro_body} className="mt-4 space-y-4 text-base leading-relaxed text-zinc-600" />
            </div>
            <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-wine-900 to-wine-950 p-8 text-wine-50 shadow-lg">
              <Sparkles className="absolute right-6 top-6 h-8 w-8 text-gold-400/50" aria-hidden />
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold-300">In store only</p>
              <p className="mt-3 font-display text-2xl leading-snug">
                Visit our licensed branches to browse and purchase. We do not offer online ordering or delivery.
              </p>
              <Link to={link('/contact')} className="mt-6 inline-flex text-sm font-medium text-gold-300 underline-offset-4 hover:underline">
                Contact us
              </Link>
            </div>
          </section>
        )}

        {!!home?.highlights?.length && (
          <section>
            <h2 className="font-display text-3xl text-wine-950">Highlights</h2>
            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {home.highlights.map((item, i) => (
                <div key={`${item.title}-${i}`} className="motion-safe:animate-fade-in rounded-2xl border border-zinc-200/80 bg-white p-6">
                  <h3 className="font-display text-xl text-wine-900">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-zinc-600">{item.body}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {!!categoryStrip.length && (
          <section>
            <div className="flex items-end justify-between gap-4">
              <h2 className="font-display text-3xl text-wine-950">Categories</h2>
              <Link to={link('/products')} className="text-sm font-medium text-wine-800 hover:underline">
                View all
              </Link>
            </div>
            <div className="mt-6 flex gap-3 overflow-x-auto pb-2">
              {categoryStrip.map((cat) => {
                const base = link('/products')
                const href = `${base}${base.includes('?') ? '&' : '?'}category_id=${cat.id}`
                return (
                  <Link
                    key={cat.id}
                    to={href}
                    className="shrink-0 rounded-full border border-wine-200 bg-white px-5 py-2.5 text-sm font-medium text-wine-900 transition hover:border-wine-400 hover:bg-wine-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-700"
                  >
                    {cat.name}
                    {cat.product_count > 0 ? ` (${cat.product_count})` : ''}
                  </Link>
                )
              })}
            </div>
          </section>
        )}

        {!!featured.length && (
          <section>
            <div className="flex items-end justify-between gap-4">
              <h2 className="font-display text-3xl text-wine-950">Featured selection</h2>
              <Link to={link('/products')} className="text-sm font-medium text-wine-800 hover:underline">
                Full catalogue
              </Link>
            </div>
            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {featured.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          </section>
        )}

        {!home && !featured.length && !categoryStrip.length && (
          <section className="rounded-3xl border border-dashed border-zinc-300 bg-white/60 px-6 py-16 text-center">
            <Wine className="mx-auto h-10 w-10 text-wine-400" aria-hidden />
            <h2 className="mt-4 font-display text-2xl text-wine-950">Welcome to {siteName}</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-zinc-600">
              Explore our catalogue and find a branch near you. Content is updated from our store information.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link to={link('/products')} className="rounded-full bg-wine-800 px-5 py-2.5 text-sm font-medium text-white">
                Browse catalogue
              </Link>
              <Link to={link('/branches')} className="rounded-full border border-zinc-300 px-5 py-2.5 text-sm font-medium text-wine-900">
                Our branches
              </Link>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
