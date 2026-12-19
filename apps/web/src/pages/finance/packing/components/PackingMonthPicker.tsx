import { CalendarDays, Check, ChevronDown } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { cn } from '@/lib/format'
import { getPackingMonth, PACKING_MONTHS, PACKING_STATEMENT_YEAR } from '../lib/packing-months'

type Props = {
  month: number
  onMonthChange: (month: number) => void
  disabled?: boolean
}

export function PackingMonthPicker({ month, onMonthChange, disabled }: Props) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const active = getPackingMonth(month)

  useEffect(() => {
    if (!open) return undefined
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 shadow-sm transition',
          'hover:border-gold-400 hover:bg-gold-50/50 disabled:opacity-60',
          open && 'border-gold-400 ring-2 ring-gold-200/80',
        )}
      >
        <CalendarDays className="size-4 text-wine-700" aria-hidden />
        <span className="hidden sm:inline text-slate-500">Month</span>
        <span>{active.label}</span>
        <span className="text-xs font-medium text-slate-400">{PACKING_STATEMENT_YEAR}</span>
        <ChevronDown className={cn('size-4 text-slate-500 transition', open && 'rotate-180')} aria-hidden />
      </button>

      {open ? (
        <div
          id={listId}
          role="listbox"
          aria-label={`Packing workbook month, ${PACKING_STATEMENT_YEAR}`}
          className="absolute right-0 z-50 mt-2 w-[min(20rem,calc(100vw-2rem))] rounded-2xl border border-slate-200 bg-white p-3 shadow-xl"
        >
          <p className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
            Select month · {PACKING_STATEMENT_YEAR}
          </p>
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
            {PACKING_MONTHS.map((item) => {
              const selected = item.month === month
              return (
                <button
                  key={item.month}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onMonthChange(item.month)
                    setOpen(false)
                  }}
                  className={cn(
                    'flex items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-sm font-semibold transition',
                    selected
                      ? 'btn-primary-action text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/90',
                  )}
                >
                  {selected ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
                  {item.shortLabel}
                </button>
              )
            })}
          </div>
        </div>
      ) : null}
    </div>
  )
}