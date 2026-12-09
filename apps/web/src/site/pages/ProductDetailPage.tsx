import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { MapPin, Wine } from 'lucide-react'
import { ApiError } from '@/lib/api'
import { formatCurrency } from '@/lib/format'
import { fetchProduct } from '../api'
import { PRODUCT_TYPE_LABELS } from '../base'
import { HealthWarning } from '../components/HealthWarning'
import { PlainText } from '../components/PlainText'
import { ProductCard } from '../components/ProductCard'
import { SiteImage } from '../components/SiteImage'
import type { ProductDetail } from '../types'
import { isAgeBlocked, isCatalogueDisabled, useDocumentMeta, useSite } from '../useSiteData'
import { formatAbv, formatVolume } from '../utils'

export function ProductDetailPage() {
  const { id = '' } = useParams()
  const { link, compliance, requireAgeGate } = useSite()
  const [product, setProduct] = useState<ProductDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [catalogueOff, setCatalogueOff] = useState(false)
  const [loading, setLoading] = useState(true)

  useDocumentMeta(product?.name || 'Product', product?.description?.slice(0, 160) || product?.brand || undefined)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      setMissing(false)
      setCatalogueOff(false)
      try {
        const data = await fetchProduct(id)
        if (!cancelled) setProduct(data)
      } catch (err) {
        if (cancelled) return
        if (isAgeBlocked(err)) {
          requireAgeGate()
          return
        }
        if (isCatalogueDisabled(err)) {
          setCatalogueOff(true)
          return
        }
        if (err instanceof ApiError && err.status === 404) setMissing(true)
        else setError(err instanceof Error ? err.message : 'Unable to load product')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [id, requireAgeGate])

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl animate-pulse px-4 py-12 sm:px-6">
        <div className="grid gap-10 lg:grid-cols-2">
          <div className="aspect-[4/5] rounded-3xl bg-zinc-200" />
          <div className="space-y-4">
            <div className="h-8 w-2/3 rounded bg-zinc-200" />
            <div className="h-24 rounded bg-zinc-100" />
          </div>
        </div>
      </div>
    )
  }

  if (catalogueOff) {
    return (
      <Message title="Catalogue unavailable" body="This product cannot be viewed online right now." />
    )
  }

  if (missing) {
    return <Message title="Product not found" body="This product is not available in the online catalogue." linkTo={link('/products')} linkLabel="Back to catalogue" />
  }

  if (error || !product) {
    return <Message title="Unable to load" body={error || 'Something went wrong.'} />
  }

  const volume = formatVolume(product.volume_ml, product.unit)
  const abv = formatAbv(product.alcohol_percentage)
  const typeLabel = PRODUCT_TYPE_LABELS[product.product_type] ?? product.product_type
  const showPrice = compliance?.show_prices && product.price != null

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <nav className="text-sm text-zinc-500">
        <Link to={link('/products')} className="hover:text-wine-800">
          Catalogue
        </Link>
        <span className="mx-2">/</span>
        <span className="text-zinc-800">{product.name}</span>
      </nav>

      <div className="mt-8 grid gap-10 lg:grid-cols-2">
        <SiteImage
          src={product.image_url}
          alt={product.name}
          className="aspect-[4/5] w-full rounded-3xl object-cover shadow-md"
          fallback={<Wine className="h-16 w-16 opacity-70" aria-hidden />}
        />

        <div>
          {product.brand && (
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-wine-700">{product.brand}</p>
          )}
          <h1 className="mt-2 font-display text-4xl text-wine-950">{product.name}</h1>
          <p className="mt-3 text-sm text-zinc-600">
            {[typeLabel, volume, abv, product.country_of_origin, product.vintage_year].filter(Boolean).join(' · ')}
          </p>
          {product.category_name && (
            <p className="mt-1 text-sm text-zinc-500">{product.category_name}</p>
          )}

          {product.in_stock != null && (
            <p className={`mt-4 inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-medium ${product.in_stock ? 'bg-emerald-50 text-emerald-800' : 'bg-zinc-100 text-zinc-600'}`}>
              <span aria-hidden className={`size-2 rounded-full ${product.in_stock ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
              {product.in_stock ? 'In stock' : 'Out of stock'}
            </p>
          )}
          {showPrice && (
            <p className="mt-6 text-2xl font-semibold text-wine-900">{formatCurrency(product.price)}</p>
          )}

          <div className="mt-6 rounded-2xl border border-gold-200 bg-gold-100/40 px-5 py-4">
            <p className="text-sm font-semibold text-wine-950">Available in store</p>
            <p className="mt-1 text-sm text-zinc-600">
              This product can be purchased at our licensed branches. We do not offer online ordering, payment or delivery.
            </p>
            <Link to={link('/branches')} className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-wine-800 hover:underline">
              <MapPin className="h-4 w-4" aria-hidden /> Find a branch
            </Link>
          </div>

          <PlainText text={product.description} className="mt-8 space-y-4 text-base leading-relaxed text-zinc-700" />

          {!!product.variants.length && (
            <section className="mt-8">
              <h2 className="font-display text-xl text-wine-950">Other sizes</h2>
              <ul className="mt-3 divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white">
                {product.variants.map((v) => (
                  <li key={v.id}>
                    <Link
                      to={link(`/products/${v.id}`)}
                      className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-wine-50"
                    >
                      <span>
                        {v.name}
                        {v.volume_ml != null ? ` · ${formatVolume(v.volume_ml)}` : ''}
                      </span>
                      {compliance?.show_prices && v.price != null && (
                        <span className="font-medium text-wine-900">{formatCurrency(v.price)}</span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {product.availability && (
            <section className="mt-8">
              <h2 className="font-display text-xl text-wine-950">Branch availability</h2>
              {product.availability.length === 0 ? (
                <p className="mt-2 text-sm text-zinc-600">Availability information is not listed.</p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {product.availability.map((row) => (
                    <li
                      key={row.branch_id}
                      className="flex items-center justify-between rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm"
                    >
                      <span>
                        <Link to={link(`/branches/${row.branch_id}`)} className="font-medium text-wine-900 hover:underline">
                          {row.branch_name}
                        </Link>
                        {row.city ? <span className="text-zinc-500"> · {row.city}</span> : null}
                      </span>
                      <span className={row.in_stock ? 'text-emerald-700' : 'text-zinc-500'}>
                        {row.in_stock ? 'In stock' : 'Out of stock'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <HealthWarning text={compliance?.health_warning} className="mt-8 border-t border-zinc-200 pt-4" />
        </div>
      </div>

      {!!product.related.length && (
        <section className="mt-16">
          <h2 className="font-display text-3xl text-wine-950">You may also like</h2>
          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {product.related.map((item) => (
              <ProductCard key={item.id} product={item} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function Message({
  title,
  body,
  linkTo,
  linkLabel,
}: {
  title: string
  body: string
  linkTo?: string
  linkLabel?: string
}) {
  return (
    <div className="mx-auto max-w-lg px-4 py-20 text-center">
      <h1 className="font-display text-3xl text-wine-950">{title}</h1>
      <p className="mt-3 text-sm text-zinc-600">{body}</p>
      {linkTo && (
        <Link to={linkTo} className="mt-6 inline-flex text-sm font-medium text-wine-800 hover:underline">
          {linkLabel}
        </Link>
      )}
    </div>
  )
}
