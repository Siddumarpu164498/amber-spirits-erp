import { Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { ErrorState } from '@/components/ui/Feedback'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { stocksService } from '@/services/stocks.service'
import type { AutoPoSettings } from '@/types/stocks'

type RateKey = keyof AutoPoSettings['rates']
type CountKey = Exclude<keyof AutoPoSettings, 'rates'>

const COUNTS: { key: CountKey; label: string; hint: string }[] = [
  { key: 'low_stock_bottles', label: 'Low stock (units)', hint: 'Bottles, caps, labels, monocartons' },
  { key: 'low_stock_cases', label: 'Low stock (cartons)', hint: 'CC boxes, in cases' },
  { key: 'order_bottles', label: 'Reorder quantity (units)', hint: 'Ordered per low line' },
  { key: 'order_cases', label: 'Reorder quantity (cartons)', hint: 'Ordered per low carton line' },
  { key: 'gst_rate', label: 'GST %', hint: 'On auto-drafted orders' },
]
const RATES: { key: RateKey; label: string }[] = [
  { key: 'label_large', label: 'Label, 750 ml and above' },
  { key: 'label_small', label: 'Label, below 750 ml' },
  { key: 'cap', label: 'Cap' },
  { key: 'cc_box', label: 'CC box (carton)' },
  { key: 'monocarton', label: 'Monocarton' },
  { key: 'glass_bottle', label: 'Glass bottle' },
  { key: 'pet_bottle', label: 'PET bottle' },
]

/** Lets stock managers edit the auto-PO agent's thresholds, reorder quantities, indicative rates and GST (PUT /stocks/settings). */
export function AutoPoSettingsCard({ onSaved }: { onSaved?: () => void }) {
  const toast = useToast()
  const confirm = useConfirm()
  const query = useAsync(() => stocksService.settings(), [])
  const [form, setForm] = useState<AutoPoSettings | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (query.data) setForm(query.data)
  }, [query.data])

  if (query.error && !query.data) return <ErrorState message={errorMessage(query.error)} onRetry={query.reload} />
  if (!form) return null

  const save = async () => {
    const ok = await confirm({
      title: 'Save auto-PO settings?',
      message: 'The low-stock flags and the next auto-PO run use the new values. Existing purchase orders are not changed.',
      confirmLabel: 'Save settings',
    })
    if (!ok) return
    setSaving(true)
    try {
      setForm(await stocksService.saveSettings(form))
      toast.success('Auto-PO settings saved')
      onSaved?.()
    } catch (err) {
      toast.error('Could not save the settings', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="mt-6 overflow-hidden">
      <CardHeader
        title="Auto-PO agent settings"
        description="When a packaging line counts as low, how much the agent orders, and the fallback rates used when a line has never been ordered."
      />
      <div className="space-y-5 px-5 pb-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {COUNTS.map((field) => (
            <Input
              key={field.key}
              label={field.label}
              hint={field.hint}
              type="number"
              min={field.key === 'gst_rate' ? 0 : 1}
              step={field.key === 'gst_rate' ? '0.01' : '1'}
              value={form[field.key]}
              onChange={(e) => setForm({ ...form, [field.key]: Number(e.target.value) || 0 })}
            />
          ))}
        </div>
        <div>
          <p className="mb-2 text-xs font-medium tracking-wide text-zinc-500 uppercase">Indicative rates (₹ per unit)</p>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
            {RATES.map((field) => (
              <Input
                key={field.key}
                label={field.label}
                type="number"
                min={0}
                step="0.01"
                value={form.rates[field.key]}
                onChange={(e) => setForm({ ...form, rates: { ...form.rates, [field.key]: Number(e.target.value) || 0 } })}
              />
            ))}
          </div>
        </div>
        <div className="flex justify-end">
          <Button icon={<Save className="size-4" />} loading={saving} onClick={save}>Save settings</Button>
        </div>
      </div>
    </Card>
  )
}
