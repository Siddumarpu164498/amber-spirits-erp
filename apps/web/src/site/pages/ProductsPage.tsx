import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Search, Wine } from 'lucide-react'
import { fetchCategories, fetchProducts } from '../api'
import { PRODUCT_TYPE_LABELS, PRODUCT_TYPES } from '../base'
import { ProductCard } from '../components/ProductCard'
import type { Category, ProductSummary } from '../types'
import { isAgeBlocked, isCatalogueDisabled, useDocumentMeta, useSite } from '../useSiteData'

const SORTS = [
  { value: 'featured', label: 'Featured' },
  { value: 'name', label: 'Name' },
  { value: 'newest', label: 'Newest' },
  { value: 'price_asc', label: 'Price · low to high' },
  { value: 'price_desc', label: 'Price · high to low' },
] as const

const PAGE_SIZE = 24

export function ProductsPage() {
  const { compliance, requireAgeGate, siteName } = useSite()
  const [searchParams, setSearchParams] = useSearchParams()
  const [categories, setCategories] = useState<Category[]>([])
  const [items, setItems] = useState<ProductSummary[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [catalogueOff, setCatalogueOff] = useState(false)
  const [searchDraft, setSearchDraft] = useState(searchParams.get('search') ?? '')

  const search = searchParams.get('search') ?? ''
  const categoryId = searchParams.get('category_id') ?? ''
  const productType = searchParams.get('product_type') ?? ''
  const sort = searchParams.get('sort') ?? 'featured'
  const filterKey = `${search}|${categoryId}|${productType}|${sort}`

  useDocumentMeta('Catalogue', `Browse wines and spirits at ${siteName}`)

  useEffect(() => {
    setSearchDraft(search)
  }, [search])

  useEffect(() => {
    fetchCategories()
      .then(setCategories)
      .catch(() => setCategories([]))
  }, [])

  const fetchPage = useCallback(
    async (pageNum: number) => {
      return fetchProducts({
        search: search || undefined,
        category_id: categoryId || undefined,
        product_type: productType || undefined,
        sort,
        page: pageNum,
        pageSize: PAGE_SIZE,
      })
    },
    [search, categoryId, productType, sort],
  )

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (!compliance?.catalogue_enabled) {
        setCatalogueOff(true)
        setLoading(false)
        setItems([])
        return
      }
      setLoading(true)
      setError(null)
      setCatalogueOff(false)
      setPage(1)
      try {
        const result = await fetchPage(1)
        if (cancelled) return
        setTotal(result.pagination.total)
        setItems(result.data)
      } catch (err) {
        if (cancelled) return
        if (isAgeBlocked(err)) {
          requireAgeGate()
          return
        }
        if (isCatalogueDisabled(err)) {
          setCatalogueOff(true)
          setItems([])
          return
        }
        setError(err instanceof Error ? err.message : 'Unable to load products')
        setItems([])
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [filterKey, compliance?.catalogue_enabled, fetchPage, requireAgeGate])

  const showPriceSort = compliance?.show_prices
  const sortOptions = useMemo(
    () => SORTS.filter((s) => showPriceSort || !s.value.startsWith('price_')),
    [showPriceSort],
  )

  function updateParams(patch: Record<string, string | null>) {
    const next = new URLSearchParams(searchParams)
    for (const [key, value] of Object.entries(patch)) {
      if (!value) next.delete(key)
      else next.set(key, value)
    }
    setSearchParams(next, { replace: true })
  }

  function onSearchSubmit(event: FormEvent) {
    event.preventDefault()
    updateParams({ search: searchDraft.trim() || null })
  }

  async function onLoadMore() {
    const nextPage = page + 1
    setLoadingMore(true)
    try {
      const result = await fetchPage(nextPage)
      setTotal(result.pagination.total)
      setItems((prev) => [...prev, ...result.data])
      setPage(nextPage)
    } catch (err) {
      if (isAgeBlocked(err)) requireAgeGate()
      else setError(err instanceof Error ? err.message : 'Unable to load more')
    } finally {
      setLoadingMore(false)
    }
  }

  const hasMore = items.length < total

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <div className="max-w-2xl">
        <h1 className="font-display text-4xl text-wine-950">Catalogue</h1>
        <p className="mt-2 text-sm text-zinc-600">
          Browse our selection. All products are available in store — we do not take online orders.
        </p>
      </div>

      <form onSubmit={onSearchSubmit} className="mt-8 flex flex-col gap-3 sm:flex-row" role="search">
        <label className="sr-only" htmlFor="catalogue-search">
          Search products
        </label>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
          <input
            id="catalogue-search"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder="Search by name, brand or category"
            className="field pl-9"
          />
        </div>
        <button
          type="submit"
          className="rounded-xl bg-wine-800 px-5 py-2.5 text-sm font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-700"
        >
          Search
        </button>
      </form>

      <div className="mt-6 flex flex-nowrap gap-2 overflow-x-auto overscroll-x-contain pb-1 [scrollbar-width:thin]">
        <button
          type="button"
          onClick={() => updateParams({ category_id: null })}
          className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-medium transition ${
            !categoryId ? 'bg-wine-900 text-white' : 'bg-white text-zinc-700 ring-1 ring-zinc-200 hover:bg-wine-50'
          }`}
        >
          All
        </button>
        {categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => updateParams({ category_id: cat.id })}
            className={`shrink-0 rounded-full px-4 py-1.5 text-sm font-medium whitespace-nowrap transition ${
              categoryId === cat.id
                ? 'bg-wine-900 text-white'
                : 'bg-white text-zinc-700 ring-1 ring-zinc-200 hover:bg-wine-50'
            }`}
          >
            {cat.name}
          </button>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="text-sm text-zinc-600">
          Type{' '}
          <select
            className="ml-1 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm"
            value={productType}
            onChange={(e) => updateParams({ product_type: e.target.value || null })}
          >
            <option value="">All types</option>
            {PRODUCT_TYPES.map((type) => (
              <option key={type} value={type}>
                {PRODUCT_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-zinc-600">
          Sort{' '}
          <select
            className="ml-1 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm"
            value={sort}
            onChange={(e) => updateParams({ sort: e.target.value })}
          >
            {sortOptions.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        {!loading && !catalogueOff && (
          <p className="ml-auto text-sm text-zinc-500">
            {total} {total === 1 ? 'product' : 'products'}
          </p>
        )}
      </div>

      {catalogueOff || compliance?.catalogue_enabled === false ? (
        <EmptyBlock
          title="Catalogue unavailable"
          body="The online catalogue is not available at the moment. Please visit one of our stores."
        />
      ) : loading ? (
        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="aspect-[3/4] animate-pulse rounded-2xl bg-zinc-200/70" />
          ))}
        </div>
      ) : error ? (
        <EmptyBlock title="Unable to load" body={error} />
      ) : !items.length ? (
        <EmptyBlock
          title="Our catalogue is being updated"
          body="No products match your filters right now. Try a different search or visit us in store."
        />
      ) : (
        <>
          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {items.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
          {hasMore && (
            <div className="mt-10 flex justify-center">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void onLoadMore()}
                className="rounded-full border border-wine-300 bg-white px-6 py-2.5 text-sm font-medium text-wine-900 hover:bg-wine-50 disabled:opacity-60"
              >
                {loadingMore ? 'Loading…' : 'Load more'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function EmptyBlock({ title, body }: { title: string; body: string }) {
  return (
    <div className="mt-12 rounded-3xl border border-dashed border-zinc-300 bg-white/70 px-6 py-16 text-center">
      <Wine className="mx-auto h-10 w-10 text-wine-300" aria-hidden />
      <h2 className="mt-4 font-display text-2xl text-wine-950">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-zinc-600">{body}</p>
    </div>
  )
}
