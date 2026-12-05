import { Copy } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Switch } from '@/components/ui/Field'
import type { OperatingHours, Weekday } from '@/types'
import { DAYS } from './helpers'

export function HoursEditor({
  hours,
  onChange,
  disabled,
  title = 'Website timings',
}: {
  hours: OperatingHours
  onChange: (hours: OperatingHours) => void
  disabled?: boolean
  title?: string
}) {
  const setDay = (day: Weekday, patch: Partial<OperatingHours[Weekday]>) =>
    onChange({ ...hours, [day]: { ...hours[day], ...patch } })

  const copyMonday = () =>
    onChange(Object.fromEntries(DAYS.map(({ key }) => [key, { ...hours.mon }])) as OperatingHours)

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-zinc-900 dark:text-white">{title}</h4>
        {!disabled && (
          <Button variant="ghost" size="sm" icon={<Copy className="size-3.5" />} onClick={copyMonday}>
            Copy Monday to all days
          </Button>
        )}
      </div>
      <div className="divide-y divide-zinc-100 rounded-2xl border border-zinc-200 dark:divide-white/5 dark:border-zinc-800">
        {DAYS.map(({ key, label }) => {
          const day = hours[key]
          return (
            <div key={key} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className="w-24 text-sm font-medium text-zinc-700 dark:text-zinc-200">{label}</span>
              <Switch
                checked={!day.closed}
                onChange={(openDay) => setDay(key, { closed: !openDay })}
                label={day.closed ? 'Closed' : 'Open'}
                disabled={disabled}
              />
              {!day.closed && (
                <div className="ml-auto flex items-center gap-2">
                  <input
                    type="time"
                    value={day.open}
                    onChange={(e) => setDay(key, { open: e.target.value })}
                    className="field w-auto py-1.5"
                    aria-label={`${label} opening time`}
                    disabled={disabled}
                  />
                  <span className="text-xs text-zinc-400">to</span>
                  <input
                    type="time"
                    value={day.close}
                    onChange={(e) => setDay(key, { close: e.target.value })}
                    className="field w-auto py-1.5"
                    aria-label={`${label} closing time`}
                    disabled={disabled}
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function HoursCompare({ current, pending }: { current: OperatingHours | null; pending: OperatingHours }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-zinc-200 dark:border-zinc-800">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-zinc-100 bg-zinc-50/70 text-left dark:border-white/5 dark:bg-white/[0.02]">
            <th className="px-3 py-2 font-medium text-zinc-500">Day</th>
            <th className="px-3 py-2 font-medium text-zinc-500">Current</th>
            <th className="px-3 py-2 font-medium text-zinc-500">Requested</th>
          </tr>
        </thead>
        <tbody>
          {DAYS.map(({ key, label }) => {
            const before = current?.[key]
            const after = pending[key]
            const changed =
              !before || before.closed !== after.closed || before.open !== after.open || before.close !== after.close
            return (
              <tr key={key} className={changed ? 'bg-amber-50/60 dark:bg-amber-500/5' : undefined}>
                <td className="px-3 py-2 font-medium text-zinc-700 dark:text-zinc-200">{label}</td>
                <td className="px-3 py-2 text-zinc-500">
                  {!before ? '—' : before.closed ? 'Closed' : `${before.open} – ${before.close}`}
                </td>
                <td className="px-3 py-2 text-zinc-800 dark:text-zinc-100">
                  {after.closed ? 'Closed' : `${after.open} – ${after.close}`}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
