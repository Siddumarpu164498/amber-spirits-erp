import { useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Menu, Search, X } from 'lucide-react'
import { BRAND_LOGO_SRC } from '@/components/layout/Logo'
import { cn } from '@/lib/format'
import { useSite } from '../useSiteData'
import { SiteImage } from './SiteImage'

const NAV = [
  { label: 'Home', path: '/' },
  { label: 'About', path: '/about' },
  { label: 'Catalogue', path: '/products' },
  { label: 'Branches', path: '/branches' },
  { label: 'Offers', path: '/offers' },
  { label: 'Store info', path: '/store-info' },
  { label: 'Contact', path: '/contact' },
] as const

export function SiteHeader() {
  const { link, branding, siteName, preview } = useSite()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const navigate = useNavigate()
  const drawerId = useId()

  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : ''
    return () => {
      document.body.style.overflow = ''
    }
  }, [open])

  function onSearch(event: FormEvent) {
    event.preventDefault()
    const q = query.trim()
    const base = link('/products')
    const sep = base.includes('?') ? '&' : '?'
    navigate(q ? `${base}${sep}search=${encodeURIComponent(q)}` : base)
    setOpen(false)
  }

  return (
    <header
      className={cn(
        'sticky z-50 border-b border-wine-900/10 bg-[#fafaf9]/90 backdrop-blur-md',
        'pt-[env(safe-area-inset-top)]',
        preview ? 'top-8' : 'top-0',
      )}
    >
      <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
        <Link to={link('/')} className="flex min-w-0 items-center gap-2.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-700 sm:gap-3">
          {branding.logo_url ? (
            <SiteImage src={branding.logo_url} alt="" className="h-9 w-9 shrink-0 rounded-xl bg-white object-contain ring-1 ring-wine-200 sm:h-10 sm:w-10" />
          ) : (
            <img src={BRAND_LOGO_SRC} alt="" className="h-9 w-9 shrink-0 rounded-xl bg-white object-contain ring-1 ring-wine-200 sm:h-10 sm:w-10" />
          )}
          <span className="min-w-0">
            <span className="block truncate font-display text-base text-wine-950 sm:text-xl">{siteName}</span>
            {branding.tagline && (
              <span className="hidden truncate text-xs text-zinc-500 sm:block">{branding.tagline}</span>
            )}
          </span>
        </Link>

        <nav className="ml-auto hidden items-center gap-0.5 xl:gap-1 lg:flex" aria-label="Primary">
          {NAV.map((item) => (
            <Link
              key={item.path}
              to={link(item.path)}
              className="rounded-full px-2.5 py-2 text-sm font-medium text-zinc-700 transition hover:bg-wine-50 hover:text-wine-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-700 xl:px-3"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <form onSubmit={onSearch} className="ml-1 hidden max-w-[14rem] flex-1 xl:max-w-xs lg:ml-2 md:flex" role="search">
          <label className="sr-only" htmlFor="site-search">
            Search catalogue
          </label>
          <div className="relative w-full">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
            <input
              id="site-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search wines & spirits"
              className="w-full rounded-full border border-zinc-300 bg-white py-2 pl-9 pr-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-wine-500 focus:outline-none focus:ring-4 focus:ring-wine-500/15"
            />
          </div>
        </form>

        <button
          type="button"
          className="ml-auto inline-flex shrink-0 items-center justify-center rounded-full border border-zinc-300 bg-white p-2 text-wine-900 lg:hidden focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-700"
          aria-expanded={open}
          aria-controls={drawerId}
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {open && (
        <div
          id={drawerId}
          className="motion-safe:animate-slide-up max-h-[min(80vh,calc(100dvh-4.5rem-env(safe-area-inset-top)))] overflow-y-auto border-t border-zinc-200 bg-[#fafaf9] px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] lg:hidden"
        >
          <form onSubmit={onSearch} className="mb-4" role="search">
            <label className="sr-only" htmlFor="site-search-mobile">
              Search catalogue
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
              <input
                id="site-search-mobile"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search wines & spirits"
                className="w-full rounded-full border border-zinc-300 bg-white py-2.5 pl-9 pr-3 text-sm focus:border-wine-500 focus:outline-none focus:ring-4 focus:ring-wine-500/15"
              />
            </div>
          </form>
          <nav className="flex flex-col gap-1" aria-label="Mobile">
            {NAV.map((item) => (
              <Link
                key={item.path}
                to={link(item.path)}
                onClick={() => setOpen(false)}
                className="rounded-xl px-3 py-3 text-base font-medium text-wine-950 hover:bg-wine-50"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      )}
    </header>
  )
}
