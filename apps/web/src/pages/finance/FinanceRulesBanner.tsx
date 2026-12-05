import { AlertTriangle } from 'lucide-react'
import { Badge } from '@/components/ui/Feedback'

export function FinanceRulesBanner({ warnings }: { warnings: string[] }) {
  if (!warnings.length) return null
  return (
    <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100">
      <div className="mb-2 flex items-center gap-2 font-semibold">
        <AlertTriangle className="size-4 shrink-0" />
        Business rules not confirmed
        <Badge tone="wine" className="ml-1">
          {warnings.length}
        </Badge>
      </div>
      <ul className="list-disc space-y-1 pl-5 text-xs opacity-90">
        {warnings.slice(0, 5).map((w) => (
          <li key={w}>{w}</li>
        ))}
        {warnings.length > 5 ? <li>…and {warnings.length - 5} more</li> : null}
      </ul>
      <p className="mt-2 text-xs opacity-80">
        Financial values are stored as you enter them. Automatic Excel formulas and production import commit stay off until you
        confirm the five questions.
      </p>
    </div>
  )
}