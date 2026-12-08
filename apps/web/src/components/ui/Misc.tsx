import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useClickOutside } from '@/hooks/useClickOutside'
import { cn, initials } from '@/lib/format'

export function Avatar({ name, src, size = 'md', className }: { name: string; src?: string | null; size?: 'sm' | 'md' | 'lg' | 'xl'; className?: string }) {
  const sizes = { sm: 'size-8 text-xs', md: 'size-10 text-sm', lg: 'size-14 text-base', xl: 'size-20 text-xl' }
  return src ? (
    <img src={src} alt={name} className={cn('shrink-0 rounded-full object-cover ring-2 ring-white dark:ring-zinc-900', sizes[size], className)} />
  ) : (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-wine-500 to-wine-800 font-semibold text-gold-100 ring-2 ring-white dark:ring-zinc-900',
        sizes[size],
        className,
      )}
      aria-label={name}
    >
      {initials(name)}
    </span>
  )
}

export interface TabItem {
  id: string
  label: string
  icon?: ReactNode
}

export function Tabs({ tabs, active, onChange }: { tabs: TabItem[]; active: string; onChange: (id: string) => void }) {
  return (
    <div className="-mx-1 overflow-x-auto overscroll-x-contain px-1 pb-0.5 [scrollbar-width:thin]">
      <div role="tablist" className="inline-flex w-max max-w-none gap-1 rounded-2xl bg-zinc-100 p-1 dark:bg-zinc-900">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            aria-selected={active === tab.id}
            onClick={() => onChange(tab.id)}
            className={cn(
              'inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium whitespace-nowrap transition sm:gap-2 sm:px-3.5 [&_svg]:size-4',
              active === tab.id
                ? 'bg-white text-wine-700 shadow-sm dark:bg-zinc-800 dark:text-wine-300'
                : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100',
            )}
          >
            {tab.icon ? <span className="hidden sm:inline-flex [&_svg]:size-4">{tab.icon}</span> : null}
            {tab.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function Pagination({ page, pageSize, total, onChange }: { page: number; pageSize: number; total: number; onChange: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (total === 0) return null
  const from = (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)
  return (
    <div className="flex flex-col gap-2 border-t border-zinc-100 px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5 sm:py-3 dark:border-white/5">
      <p className="text-zinc-500 dark:text-zinc-400">
        <span className="font-medium text-zinc-700 dark:text-zinc-200">{from}</span>–<span className="font-medium text-zinc-700 dark:text-zinc-200">{to}</span> of{' '}
        <span className="font-medium text-zinc-700 dark:text-zinc-200">{total}</span>
      </p>
      <div className="flex items-center gap-1 self-end sm:self-auto">
        <button
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800"
          aria-label="Previous page"
        >
          <ChevronLeft className="size-4" />
        </button>
        <span className="px-2 text-zinc-600 dark:text-zinc-300">
          {page} / {pages}
        </span>
        <button
          disabled={page >= pages}
          onClick={() => onChange(page + 1)}
          className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800"
          aria-label="Next page"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
    </div>
  )
}

interface DropdownProps {
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode
  children: (close: () => void) => ReactNode
  align?: 'left' | 'right'
  className?: string
}

export function Dropdown({ trigger, children, align = 'right', className }: DropdownProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useClickOutside(ref, close, open)
  return (
    <div ref={ref} className="relative">
      {trigger({ open, toggle: () => setOpen((value) => !value) })}
      {open && (
        <div
          className={cn(
            // Opaque panel (the card surface is translucent in dark mode, which let the page show through the menu).
            // On phones it is pinned under the header at full width so it can never run off-screen.
            'surface absolute z-40 mt-2 origin-top animate-scale-in overflow-hidden bg-white! shadow-xl shadow-zinc-900/10 dark:bg-zinc-900! dark:shadow-black/40',
            'max-sm:fixed max-sm:top-[calc(env(safe-area-inset-top)+3.75rem)] max-sm:right-3! max-sm:left-3! max-sm:mt-0 max-sm:w-auto! max-sm:max-h-[calc(100dvh-5rem)] max-sm:overflow-y-auto',
            align === 'right' ? 'right-0' : 'left-0',
            className,
          )}
        >
          {children(close)}
        </div>
      )}
    </div>
  )
}

export function MenuItem({
  icon,
  children,
  onClick,
  danger,
  disabled,
}: {
  icon?: ReactNode
  children: ReactNode
  onClick: () => void
  danger?: boolean
  disabled?: boolean
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm transition disabled:opacity-40 [&_svg]:size-4',
        danger
          ? 'text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10'
          : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-white/5',
      )}
    >
      {icon}
      {children}
    </button>
  )
}
