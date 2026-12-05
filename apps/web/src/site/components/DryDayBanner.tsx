import { AlertTriangle } from 'lucide-react'
import { useSite } from '../useSiteData'

export function DryDayBanner() {
  const { compliance } = useSite()
  const dry = compliance?.dry_day_today
  if (!dry) return null
  return (
    <div
      className="border-b border-amber-200/80 bg-amber-50 px-4 py-3 text-center text-sm text-amber-950"
      role="status"
    >
      <span className="inline-flex items-center justify-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden />
        <span>
          Our stores are closed today
          {dry.reason ? ` — ${dry.reason}` : ''}.
        </span>
      </span>
    </div>
  )
}
