import { Link } from 'react-router-dom'
import { Wine } from 'lucide-react'
import { formatCurrency } from '@/lib/format'
import { PRODUCT_TYPE_LABELS } from '../base'
import type { ProductSummary } from '../types'
import { useSite } from '../useSiteData'
import { formatAbv, formatVolume } from '../utils'
import { SiteImage } from './SiteImage'

export function ProductCard({ product }: { product: ProductSummary }) {
  const { link, compliance } = useSite()
  const volume = formatVolume(product.volume_ml, product.unit)
  const abv = formatAbv(product.alcohol_percentage)
  const typeLabel = PRODUCT_TYPE_LABELS[product.product_type] ?? product.product_type
  const showPrice = compliance?.show_prices && product.price != null

  return (
    <Link
      to={link(`/products/${product.id}`)}
      className="group motion-safe:animate-fade-in flex flex-col overflow-hidden rounded-2xl border border-zinc-200/80 bg-white transition hover:border-wine-200 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-600"
    >
      <SiteImage
        src={product.image_url}
        alt={product.name}
        className="aspect-[4/5] w-full object-cover transition duration-500 group-hover:scale-[1.02]"
        fallback={<Wine className="h-12 w-12 opacity-70" aria-hidden />}
      />
      <div className="flex flex-1 flex-col gap-1 p-4">
        {product.brand && <p className="text-xs font-medium uppercase tracking-wider text-wine-700/80">{product.brand}</p>}
        <h3 className="font-display text-lg leading-snug text-wine-950 group-hover:text-wine-800">{product.name}</h3>
        <p className="text-sm text-zinc-500">
          {[typeLabel, volume, abv].filter(Boolean).join(' · ')}
        </p>
        {product.category_name && <p className="text-xs text-zinc-400">{product.category_name}</p>}
        {showPrice && (
          <p className="mt-auto pt-2 text-sm font-semibold text-wine-900">{formatCurrency(product.price)}</p>
        )}
        {product.in_stock != null && (
          <p
            className={`flex items-center gap-1.5 pt-1 text-xs font-medium ${product.in_stock ? 'text-emerald-700' : 'text-zinc-500'}`}
          >
            <span aria-hidden className={`size-1.5 rounded-full ${product.in_stock ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
            {product.in_stock ? 'In stock' : 'Out of stock'}
          </p>
        )}
      </div>
    </Link>
  )
}
