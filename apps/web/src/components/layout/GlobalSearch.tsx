import { Building2, CornerDownLeft, Loader2, Search, UserRound, Wine } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { ALL_NAV_ITEMS } from '@/config/navigation'
import { useAuth } from '@/context/AuthContext'
import { useDebounce } from '@/hooks/useDebounce'
import { cn } from '@/lib/format'
import { searchService } from '@/services/system.service'
import type { SearchResults } from '@/types'

interface ResultItem {
  id: string
  group: string
  title: string
  subtitle?: string
  icon: ReactNode
  to: string
}

export function GlobalSearch() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen((value) => !value)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label="Search"
        className="group flex size-10 items-center justify-center gap-3 rounded-xl text-sm text-zinc-500 transition hover:bg-zinc-100 md:h-10 md:w-full md:max-w-md md:justify-start md:border md:border-zinc-200 md:bg-zinc-50/80 md:px-3.5 md:text-zinc-400 md:hover:border-zinc-300 md:hover:bg-white dark:hover:bg-white/5 md:dark:border-zinc-800 md:dark:bg-zinc-900/60 md:dark:hover:border-zinc-700"
      >
        <Search className="size-5 shrink-0 md:size-4" />
        <span className="hidden flex-1 truncate text-left md:block">Search modules, branches, staff…</span>
        <kbd className="hidden rounded-md border border-zinc-200 bg-white px-1.5 py-0.5 font-sans text-[11px] font-medium text-zinc-500 lg:inline dark:border-zinc-700 dark:bg-zinc-800">
          Ctrl K
        </kbd>
      </button>
      {open && <SearchPalette onClose={() => setOpen(false)} />}
    </>
  )
}

function SearchPalette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const { can } = useAuth()
  const [term, setTerm] = useState('')
  const [results, setResults] = useState<SearchResults | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cursor, setCursor] = useState(0)
  const debounced = useDebounce(term.trim(), 250)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => inputRef.current?.focus(), [])

  useEffect(() => {
    if (debounced.length < 2) {
      setResults(null)
      setError(null)
      return
    }
    let cancelled = false
    setLoading(true)
    searchService
      .search(debounced)
      .then((data) => {
        if (!cancelled) {
          setResults(data)
          setError(null)
        }
      })
      .catch((err: Error) => !cancelled && setError(err.message))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [debounced])

  const items = useMemo<ResultItem[]>(() => {
    const query = term.trim().toLowerCase()
    const modules = ALL_NAV_ITEMS.filter((item) => item.permission === null || can(item.permission))
      .filter((item) => !query || item.label.toLowerCase().includes(query))
      .slice(0, query ? 6 : 8)
      .map<ResultItem>((item) => ({
        id: `module-${item.key}`,
        group: 'Modules',
        title: item.label,
        icon: <item.icon className="size-4" />,
        to: item.path,
      }))
    const remote: ResultItem[] = results
      ? [
          ...results.branches.map((b) => ({
            id: `branch-${b.id}`,
            group: 'Branches',
            title: b.name,
            subtitle: [b.code, b.city].filter(Boolean).join(' · '),
            icon: <Building2 className="size-4" />,
            to: `/branches?highlight=${b.id}`,
          })),
          ...results.users.map((u) => ({
            id: `user-${u.id}`,
            group: 'Staff accounts',
            title: u.full_name,
            subtitle: `${u.role_name} · ${u.email}`,
            icon: <UserRound className="size-4" />,
            to: `/settings?tab=users&search=${encodeURIComponent(u.email)}`,
          })),
          ...results.products.map((p) => ({
            id: `product-${p.id}`,
            group: 'Products',
            title: p.name,
            subtitle: [p.brand, p.sku].filter(Boolean).join(' · '),
            icon: <Wine className="size-4" />,
            to: '/products',
          })),
        ]
      : []
    return [...modules, ...remote]
  }, [term, results, can])

  useEffect(() => setCursor(0), [items.length])

  const go = (item: ResultItem | undefined) => {
    if (!item) return
    navigate(item.to)
    onClose()
  }

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'Escape') onClose()
    else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setCursor((c) => Math.min(items.length - 1, c + 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setCursor((c) => Math.max(0, c - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      go(items[cursor])
    }
  }

  let lastGroup = ''

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-[12vh]" onKeyDown={onKeyDown}>
      <div className="absolute inset-0 animate-fade-in bg-zinc-950/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-xl animate-scale-in overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-white/10">
        <div className="flex items-center gap-3 border-b border-zinc-100 px-4 dark:border-white/5">
          {loading ? <Loader2 className="size-5 animate-spin text-wine-500" /> : <Search className="size-5 text-zinc-400" />}
          <input
            ref={inputRef}
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="Search modules, branches, staff, products…"
            className="h-14 flex-1 bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-white"
          />
          <kbd className="rounded-md border border-zinc-200 px-1.5 py-0.5 text-[11px] text-zinc-400 dark:border-zinc-700">Esc</kbd>
        </div>
        <div className="max-h-[50vh] overflow-y-auto p-2">
          {error && <p className="px-3 py-6 text-center text-sm text-red-500">{error}</p>}
          {!error && items.length === 0 && (
            <p className="px-3 py-10 text-center text-sm text-zinc-500">{loading ? 'Searching…' : `No results for “${term}”`}</p>
          )}
          {items.map((item, index) => {
            const header = item.group !== lastGroup ? item.group : null
            lastGroup = item.group
            return (
              <div key={item.id}>
                {header && <p className="px-3 pt-3 pb-1.5 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">{header}</p>}
                <button
                  onMouseEnter={() => setCursor(index)}
                  onClick={() => go(item)}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition',
                    cursor === index ? 'bg-wine-50 dark:bg-wine-500/10' : '',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-8 items-center justify-center rounded-lg',
                      cursor === index ? 'bg-wine-600 text-zinc-950' : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800',
                    )}
                  >
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">{item.title}</span>
                    {item.subtitle && <span className="block truncate text-xs text-zinc-500">{item.subtitle}</span>}
                  </span>
                  {cursor === index && <CornerDownLeft className="size-4 text-zinc-400" />}
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>,
    document.body,
  )
}
