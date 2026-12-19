import { Settings2 } from 'lucide-react'
import { useState } from 'react'
import { humanize } from '@/components/data/Stats'
import { Card, CardHeader } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { errorMessage } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { financeMaterialsService } from '@/services/finance-materials.service'
import type { FinanceRule } from '@/types/finance-materials'

/** What each selectable mode does, in the words finance uses. */
const MODE_HELP: Record<string, string> = {
  manual: 'Entered by hand (no calculation)',
  disabled: 'Switched off',
  consumption: 'Wastage ÷ consumed quantity × 100',
  production: 'Wastage ÷ production quantity × 100',
  with_transfer: 'Total − consumption − wastage − B transfer',
  without_transfer: 'Total − consumption − wastage',
  outward: 'B transfer is stock sent out',
  approve_and_lock: 'Finance/Admin approve; approved sheets are locked',
}

/** Lets administrators confirm or change the finance calculation rules (PATCH /finance/materials/rules/:key). */
export function FinanceRulesCard({
  rules,
  modes,
  onChanged,
}: {
  rules: FinanceRule[]
  modes: Record<string, string[]>
  onChanged: () => void
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const [saving, setSaving] = useState<string | null>(null)

  const change = async (rule: FinanceRule, mode: string) => {
    if (!mode || mode === rule.value_json.mode) return
    const ok = await confirm({
      title: `Change “${rule.label}”?`,
      message: `New rule: ${MODE_HELP[mode] ?? humanize(mode)}. It applies to lines saved from now on; existing figures are not recalculated until they are edited.`,
      confirmLabel: 'Change rule',
    })
    if (!ok) return
    setSaving(rule.rule_key)
    try {
      await financeMaterialsService.updateRule(rule.rule_key, mode)
      toast.success('Rule updated', rule.label)
      onChanged()
    } catch (err) {
      toast.error('Could not update the rule', errorMessage(err))
    } finally {
      setSaving(null)
    }
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader title="Calculation rules" description="How material stock and cost sheet figures are worked out. Only administrators can change these." />
      <ul className="divide-y divide-zinc-100 dark:divide-white/5">
        {rules.map((rule) => {
          const options = modes[rule.rule_key] ?? []
          const current = rule.value_json.mode ?? ''
          return (
            <li key={rule.rule_key} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-zinc-900 dark:text-white">
                  <Settings2 className="size-4 text-zinc-400" />
                  {rule.label}
                  {rule.confirmed_at ? <Badge tone="success">Confirmed</Badge> : <Badge tone="warning">Not confirmed</Badge>}
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  {MODE_HELP[current] ?? rule.description ?? '—'}
                  {rule.confirmed_at ? ` · since ${formatDateTime(rule.confirmed_at)}` : ''}
                </p>
              </div>
              <Select
                aria-label={rule.label}
                className="sm:w-64"
                value={options.includes(current) ? current : ''}
                disabled={saving === rule.rule_key || options.length < 2}
                onChange={(e) => void change(rule, e.target.value)}
              >
                {!options.includes(current) ? <option value="">Choose…</option> : null}
                {options.map((mode) => (
                  <option key={mode} value={mode}>{MODE_HELP[mode] ?? humanize(mode)}</option>
                ))}
              </Select>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
