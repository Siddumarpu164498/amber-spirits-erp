import { Building2, Save, SlidersHorizontal } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Input, Switch, Textarea } from '@/components/ui/Field'
import { ErrorState, Skeleton } from '@/components/ui/Feedback'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError, errorMessage } from '@/lib/api'
import {
  settingsService,
  type BusinessRules,
  type CompanyProfile,
} from '@/services/settings.service'

export function BusinessSettingsTab() {
  const { can } = useAuth()
  const toast = useToast()
  const canEdit = can('settings.update')
  const { data, loading, error, reload } = useAsync(() => settingsService.getBusiness(), [])

  const [rules, setRules] = useState<BusinessRules | null>(null)
  const [company, setCompany] = useState<CompanyProfile | null>(null)
  const [ruleErrors, setRuleErrors] = useState<Record<string, string>>({})
  const [companyErrors, setCompanyErrors] = useState<Record<string, string>>({})
  const [savingRules, setSavingRules] = useState(false)
  const [savingCompany, setSavingCompany] = useState(false)

  useEffect(() => {
    if (!data) return
    setRules({ ...data.rules })
    setCompany({ ...data.company })
  }, [data])

  const saveRules = async (event: FormEvent) => {
    event.preventDefault()
    if (!rules || !canEdit) return
    setRuleErrors({})
    setSavingRules(true)
    try {
      const saved = await settingsService.updateRules({
        ...rules,
        receipt_footer: rules.receipt_footer?.trim() || null,
        sale_void_window_hours: rules.sale_void_window_hours || null,
        return_window_days: rules.return_window_days || null,
      })
      setRules(saved)
      toast.success('Business rules saved')
    } catch (err) {
      if (err instanceof ApiError) setRuleErrors(err.fields)
      toast.error('Could not save business rules', errorMessage(err))
    } finally {
      setSavingRules(false)
    }
  }

  const saveCompany = async (event: FormEvent) => {
    event.preventDefault()
    if (!company || !canEdit) return
    setCompanyErrors({})
    setSavingCompany(true)
    try {
      const payload: CompanyProfile = {
        name: company.name?.trim() || null,
        legal_name: company.legal_name?.trim() || null,
        gstin: company.gstin?.trim()?.toUpperCase() || null,
        address: company.address?.trim() || null,
        phone: company.phone?.trim() || null,
        email: company.email?.trim() || null,
      }
      const saved = await settingsService.updateCompany(payload)
      setCompany(saved)
      toast.success('Company profile saved')
    } catch (err) {
      if (err instanceof ApiError) setCompanyErrors(err.fields)
      toast.error('Could not save company profile', errorMessage(err))
    } finally {
      setSavingCompany(false)
    }
  }

  if (error && !data) {
    return (
      <Card>
        <ErrorState message={errorMessage(error)} onRetry={reload} />
      </Card>
    )
  }

  if (loading && !rules) {
    return (
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {[0, 1].map((i) => (
          <Card key={i} className="space-y-4 p-6">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-24 w-full" />
          </Card>
        ))}
      </div>
    )
  }

  if (!rules || !company) return null

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader
          title="Business rules"
          description="Discount limits, void/return windows and POS receipt footer."
          action={<SlidersHorizontal className="size-5 text-zinc-400" />}
        />
        <form onSubmit={saveRules} className="space-y-4 p-5 sm:p-6">
          <Input
            label="Maximum discount (%)"
            type="number"
            min={0}
            max={100}
            step={0.01}
            value={rules.max_discount_percent}
            onChange={(e) => setRules({ ...rules, max_discount_percent: Number(e.target.value) })}
            error={ruleErrors.max_discount_percent}
            disabled={!canEdit}
            hint="0 disables discounts at the till."
          />
          <Input
            label="Sale void window (hours)"
            type="number"
            min={1}
            max={8760}
            value={rules.sale_void_window_hours ?? ''}
            onChange={(e) =>
              setRules({
                ...rules,
                sale_void_window_hours: e.target.value === '' ? null : Number(e.target.value),
              })
            }
            error={ruleErrors.sale_void_window_hours}
            disabled={!canEdit}
            hint="Leave blank for no time limit."
          />
          <Input
            label="Return window (days)"
            type="number"
            min={1}
            max={3650}
            value={rules.return_window_days ?? ''}
            onChange={(e) =>
              setRules({
                ...rules,
                return_window_days: e.target.value === '' ? null : Number(e.target.value),
              })
            }
            error={ruleErrors.return_window_days}
            disabled={!canEdit}
            hint="Leave blank for no time limit."
          />
          <Switch
            checked={rules.notify_new_sales}
            onChange={(checked) => setRules({ ...rules, notify_new_sales: checked })}
            label="Notify on new sales"
            description="Send in-app alerts when sales are recorded."
            disabled={!canEdit}
          />
          <Textarea
            label="Receipt footer"
            value={rules.receipt_footer ?? ''}
            onChange={(e) => setRules({ ...rules, receipt_footer: e.target.value })}
            error={ruleErrors.receipt_footer}
            disabled={!canEdit}
            maxLength={500}
            hint="Printed at the bottom of receipts (max 500 characters)."
          />
          {canEdit && (
            <div className="flex justify-end pt-2">
              <Button type="submit" icon={<Save className="size-4" />} loading={savingRules}>
                Save rules
              </Button>
            </div>
          )}
        </form>
      </Card>

      <Card>
        <CardHeader
          title="Company profile"
          description="Legal name, GSTIN and contact details used on documents."
          action={<Building2 className="size-5 text-zinc-400" />}
        />
        <form onSubmit={saveCompany} className="space-y-4 p-5 sm:p-6">
          <Input
            label="Trading name"
            value={company.name ?? ''}
            onChange={(e) => setCompany({ ...company, name: e.target.value })}
            error={companyErrors.name}
            disabled={!canEdit}
            maxLength={150}
          />
          <Input
            label="Legal name"
            value={company.legal_name ?? ''}
            onChange={(e) => setCompany({ ...company, legal_name: e.target.value })}
            error={companyErrors.legal_name}
            disabled={!canEdit}
            maxLength={200}
          />
          <Input
            label="GSTIN"
            value={company.gstin ?? ''}
            onChange={(e) => setCompany({ ...company, gstin: e.target.value.toUpperCase() })}
            error={companyErrors.gstin}
            disabled={!canEdit}
            maxLength={20}
          />
          <Textarea
            label="Address"
            value={company.address ?? ''}
            onChange={(e) => setCompany({ ...company, address: e.target.value })}
            error={companyErrors.address}
            disabled={!canEdit}
            maxLength={400}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Phone"
              value={company.phone ?? ''}
              onChange={(e) => setCompany({ ...company, phone: e.target.value })}
              error={companyErrors.phone}
              disabled={!canEdit}
              maxLength={30}
            />
            <Input
              label="Email"
              type="email"
              value={company.email ?? ''}
              onChange={(e) => setCompany({ ...company, email: e.target.value })}
              error={companyErrors.email}
              disabled={!canEdit}
              maxLength={254}
            />
          </div>
          {canEdit && (
            <div className="flex justify-end pt-2">
              <Button type="submit" icon={<Save className="size-4" />} loading={savingCompany}>
                Save profile
              </Button>
            </div>
          )}
        </form>
      </Card>
    </div>
  )
}
