import { Lock, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { humanize } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Checkbox, Input, Select, Switch, Textarea } from '@/components/ui/Field'
import { ErrorState, Skeleton } from '@/components/ui/Feedback'
import { useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { websiteService } from '@/services/website.service'
import type { ComplianceInput, DryDay, PriceBasis } from '@/types/website'
import type { ProductType } from '@/types/catalog'
import { PRODUCT_TYPE_OPTIONS } from './helpers'

const emptyForm = (): ComplianceInput => ({
  licence_holder: '',
  licence_number: '',
  licence_type: '',
  licence_state: '',
  licence_valid_until: '',
  minimum_age: 21,
  age_verification_hours: 12,
  catalogue_enabled: true,
  show_prices: false,
  price_basis: 'mrp',
  show_alcohol_percentage: true,
  show_branch_availability: false,
  offers_enabled: false,
  hidden_product_types: [],
  health_warning: '',
  prohibited_terms: [],
  dry_days: [],
})

export function ComplianceTab() {
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const isSuperAdmin = session.user.role.code === 'super_admin'
  const overview = useAsync(() => websiteService.overview(), [])
  const compliance = useAsync(() => websiteService.getCompliance(), [])
  const [form, setForm] = useState<ComplianceInput>(emptyForm)
  const [termDraft, setTermDraft] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!compliance.data) return
    const { restricted_features: _locked, ...rest } = compliance.data
    void _locked
    setForm(rest)
  }, [compliance.data])

  const set = <K extends keyof ComplianceInput>(key: K, value: ComplianceInput[K]) => setForm((current) => ({ ...current, [key]: value }))

  const save = async () => {
    if (!isSuperAdmin) return
    const ok = await confirm({
      title: 'Save compliance settings?',
      message: 'These settings control what the public website may show. Disabling offers will unpublish any live offers.',
      confirmLabel: 'Save',
    })
    if (!ok) return
    setSaving(true)
    try {
      const saved = await websiteService.updateCompliance(form)
      const { restricted_features: _locked, ...rest } = saved
      void _locked
      setForm(rest)
      toast.success('Compliance settings saved')
      await Promise.all([compliance.reload(), overview.reload()])
    } catch (err) {
      toast.error('Could not save compliance', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  if (compliance.error && !compliance.data) {
    return (
      <Card>
        <ErrorState message={errorMessage(compliance.error)} onRetry={compliance.reload} />
      </Card>
    )
  }

  if (compliance.loading && !compliance.data) {
    return (
      <Card className="space-y-4 p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </Card>
    )
  }

  const counts = overview.data?.counts

  return (
    <div className="space-y-5">
      {!isSuperAdmin && (
        <div className="rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-white/[0.02] dark:text-zinc-300">
          Licence and compliance settings are read-only. Only a Super Admin can change them.
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Card className="p-4">
          <p className="text-xs text-zinc-500">Age verified (30 days)</p>
          <p className="mt-1 text-2xl font-bold text-zinc-900 dark:text-white">{formatNumber(counts?.age_verified_30d ?? 0)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-zinc-500">Age refused (30 days)</p>
          <p className="mt-1 text-2xl font-bold text-zinc-900 dark:text-white">{formatNumber(counts?.age_refused_30d ?? 0)}</p>
        </Card>
      </div>

      <Card>
        <CardHeader title="Licence details" description="Shown on the public website where required by state excise rules." />
        <div className="grid grid-cols-1 gap-4 px-5 pb-5 sm:grid-cols-2">
          <Input label="Licence holder" value={form.licence_holder} onChange={(e) => set('licence_holder', e.target.value)} disabled={!isSuperAdmin} />
          <Input label="Licence number" value={form.licence_number} onChange={(e) => set('licence_number', e.target.value)} disabled={!isSuperAdmin} />
          <Input label="Licence type" value={form.licence_type} onChange={(e) => set('licence_type', e.target.value)} disabled={!isSuperAdmin} />
          <Input label="Licensed state" value={form.licence_state} onChange={(e) => set('licence_state', e.target.value)} disabled={!isSuperAdmin} />
          <Input label="Valid until" type="date" value={form.licence_valid_until} onChange={(e) => set('licence_valid_until', e.target.value)} disabled={!isSuperAdmin} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Age verification" description="Legal drinking age varies from 18 to 25 across Indian states. Visitors must confirm age before seeing the catalogue." />
        <div className="grid grid-cols-1 gap-4 px-5 pb-5 sm:grid-cols-2">
          <Input label="Minimum age" type="number" min={18} max={25} value={form.minimum_age} onChange={(e) => set('minimum_age', Number(e.target.value) || 18)} disabled={!isSuperAdmin} />
          <Input label="Verification cookie (hours)" type="number" min={1} max={24} value={form.age_verification_hours} onChange={(e) => set('age_verification_hours', Number(e.target.value) || 1)} disabled={!isSuperAdmin} hint="How long a verified visitor stays verified on this device." />
        </div>
      </Card>

      <Card>
        <CardHeader title="Catalogue & display" description="Conservative defaults keep prices and stock hidden until you enable them." />
        <div className="space-y-4 px-5 pb-5">
          <Switch checked={form.catalogue_enabled} onChange={(v) => set('catalogue_enabled', v)} disabled={!isSuperAdmin} label="Catalogue enabled" description="When off, the public product catalogue is hidden." />
          <Switch checked={form.show_prices} onChange={(v) => set('show_prices', v)} disabled={!isSuperAdmin} label="Show prices" description="Display MRP or selling price on the website." />
          <Select label="Price basis" value={form.price_basis} onChange={(e) => set('price_basis', e.target.value as PriceBasis)} disabled={!isSuperAdmin || !form.show_prices} wrapperClassName="max-w-xs">
            <option value="mrp">MRP</option>
            <option value="selling_price">Selling price</option>
          </Select>
          <Switch checked={form.show_alcohol_percentage} onChange={(v) => set('show_alcohol_percentage', v)} disabled={!isSuperAdmin} label="Show alcohol percentage" />
          <Switch checked={form.show_branch_availability} onChange={(v) => set('show_branch_availability', v)} disabled={!isSuperAdmin} label="Show branch availability" description="Allow the website to indicate stock by branch when each branch also opts in." />
          <Switch checked={form.offers_enabled} onChange={(v) => set('offers_enabled', v)} disabled={!isSuperAdmin} label="Enable offers" description="Offers are informational only and never change prices. Disable unless your licence permits promotions." />
        </div>
      </Card>

      <Card>
        <CardHeader title="Hidden product types" description="Products of these types cannot be published on the website." />
        <div className="grid grid-cols-1 gap-2 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-4">
          {PRODUCT_TYPE_OPTIONS.map((type) => {
            const checked = form.hidden_product_types.includes(type)
            return (
              <Checkbox
                key={type}
                checked={checked}
                disabled={!isSuperAdmin}
                label={humanize(type)}
                onChange={(next) =>
                  set(
                    'hidden_product_types',
                    next
                      ? [...form.hidden_product_types, type as ProductType]
                      : form.hidden_product_types.filter((item) => item !== type),
                  )
                }
              />
            )
          })}
        </div>
      </Card>

      <Card>
        <CardHeader title="Health warning" description="Displayed prominently on the public website." />
        <div className="px-5 pb-5">
          <Textarea value={form.health_warning} onChange={(e) => set('health_warning', e.target.value)} disabled={!isSuperAdmin} className="min-h-[100px]" />
        </div>
      </Card>

      <Card>
        <CardHeader title="Prohibited promotional terms" description="Publishing is blocked if page or announcement text contains any of these terms." />
        <div className="space-y-3 px-5 pb-5">
          <div className="flex flex-wrap gap-2">
            {form.prohibited_terms.map((term) => (
              <span key={term} className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                {term}
                {isSuperAdmin && (
                  <button type="button" className="text-zinc-400 hover:text-red-600" aria-label={`Remove ${term}`} onClick={() => set('prohibited_terms', form.prohibited_terms.filter((t) => t !== term))}>
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
          {isSuperAdmin && (
            <div className="flex gap-2">
              <Input
                placeholder="Add term"
                value={termDraft}
                onChange={(e) => setTermDraft(e.target.value)}
                wrapperClassName="flex-1"
              />
              <Button
                variant="outline"
                onClick={() => {
                  const term = termDraft.trim().toLowerCase()
                  if (term.length < 2) return
                  if (!form.prohibited_terms.includes(term)) set('prohibited_terms', [...form.prohibited_terms, term])
                  setTermDraft('')
                }}
              >
                Add
              </Button>
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Dry days"
          description="Dates when alcohol sales are prohibited. Shown as notices on the website."
          action={
            isSuperAdmin && (
              <Button variant="ghost" size="sm" icon={<Plus className="size-3.5" />} onClick={() => set('dry_days', [...form.dry_days, { date: '', reason: '' }])}>
                Add
              </Button>
            )
          }
        />
        <div className="space-y-2 px-5 pb-5">
          {form.dry_days.length === 0 && <p className="text-sm text-zinc-500">No dry days configured.</p>}
          {form.dry_days.map((day: DryDay, index) => (
            <div key={index} className="flex flex-wrap items-end gap-2">
              <Input type="date" label={index === 0 ? 'Date' : undefined} value={day.date} disabled={!isSuperAdmin} onChange={(e) => set('dry_days', form.dry_days.map((item, i) => (i === index ? { ...item, date: e.target.value } : item)))} wrapperClassName="w-44" />
              <Input label={index === 0 ? 'Reason' : undefined} value={day.reason} disabled={!isSuperAdmin} onChange={(e) => set('dry_days', form.dry_days.map((item, i) => (i === index ? { ...item, reason: e.target.value } : item)))} wrapperClassName="min-w-[12rem] flex-1" />
              {isSuperAdmin && (
                <Button variant="ghost" size="icon" aria-label="Remove dry day" onClick={() => set('dry_days', form.dry_days.filter((_, i) => i !== index))}>
                  <Trash2 className="size-4" />
                </Button>
              )}
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader title="Restricted features" description="These capabilities require express authorisation under state excise rules and are not implemented in this application." />
        <div className="space-y-3 px-5 pb-5">
          {[
            { key: 'online_ordering', label: 'Online ordering' },
            { key: 'online_payment', label: 'Online payment' },
            { key: 'home_delivery', label: 'Home delivery' },
          ].map((feature) => (
            <div key={feature.key} className="flex items-start gap-3 rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 dark:border-zinc-800 dark:bg-white/[0.02]">
              <Lock className="mt-0.5 size-4 shrink-0 text-zinc-400" />
              <div>
                <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">{feature.label}</p>
                <p className="text-xs text-zinc-500">Always disabled. Enabling would require separate excise authorisation and a reviewed implementation.</p>
              </div>
              <Switch checked={false} onChange={() => undefined} disabled label="Off" />
            </div>
          ))}
        </div>
      </Card>

      {isSuperAdmin && (
        <div className="flex justify-end">
          <Button loading={saving} onClick={() => void save()}>
            Save compliance settings
          </Button>
        </div>
      )}
    </div>
  )
}
