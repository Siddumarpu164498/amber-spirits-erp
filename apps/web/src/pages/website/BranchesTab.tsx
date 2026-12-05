import { Building2, ExternalLink, MapPin, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Switch, Textarea } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { useAuth, useSession } from '@/context/AuthContext'
import { useAsk, useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { cn, formatDateTime } from '@/lib/format'
import { websiteService } from '@/services/website.service'
import type { OperatingHours } from '@/types'
import type { SpecialClosure, WebsiteBranch } from '@/types/website'
import { HoursCompare, HoursEditor } from './HoursEditor'
import { LocationPicker } from './LocationPicker'
import { normalizeHours, toNumber } from './helpers'

export function BranchesTab() {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const branchParam = useBranchParam()
  const canUpdate = can('website.update')
  const canPublish = canUpdate && session.isCompanyWide

  const list = useAsync(() => websiteService.listBranches(branchParam), [branchParam.branch_id])

  if (list.error && !list.data) {
    return (
      <Card>
        <ErrorState message={errorMessage(list.error)} onRetry={list.reload} />
      </Card>
    )
  }

  if (list.loading && !list.data) {
    return (
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {[0, 1].map((i) => (
          <Card key={i} className="space-y-4 p-6">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-40 w-full" />
          </Card>
        ))}
      </div>
    )
  }

  if (!list.data?.length) {
    return (
      <Card>
        <EmptyState icon={<Building2 />} title="No branches" description="No branches are available in your current scope." />
      </Card>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {list.data.map((branch) => (
        <BranchCard
          key={branch.id}
          branch={branch}
          canUpdate={canUpdate}
          canPublish={canPublish}
          isCompanyWide={session.isCompanyWide}
          onChanged={list.reload}
          onToast={toast}
          onConfirm={confirm}
        />
      ))}
    </div>
  )
}

function BranchCard({
  branch,
  canUpdate,
  canPublish,
  isCompanyWide,
  onChanged,
  onToast,
  onConfirm,
}: {
  branch: WebsiteBranch
  canUpdate: boolean
  canPublish: boolean
  isCompanyWide: boolean
  onChanged: () => Promise<void>
  onToast: ReturnType<typeof useToast>
  onConfirm: ReturnType<typeof useConfirm>
}) {
  const ask = useAsk()
  const [description, setDescription] = useState(branch.public_description ?? '')
  const [latitude, setLatitude] = useState(toNumber(branch.latitude))
  const [longitude, setLongitude] = useState(toNumber(branch.longitude))
  const [mapUrl, setMapUrl] = useState(branch.map_url ?? '')
  const [showAvailability, setShowAvailability] = useState(branch.show_availability)
  const [published, setPublished] = useState(branch.is_published)
  const [closures, setClosures] = useState<SpecialClosure[]>(branch.special_closures ?? [])
  const [hours, setHours] = useState<OperatingHours>(() => normalizeHours(branch.public_hours ?? branch.operating_hours))
  const [hoursNote, setHoursNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [hoursBusy, setHoursBusy] = useState(false)

  useEffect(() => {
    setDescription(branch.public_description ?? '')
    setLatitude(toNumber(branch.latitude))
    setLongitude(toNumber(branch.longitude))
    setMapUrl(branch.map_url ?? '')
    setShowAvailability(branch.show_availability)
    setPublished(branch.is_published)
    setClosures(branch.special_closures ?? [])
    setHours(normalizeHours(branch.public_hours ?? branch.operating_hours))
  }, [branch])

  const saveDetails = async () => {
    if (!canPublish) return
    if ((latitude === null) !== (longitude === null)) {
      onToast.error('Coordinates incomplete', 'Give both latitude and longitude, or clear both.')
      return
    }
    setSaving(true)
    try {
      await websiteService.updateBranch(branch.id, {
        is_published: published,
        public_description: description || null,
        latitude,
        longitude,
        map_url: mapUrl || null,
        show_availability: showAvailability,
        special_closures: closures.filter((item) => item.date),
      })
      onToast.success('Branch website details saved', branch.name)
      await onChanged()
    } catch (err) {
      onToast.error('Could not save branch', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const submitHours = async () => {
    if (!canUpdate) return
    setHoursBusy(true)
    try {
      const result = await websiteService.submitHours(branch.id, hours, hoursNote || null)
      onToast.success(result.outcome === 'pending' ? 'Timing change submitted for approval' : 'Website timings updated')
      setHoursNote('')
      await onChanged()
    } catch (err) {
      onToast.error('Could not submit timings', errorMessage(err))
    } finally {
      setHoursBusy(false)
    }
  }

  const approve = async () => {
    const ok = await onConfirm({
      title: `Approve timings for ${branch.name}?`,
      message: 'The requested hours will become the public website timings.',
      confirmLabel: 'Approve',
    })
    if (!ok) return
    try {
      await websiteService.approveHours(branch.id)
      onToast.success('Timings approved')
      await onChanged()
    } catch (err) {
      onToast.error('Could not approve', errorMessage(err))
    }
  }

  const reject = async () => {
    const reason = await ask({
      title: `Reject timings for ${branch.name}?`,
      message: 'The pending request will be discarded.',
      label: 'Reason (optional)',
      minLength: 0,
      confirmLabel: 'Reject',
      danger: true,
    })
    if (reason === null) return
    try {
      await websiteService.rejectHours(branch.id, reason || null)
      onToast.success('Timings rejected')
      await onChanged()
    } catch (err) {
      onToast.error('Could not reject', errorMessage(err))
    }
  }

  const pending = branch.pending_hours ? normalizeHours(branch.pending_hours) : null

  return (
    <article className={cn('surface overflow-hidden', branch.status !== 'active' && 'opacity-80')}>
      <div className="h-1.5 bg-gradient-to-r from-wine-600 via-wine-500 to-gold-400" />
      <div className="space-y-5 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-zinc-900 dark:text-white">{branch.name}</h3>
            <p className="mt-1 text-xs text-zinc-500">
              {branch.code} · {[branch.address_line, branch.city].filter(Boolean).join(', ')}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Badge tone={branch.status === 'active' ? 'success' : 'warning'} dot>
                {branch.status}
              </Badge>
              <Badge tone={published ? 'success' : 'neutral'}>{published ? 'Published' : 'Not on website'}</Badge>
            </div>
          </div>
          {canPublish && (
            <Switch checked={published} onChange={setPublished} label="Published" />
          )}
        </div>

        {pending && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-500/20 dark:bg-amber-500/10">
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-100">Pending timing approval</p>
            <p className="mt-1 text-xs text-amber-800/80 dark:text-amber-200/80">
              Requested by {branch.pending_requested_by_name ?? 'staff'}
              {branch.pending_requested_at ? ` · ${formatDateTime(branch.pending_requested_at)}` : ''}
              {branch.pending_note ? ` · “${branch.pending_note}”` : ''}
            </p>
            <div className="mt-3">
              <HoursCompare current={normalizeHours(branch.public_hours ?? branch.operating_hours)} pending={pending} />
            </div>
            {canPublish && (
              <div className="mt-3 flex gap-2">
                <Button size="sm" onClick={() => void approve()}>Approve</Button>
                <Button size="sm" variant="outline" onClick={() => void reject()}>Reject</Button>
              </div>
            )}
          </div>
        )}

        <Textarea
          label="Public description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          disabled={!canPublish}
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="Latitude"
            type="number"
            step="any"
            value={latitude ?? ''}
            onChange={(e) => setLatitude(e.target.value === '' ? null : Number(e.target.value))}
            disabled={!canPublish}
          />
          <Input
            label="Longitude"
            type="number"
            step="any"
            value={longitude ?? ''}
            onChange={(e) => setLongitude(e.target.value === '' ? null : Number(e.target.value))}
            disabled={!canPublish}
          />
        </div>

        <LocationPicker
          latitude={latitude}
          longitude={longitude}
          disabled={!canPublish}
          onChange={(lat, lng) => {
            setLatitude(Number(lat.toFixed(6)))
            setLongitude(Number(lng.toFixed(6)))
          }}
        />

        <Input
          label="Map URL"
          value={mapUrl}
          onChange={(e) => setMapUrl(e.target.value)}
          disabled={!canPublish}
          hint="https:// maps link or /path"
          trailing={
            mapUrl ? (
              <a href={mapUrl} target="_blank" rel="noreferrer" className="rounded-lg p-2 text-zinc-400 hover:text-wine-600" aria-label="Open map link">
                <ExternalLink className="size-4" />
              </a>
            ) : undefined
          }
        />

        <Switch
          checked={showAvailability}
          onChange={setShowAvailability}
          disabled={!canPublish}
          label="Show stock availability"
          description="When compliance also allows branch availability, show whether products are in stock at this branch."
        />

        <div>
          <div className="mb-3 flex items-center justify-between">
            <h4 className="text-sm font-semibold text-zinc-900 dark:text-white">Special closures</h4>
            {canPublish && (
              <Button
                variant="ghost"
                size="sm"
                icon={<Plus className="size-3.5" />}
                onClick={() => setClosures((items) => [...items, { date: '', reason: '' }])}
              >
                Add
              </Button>
            )}
          </div>
          <div className="space-y-2">
            {closures.length === 0 && <p className="text-sm text-zinc-500">No special closures.</p>}
            {closures.map((closure, index) => (
              <div key={index} className="flex flex-wrap items-end gap-2">
                <Input
                  label={index === 0 ? 'Date' : undefined}
                  type="date"
                  value={closure.date}
                  onChange={(e) => setClosures((items) => items.map((item, i) => (i === index ? { ...item, date: e.target.value } : item)))}
                  disabled={!canPublish}
                  wrapperClassName="w-40"
                />
                <Input
                  label={index === 0 ? 'Reason' : undefined}
                  value={closure.reason}
                  onChange={(e) => setClosures((items) => items.map((item, i) => (i === index ? { ...item, reason: e.target.value } : item)))}
                  disabled={!canPublish}
                  wrapperClassName="min-w-[12rem] flex-1"
                />
                {canPublish && (
                  <Button variant="ghost" size="icon" aria-label="Remove closure" onClick={() => setClosures((items) => items.filter((_, i) => i !== index))}>
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>

        {canPublish && (
          <Button loading={saving} onClick={() => void saveDetails()} icon={<MapPin className="size-4" />}>
            Save branch details
          </Button>
        )}

        <div className="border-t border-zinc-100 pt-5 dark:border-white/5">
          <HoursEditor hours={hours} onChange={setHours} disabled={!canUpdate} title="Website timings" />
          {!isCompanyWide && canUpdate && (
            <Textarea
              className="mt-3"
              label="Note for approval"
              value={hoursNote}
              onChange={(e) => setHoursNote(e.target.value)}
              hint="Company administrators will see this with your request."
            />
          )}
          {canUpdate && (
            <Button className="mt-3" loading={hoursBusy} onClick={() => void submitHours()}>
              {isCompanyWide ? 'Apply timings' : 'Submit timings for approval'}
            </Button>
          )}
        </div>
      </div>
    </article>
  )
}
