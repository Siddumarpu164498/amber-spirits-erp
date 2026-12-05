import { CalendarRange, Search, X } from 'lucide-react'
import type { ReactNode } from 'react'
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
      wrapperClassName={cn('min-w-0 flex-1 sm:min-w-[220px]', className)}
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

/** Responsive row of filters above a table. */
export function FilterBar({ children, actions, className }: { children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-3 border-b border-zinc-100 p-4 lg:flex-row lg:items-center lg:justify-between dark:border-white/5', className)}>
      <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">{children}</div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
