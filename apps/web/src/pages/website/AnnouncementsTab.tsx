import { Megaphone, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { ImageUpload } from '@/components/data/ImageUpload'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError, errorMessage } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { websiteService } from '@/services/website.service'
import type { Announcement, AnnouncementInput, AnnouncementKind, AnnouncementStatus } from '@/types/website'

const KIND_ORDER: AnnouncementKind[] = ['banner', 'announcement', 'offer']

const emptyForm = (): AnnouncementInput => ({
  kind: 'announcement',
  title: '',
  body: '',
  image_url: '',
  link_url: '',
  branch_id: '',
  starts_on: '',
  ends_on: '',
  sort_order: 0,
})

export function AnnouncementsTab() {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const canCreate = can('website.create') && session.isCompanyWide
  const canUpdate = can('website.update') && session.isCompanyWide
  const canDelete = can('website.delete') && session.isCompanyWide

  const [kind, setKind] = useState<AnnouncementKind | ''>('')
  const [status, setStatus] = useState<AnnouncementStatus | ''>('')
  const compliance = useAsync(() => websiteService.getCompliance(), [])
  const list = useAsync(
    () => websiteService.listAnnouncements({ kind: kind || undefined, status: status || undefined }),
    [kind, status],
  )
  const branches = useAsync(() => websiteService.listBranches(), [])

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Announcement | null>(null)
  const [form, setForm] = useState<AnnouncementInput>(emptyForm)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  const offersDisabled = compliance.data ? !compliance.data.offers_enabled : false

  const grouped = useMemo(() => {
    const items = list.data ?? []
    return KIND_ORDER.map((k) => ({ kind: k, items: items.filter((item) => item.kind === k) })).filter(
      (group) => group.items.length > 0 || (!kind && !status),
    )
  }, [list.data, kind, status])

  const openCreate = () => {
    setEditing(null)
    setForm(emptyForm())
    setErrors({})
    setModalOpen(true)
  }

  const openEdit = (item: Announcement) => {
    setEditing(item)
    setForm({
      kind: item.kind,
      title: item.title,
      body: item.body ?? '',
      image_url: item.image_url ?? '',
      link_url: item.link_url ?? '',
      branch_id: item.branch_id ?? '',
      starts_on: item.starts_on ?? '',
      ends_on: item.ends_on ?? '',
      sort_order: item.sort_order,
    })
    setErrors({})
    setModalOpen(true)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setErrors({})
    const payload: AnnouncementInput = {
      ...form,
      body: form.body || null,
      image_url: form.image_url || null,
      link_url: form.link_url || null,
      branch_id: form.branch_id || null,
      starts_on: form.starts_on || null,
      ends_on: form.ends_on || null,
      sort_order: Number(form.sort_order) || 0,
    }
    try {
      if (editing) {
        const saved = await websiteService.updateAnnouncement(editing.id, payload)
        toast.success(saved.status === 'draft' && editing.status === 'published' ? 'Saved as draft — republish to go live' : 'Announcement updated')
      } else {
        await websiteService.createAnnouncement(payload)
        toast.success('Announcement created')
      }
      setModalOpen(false)
      await list.reload()
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setErrors(err.fields)
      toast.error('Could not save', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const publish = async (item: Announcement) => {
    if (item.kind === 'offer' && offersDisabled) {
      toast.warning('Offers are disabled', 'Enable offers in Compliance & licence only if your licence permits promotions. Offers are informational and never change prices.')
      return
    }
    const ok = await confirm({
      title: `Publish “${item.title}”?`,
      message: item.kind === 'offer' ? 'This offer will appear on the website. Offers are informational only and never change product prices.' : 'This item will appear on the public website.',
      confirmLabel: 'Publish',
    })
    if (!ok) return
    try {
      await websiteService.publishAnnouncement(item.id)
      toast.success('Published')
      await list.reload()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'OFFERS_DISABLED') {
        toast.error('Offers disabled', err.message)
      } else {
        toast.error('Could not publish', errorMessage(err))
      }
    }
  }

  const unpublish = async (item: Announcement) => {
    const ok = await confirm({
      title: `Unpublish “${item.title}”?`,
      message: 'It will be removed from the live website.',
      confirmLabel: 'Unpublish',
      danger: true,
    })
    if (!ok) return
    try {
      await websiteService.unpublishAnnouncement(item.id)
      toast.success('Unpublished')
      await list.reload()
    } catch (err) {
      toast.error('Could not unpublish', errorMessage(err))
    }
  }

  const remove = async (item: Announcement) => {
    const ok = await confirm({
      title: `Delete “${item.title}”?`,
      message: 'This permanently removes the banner, announcement or offer.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await websiteService.deleteAnnouncement(item.id)
      toast.success('Deleted')
      await list.reload()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  if (list.error && !list.data) {
    return (
      <Card>
        <ErrorState message={errorMessage(list.error)} onRetry={list.reload} />
      </Card>
    )
  }

  return (
    <div className="space-y-5">
      {offersDisabled && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
          <strong>Offers are disabled</strong> in compliance settings. You can still draft offers, but publishing them is blocked until a Super Admin enables offers (only if your licence permits). Offers are informational only and never change prices.
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Select label="Kind" value={kind} onChange={(e) => setKind(e.target.value as AnnouncementKind | '')} wrapperClassName="sm:w-44">
          <option value="">All kinds</option>
          <option value="banner">Banner</option>
          <option value="announcement">Announcement</option>
          <option value="offer">Offer</option>
        </Select>
        <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value as AnnouncementStatus | '')} wrapperClassName="sm:w-44">
          <option value="">All statuses</option>
          <option value="draft">Draft</option>
          <option value="published">Published</option>
          <option value="unpublished">Unpublished</option>
        </Select>
        <div className="flex-1" />
        {canCreate && (
          <Button icon={<Plus className="size-4" />} onClick={openCreate}>
            Create
          </Button>
        )}
      </div>

      {list.loading && !list.data ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
      ) : !list.data?.length ? (
        <Card>
          <EmptyState
            icon={<Megaphone />}
            title="No banners or announcements"
            description="Create a homepage banner, store announcement or informational offer."
            action={canCreate && <Button icon={<Plus className="size-4" />} onClick={openCreate}>Create</Button>}
          />
        </Card>
      ) : (
        grouped.map((group) => (
          <Card key={group.kind}>
            <CardHeader title={humanize(group.kind)} description={group.kind === 'offer' ? 'Informational only — never changes prices.' : undefined} />
            <div className="divide-y divide-zinc-100 px-2 pb-2 dark:divide-white/5">
              {group.items.length === 0 ? (
                <p className="px-3 py-6 text-sm text-zinc-500">No {group.kind}s match the filters.</p>
              ) : (
                group.items.map((item) => (
                  <div key={item.id} className="flex flex-col gap-3 px-3 py-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 gap-3">
                      {item.image_url ? (
                        <img src={item.image_url} alt="" className="size-16 shrink-0 rounded-xl object-cover" />
                      ) : (
                        <span className="flex size-16 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
                          <Megaphone className="size-5" />
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="truncate font-semibold text-zinc-900 dark:text-white">{item.title}</h4>
                          <Badge tone={toneFor(item.status)} dot>
                            {item.status}
                          </Badge>
                        </div>
                        {item.body && <p className="mt-1 line-clamp-2 text-sm text-zinc-500">{item.body}</p>}
                        <p className="mt-1 text-xs text-zinc-400">
                          {[item.branch_name, item.starts_on || item.ends_on ? `${item.starts_on ? formatDate(item.starts_on) : '…'} → ${item.ends_on ? formatDate(item.ends_on) : '…'}` : null, `sort ${item.sort_order}`]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {canUpdate && (
                        <Button variant="outline" size="sm" onClick={() => openEdit(item)}>
                          Edit
                        </Button>
                      )}
                      {canUpdate && item.status !== 'published' && (
                        <Button size="sm" onClick={() => void publish(item)} disabled={item.kind === 'offer' && offersDisabled}>
                          Publish
                        </Button>
                      )}
                      {canUpdate && item.status === 'published' && (
                        <Button variant="outline" size="sm" onClick={() => void unpublish(item)}>
                          Unpublish
                        </Button>
                      )}
                      {canDelete && (
                        <Button variant="ghost" size="sm" icon={<Trash2 className="size-3.5" />} onClick={() => void remove(item)} aria-label="Delete">
                          Delete
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        ))
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        locked={saving}
        size="lg"
        title={editing ? 'Edit announcement' : 'Create announcement'}
        description="Editing a published item returns it to draft — you must republish for it to go live."
        footer={
          <>
            <Button variant="outline" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="announcement-form" loading={saving}>
              {editing ? 'Save' : 'Create'}
            </Button>
          </>
        }
      >
        <form id="announcement-form" onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select label="Kind" value={form.kind} onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value as AnnouncementKind }))} error={errors.kind}>
            <option value="banner">Banner</option>
            <option value="announcement">Announcement</option>
            <option value="offer">Offer</option>
          </Select>
          <Input label="Sort order" type="number" min={0} max={1000} value={form.sort_order ?? 0} onChange={(e) => setForm((f) => ({ ...f, sort_order: Number(e.target.value) }))} error={errors.sort_order} />
          <Input label="Title" required value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} error={errors.title} wrapperClassName="sm:col-span-2" />
          <Textarea label="Body" value={form.body ?? ''} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} error={errors.body} wrapperClassName="sm:col-span-2" />
          <div className="sm:col-span-2">
            <p className="label mb-2">Image</p>
            <ImageUpload
              value={form.image_url || null}
              aspect="aspect-[21/9]"
              upload={async (file) => {
                const { url } = await websiteService.uploadImage(file)
                setForm((f) => ({ ...f, image_url: url }))
                return url
              }}
              onRemove={async () => setForm((f) => ({ ...f, image_url: '' }))}
            />
            {errors.image_url && <p className="mt-1.5 text-xs text-red-600">{errors.image_url}</p>}
          </div>
          <Input label="Link URL" value={form.link_url ?? ''} onChange={(e) => setForm((f) => ({ ...f, link_url: e.target.value }))} error={errors.link_url} hint="https:// link or /path" />
          <Select label="Branch (optional)" value={form.branch_id ?? ''} onChange={(e) => setForm((f) => ({ ...f, branch_id: e.target.value }))} error={errors.branch_id}>
            <option value="">All branches</option>
            {branches.data?.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </Select>
          <Input label="Starts on" type="date" value={form.starts_on ?? ''} onChange={(e) => setForm((f) => ({ ...f, starts_on: e.target.value }))} error={errors.starts_on} />
          <Input label="Ends on" type="date" value={form.ends_on ?? ''} onChange={(e) => setForm((f) => ({ ...f, ends_on: e.target.value }))} error={errors.ends_on} />
        </form>
      </Modal>
    </div>
  )
}
