import { Check } from 'lucide-react'
import { ACCENTS } from '@/config/themes'
import { useTheme } from '@/context/ThemeContext'
import { cn } from '@/lib/format'

/** Row of colour dots that switches the accent theme instantly (one tap, persisted per device). */
export function AccentPicker({ className, onDark }: { className?: string; onDark?: boolean }) {
  const { accent, setAccent } = useTheme()
  return (
    <div role="radiogroup" aria-label="Colour theme" className={cn('flex items-center gap-2', className)}>
      {ACCENTS.map((a) => {
        const active = accent === a.id
        return (
          <button
            key={a.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={a.label}
            title={a.label}
            onClick={() => setAccent(a.id)}
            style={{ backgroundColor: a.swatch }}
            className={cn(
              'flex size-7 items-center justify-center rounded-full ring-offset-2 transition hover:scale-110 focus-visible:ring-2 focus-visible:outline-none',
              onDark ? 'ring-white ring-offset-black/40' : 'ring-zinc-900 ring-offset-white dark:ring-white dark:ring-offset-zinc-900',
              active && 'ring-2',
            )}
          >
            {active && <Check className="size-3.5 text-zinc-950" strokeWidth={3} />}
          </button>
        )
      })}
    </div>
  )
}
