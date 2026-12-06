import { CalendarRange, ChevronDown, FilterX, Search, SlidersHorizontal, X } from 'lucide-react'
import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react'
import { Input, Select } from '@/components/ui/Field'
import { cn } from '@/lib/format'

export type RangePreset = 'today' | 'yesterday' | 'last_7_days' | 'last_30_days' | 'this_month' | 'previous_month' | 'this_year' | 'custom'

export interface DateRangeValue {
  range: RangePreset
  from?: string
  to?: string
}

export const RANGE_LABELS: Record<RangePreset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  last_7_days: 'Last 7 days',
  last_30_days: 'Last 30 days',
  this_month: 'This month',
  previous_month: 'Previous month',
  this_year: 'This year',
  custom: 'Custom range',
}

/** Query parameters understood by every date-filtered API (`range`, or `from`/`to` for custom). */
export function rangeParams(value: DateRangeValue) {
  if (value.range === 'custom') {
    return value.from && value.to ? { range: 'custom', from: value.from, to: value.to } : { range: 'this_month' }
  }
  return { range: value.range }
}

export function describeRange(value: DateRangeValue) {
  if (value.range === 'custom' && value.from && value.to) return `${value.from} → ${value.to}`
  return RANGE_LABELS[value.range]
}

export function DateRangeFilter({
  value,
  onChange,
  className,
  presets = ['today', 'yesterday', 'last_7_days', 'last_30_days', 'this_month', 'previous_month', 'this_year', 'custom'],
}: {
  value: DateRangeValue
  onChange: (value: DateRangeValue) => void
  className?: string
  presets?: RangePreset[]
}) {
  return (
    <div className={cn('flex flex-wrap items-end gap-2', className)}>
      <div className="relative w-full sm:w-auto">
        <CalendarRange className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-zinc-400" />
        <Select
          aria-label="Date range"
          value={value.range}
          onChange={(e) => onChange({ ...value, range: e.target.value as RangePreset })}
          className="w-full pl-9 sm:w-44"
        >
          {presets.map((preset) => (
            <option key={preset} value={preset}>
              {RANGE_LABELS[preset]}
            </option>
          ))}
        </Select>
      </div>
      {value.range === 'custom' && (
        <>
          <Input type="date" aria-label="From date" value={value.from ?? ''} max={value.to} onChange={(e) => onChange({ ...value, from: e.target.value })} wrapperClassName="w-full sm:w-40" className="w-full" />
          <Input type="date" aria-label="To date" value={value.to ?? ''} min={value.from} onChange={(e) => onChange({ ...value, to: e.target.value })} wrapperClassName="w-full sm:w-40" className="w-full" />
        </>
      )}
    </div>
  )
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search…',
  className,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  className?: string
}) {
  return (
    <Input
      icon={<Search />}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      wrapperClassName={cn('min-w-0 flex-1 sm:min-w-[260px]', className)}
      aria-label={placeholder}
      trailing={
        value ? (
          <button type="button" onClick={() => onChange('')} className="rounded-lg p-2 text-zinc-400 hover:text-zinc-600" aria-label="Clear search">
            <X className="size-4" />
          </button>
        ) : undefined
      }
    />
  )
}

/** Sets a form control's value the way a user would, so React's onChange fires. */
function resetControl(el: HTMLInputElement | HTMLSelectElement) {
  if (el instanceof HTMLInputElement && el.type === 'checkbox') {
    if (el.checked) el.click()
    return
  }
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  const empty = el instanceof HTMLSelectElement ? (el.options[0]?.value ?? '') : ''
  if (el.value === empty) return
  setter?.call(el, empty)
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
}

/** Filter controls that count as "active" (search, dropdowns not on their first "All…" option, ticked boxes). */
function activeControls(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')].filter((el) => {
    if (el.closest('[data-filter-ignore]')) return false
    if (el instanceof HTMLSelectElement) return el.selectedIndex > 0 && el.getAttribute('aria-label') !== 'Date range'
    if (el.type === 'checkbox') return el.checked
    if (el.type === 'search' || el.type === 'text' || el.type === '') return el.value.trim() !== ''
    return false
  })
}

/**
 * Responsive row of filters above a table.
 * - Desktop: one aligned row, actions on the right.
 * - Phone: the search box stays visible; other filters fold behind a "Filters" button with a count.
 * - Shows "Clear filters" whenever any filter is active.
 */
export function FilterBar({ children, actions, className }: { children: ReactNode; actions?: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)

  // Re-count active filters after every interaction inside the bar.
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const recount = () => setActive(activeControls(root).length)
    recount()
    root.addEventListener('input', recount)
    root.addEventListener('change', recount)
    const observer = new MutationObserver(recount)
    observer.observe(root, { subtree: true, attributes: true, attributeFilter: ['value', 'checked'] })
    return () => {
      root.removeEventListener('input', recount)
      root.removeEventListener('change', recount)
      observer.disconnect()
    }
  }, [])

  const items = Children.toArray(children)
  const search = items.filter((child) => isValidElement(child) && child.type === SearchInput)
  const others = items.filter((child) => !(isValidElement(child) && child.type === SearchInput))

  const clearAll = () => {
    const root = ref.current
    if (!root) return
    for (const el of activeControls(root)) resetControl(el)
  }

  return (
    <div
      ref={ref}
      className={cn('flex flex-col gap-3 border-b border-zinc-100 p-4 lg:flex-row lg:items-center lg:justify-between dark:border-white/5', className)}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex items-center gap-2 sm:contents">
          {search}
          {others.length > 0 && (
            <button
              type="button"
              onClick={() => setOpen((value) => !value)}
              aria-expanded={open}
              className={cn(
                'inline-flex h-11 shrink-0 items-center gap-2 rounded-xl border px-3.5 text-sm font-medium transition sm:hidden',
                active ? 'border-wine-300 bg-wine-50 text-wine-700 dark:border-wine-500/40 dark:bg-wine-500/10 dark:text-wine-200' : 'border-zinc-200 text-zinc-700 dark:border-white/10 dark:text-zinc-200',
              )}
            >
              <SlidersHorizontal className="size-4" />
              Filters
              {active > 0 && <span className="rounded-full bg-wine-600 px-1.5 text-[11px] font-semibold text-zinc-950">{active}</span>}
              <ChevronDown className={cn('size-4 transition', open && 'rotate-180')} />
            </button>
          )}
        </div>
        <div className={cn('flex-col gap-2 sm:flex sm:flex-row sm:flex-wrap sm:items-center', open ? 'flex' : 'hidden')}>{others}</div>
        {active > 0 && (
          <button
            type="button"
            onClick={clearAll}
            className="inline-flex h-9 items-center gap-1.5 self-start rounded-lg px-2.5 text-sm font-medium text-wine-700 transition hover:bg-wine-50 sm:self-auto dark:text-wine-300 dark:hover:bg-wine-500/10"
          >
            <FilterX className="size-4" />
            Clear filters ({active})
          </button>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
