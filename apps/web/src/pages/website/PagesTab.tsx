import { Eye, History, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { ImageUpload } from '@/components/data/ImageUpload'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox, Input, Switch, Textarea } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { cn, formatDateTime, timeAgo } from '@/lib/format'
import { catalogService } from '@/services/catalog.service'
import { websiteService } from '@/services/website.service'
import type {
  AboutContent,
  BrandingContent,
  ContactContent,
  ContentBlock,
  HomeContent,
  LegalPageContent,
  PageContentMap,
  PageHistoryEntry,
  PageKey,
  StoreInfoContent,
  WebsitePageDetail,
} from '@/types/website'
import { PAGE_ORDER, PAGE_PREVIEW_PATH, openExternal, pageStatusLabel, pageStatusTone } from './helpers'

function emptyBlock(): ContentBlock {
  return { title: '', body: '' }
}

export function PagesTab() {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const canEdit = can('website.update') && session.isCompanyWide

  const list = useAsync(() => websiteService.listContent(), [])
  const categories = useAsync(() => catalogService.categoryOptions(), [], true)

  const [selectedKey, setSelectedKey] = useState<PageKey>('branding')
  const [form, setForm] = useState<PageContentMap[PageKey] | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<PageHistoryEntry | null>(null)

  const current = useMemo(
    () => list.data?.find((page) => page.page_key === selectedKey) ?? null,
    [list.data, selectedKey],
  )

  useEffect(() => {
    if (current) {
      setForm(structuredClone(current.draft) as PageContentMap[PageKey])
      setDirty(false)
    }
  }, [current])

  const ordered = useMemo(() => {
    const byKey = new Map((list.data ?? []).map((page) => [page.page_key, page]))
    return PAGE_ORDER.map((key) => byKey.get(key)).filter(Boolean) as WebsitePageDetail[]
  }, [list.data])

  const patch = <T extends PageContentMap[PageKey]>(updater: (prev: T) => T) => {
    setForm((prev) => (prev ? updater(prev as T) : prev))
    setDirty(true)
  }

  const switchPage = async (key: PageKey) => {
    if (key === selectedKey) return
    if (dirty) {
      const ok = await confirm({
        title: 'Discard unsaved changes?',
        message: 'You have unsaved edits on this page. Switching will lose them.',
        confirmLabel: 'Discard',
        danger: true,
      })
      if (!ok) return
    }
    setSelectedKey(key)
  }

  const saveDraft = async () => {
    if (!form || !canEdit) return
    setSaving(true)
    try {
      const saved = await websiteService.saveDraft(selectedKey, form as never)
      toast.success('Draft saved', saved.label)
      setDirty(false)
      await list.reload()
    } catch (err) {
      toast.error('Could not save draft', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const publish = async () => {
    if (!canEdit) return
    if (dirty) {
      toast.warning('Save the draft first', 'Publish uses the saved draft, not unsaved form edits.')
      return
    }
    const ok = await confirm({
      title: `Publish ${current?.label ?? 'page'}?`,
      message: 'The current draft becomes visible on the public website immediately.',
      confirmLabel: 'Publish',
    })
    if (!ok) return
    try {
      await websiteService.publishPage(selectedKey)
      toast.success('Page published')
      await list.reload()
    } catch (err) {
      toast.error('Could not publish', errorMessage(err))
    }
  }

  const unpublish = async () => {
    if (!canEdit) return
    const ok = await confirm({
      title: `Unpublish ${current?.label ?? 'page'}?`,
      message: 'The page will no longer appear on the public website. The draft is kept.',
      confirmLabel: 'Unpublish',
      danger: true,
    })
    if (!ok) return
    try {
      await websiteService.unpublishPage(selectedKey)
      toast.success('Page unpublished')
      await list.reload()
    } catch (err) {
      toast.error('Could not unpublish', errorMessage(err))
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
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
      <Card className="h-fit overflow-hidden p-2">
        {list.loading && !list.data
          ? [0, 1, 2, 3].map((i) => <Skeleton key={i} className="m-2 h-12" />)
          : ordered.map((page) => (
              <button
                key={page.page_key}
                type="button"
                onClick={() => void switchPage(page.page_key)}
                className={cn(
                  'flex w-full flex-col gap-1 rounded-xl px-3 py-2.5 text-left transition',
                  selectedKey === page.page_key
                    ? 'bg-wine-50 text-wine-800 dark:bg-wine-500/10 dark:text-wine-200'
                    : 'hover:bg-zinc-50 dark:hover:bg-white/[0.03]',
                )}
              >
                <span className="text-sm font-medium">{page.label}</span>
                <Badge tone={pageStatusTone(page.status, page.has_unpublished_changes)} className="w-fit">
                  {pageStatusLabel(page.status, page.has_unpublished_changes)}
                </Badge>
              </button>
            ))}
      </Card>

      <Card className="overflow-hidden">
        {!current || !form ? (
          <div className="p-6">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="mt-4 h-64 w-full" />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-100 px-5 py-4 dark:border-white/5">
              <div>
                <h3 className="text-base font-semibold text-zinc-900 dark:text-white">{current.label}</h3>
                <p className="mt-0.5 text-xs text-zinc-500">
                  {current.draft_updated_at
                    ? `Draft updated ${timeAgo(current.draft_updated_at)}${current.draft_updated_by_name ? ` by ${current.draft_updated_by_name}` : ''}`
                    : 'No draft edits yet'}
                  {dirty ? ' · Unsaved local changes' : ''}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" icon={<History className="size-3.5" />} onClick={() => setHistoryOpen(true)}>
                  History
                </Button>
                <Button variant="outline" size="sm" icon={<Eye className="size-3.5" />} onClick={() => openExternal(PAGE_PREVIEW_PATH[selectedKey])}>
                  Preview
                </Button>
                {canEdit && (
                  <>
                    <Button variant="outline" size="sm" loading={saving} onClick={() => void saveDraft()} disabled={!dirty && !saving}>
                      Save draft
                    </Button>
                    {current.status === 'published' && (
                      <Button variant="outline" size="sm" onClick={() => void unpublish()}>
                        Unpublish
                      </Button>
                    )}
                    <Button size="sm" onClick={() => void publish()}>
                      Publish
                    </Button>
                  </>
                )}
              </div>
            </div>

            <div className="space-y-6 p-5">
              {selectedKey === 'branding' && (
                <BrandingForm value={form as BrandingContent} onChange={(next) => patch(() => next)} disabled={!canEdit} />
              )}
              {selectedKey === 'home' && (
                <HomeForm
                  value={form as HomeContent}
                  onChange={(next) => patch(() => next)}
                  disabled={!canEdit}
                  categories={categories.data ?? []}
                />
              )}
              {selectedKey === 'about' && (
                <AboutForm value={form as AboutContent} onChange={(next) => patch(() => next)} disabled={!canEdit} />
              )}
              {selectedKey === 'contact' && (
                <ContactForm value={form as ContactContent} onChange={(next) => patch(() => next)} disabled={!canEdit} />
              )}
              {selectedKey === 'store_info' && (
                <StoreInfoForm value={form as StoreInfoContent} onChange={(next) => patch(() => next)} disabled={!canEdit} />
              )}
              {(selectedKey === 'terms' || selectedKey === 'privacy' || selectedKey === 'legal') && (
                <LegalForm value={form as LegalPageContent} onChange={(next) => patch(() => next)} disabled={!canEdit} />
              )}
            </div>
          </>
        )}
      </Card>

      <PageHistoryDrawer
        open={historyOpen}
        pageKey={selectedKey}
        label={current?.label ?? 'Page'}
        canEdit={canEdit}
        onClose={() => setHistoryOpen(false)}
        onRestored={async () => {
          setHistoryOpen(false)
          setDirty(false)
          await list.reload()
        }}
        onViewSnapshot={setSnapshot}
      />

      <Modal
        open={!!snapshot}
        onClose={() => setSnapshot(null)}
        title={`Version ${snapshot?.version ?? ''} snapshot`}
        description={snapshot ? `${formatDateTime(snapshot.created_at)} · ${snapshot.user_name ?? 'Unknown'}` : undefined}
        size="lg"
      >
        <pre className="overflow-auto rounded-2xl bg-zinc-950 p-4 text-xs text-zinc-100">{JSON.stringify(snapshot?.snapshot ?? {}, null, 2)}</pre>
      </Modal>
    </div>
  )
}

function BrandingForm({
  value,
  onChange,
  disabled,
}: {
  value: BrandingContent
  onChange: (v: BrandingContent) => void
  disabled?: boolean
}) {
  const set = <K extends keyof BrandingContent>(key: K, val: BrandingContent[K]) => onChange({ ...value, [key]: val })
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Input label="Site name" value={value.site_name} onChange={(e) => set('site_name', e.target.value)} disabled={disabled} />
      <Input label="Tagline" value={value.tagline} onChange={(e) => set('tagline', e.target.value)} disabled={disabled} />
      <div className="sm:col-span-2">
        <p className="label mb-2">Logo</p>
        <ImageUpload
          value={value.logo_url || null}
          disabled={disabled}
          aspect="aspect-[3/1]"
          label="Upload logo"
          upload={async (file) => {
            const { url } = await websiteService.uploadImage(file)
            set('logo_url', url)
            return url
          }}
          onRemove={async () => set('logo_url', '')}
        />
      </div>
      <Textarea label="Footer text" value={value.footer_text} onChange={(e) => set('footer_text', e.target.value)} disabled={disabled} wrapperClassName="sm:col-span-2" />
      <Input label="Instagram URL" value={value.instagram_url} onChange={(e) => set('instagram_url', e.target.value)} disabled={disabled} hint="https:// link or /path" />
      <Input label="Facebook URL" value={value.facebook_url} onChange={(e) => set('facebook_url', e.target.value)} disabled={disabled} hint="https:// link or /path" />
    </div>
  )
}

function HomeForm({
  value,
  onChange,
  disabled,
  categories,
}: {
  value: HomeContent
  onChange: (v: HomeContent) => void
  disabled?: boolean
  categories: { id: string; name: string; is_active: boolean }[]
}) {
  const set = <K extends keyof HomeContent>(key: K, val: HomeContent[K]) => onChange({ ...value, [key]: val })
  const setHighlight = (index: number, patch: Partial<ContentBlock>) => {
    const highlights = value.highlights.map((item, i) => (i === index ? { ...item, ...patch } : item))
    set('highlights', highlights)
  }
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input label="Hero title" value={value.hero_title} onChange={(e) => set('hero_title', e.target.value)} disabled={disabled} />
        <Input label="Hero subtitle" value={value.hero_subtitle} onChange={(e) => set('hero_subtitle', e.target.value)} disabled={disabled} />
        <div className="sm:col-span-2">
          <p className="label mb-2">Hero image</p>
          <ImageUpload
            value={value.hero_image_url || null}
            disabled={disabled}
            aspect="aspect-[21/9]"
            label="Upload hero image"
            upload={async (file) => {
              const { url } = await websiteService.uploadImage(file)
              set('hero_image_url', url)
              return url
            }}
            onRemove={async () => set('hero_image_url', '')}
          />
        </div>
        <Input label="Intro title" value={value.intro_title} onChange={(e) => set('intro_title', e.target.value)} disabled={disabled} />
        <div className="sm:col-span-2">
          <Textarea label="Intro body" value={value.intro_body} onChange={(e) => set('intro_body', e.target.value)} disabled={disabled} />
        </div>
      </div>

      <div>
        <div className="mb-3 flex items-center justify-between">
          <h4 className="text-sm font-semibold text-zinc-900 dark:text-white">Highlights (up to 6)</h4>
          {!disabled && value.highlights.length < 6 && (
            <Button variant="ghost" size="sm" icon={<Plus className="size-3.5" />} onClick={() => set('highlights', [...value.highlights, emptyBlock()])}>
              Add highlight
            </Button>
          )}
        </div>
        <div className="space-y-3">
          {value.highlights.map((item, index) => (
            <div key={index} className="grid grid-cols-1 gap-3 rounded-2xl border border-zinc-200 p-4 sm:grid-cols-[1fr_auto] dark:border-zinc-800">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input label="Title" value={item.title} onChange={(e) => setHighlight(index, { title: e.target.value })} disabled={disabled} />
                <Textarea label="Body" value={item.body} onChange={(e) => setHighlight(index, { body: e.target.value })} disabled={disabled} />
              </div>
              {!disabled && (
                <Button variant="ghost" size="icon" aria-label="Remove highlight" onClick={() => set('highlights', value.highlights.filter((_, i) => i !== index))}>
                  <Trash2 className="size-4" />
                </Button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div>
        <h4 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-white">Featured categories</h4>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {categories.map((category) => {
            const checked = value.featured_category_ids.includes(category.id)
            return (
              <Checkbox
                key={category.id}
                checked={checked}
                disabled={disabled || (!checked && value.featured_category_ids.length >= 8)}
                label={`${category.name}${category.is_active ? '' : ' (inactive)'}`}
                onChange={(next) =>
                  set(
                    'featured_category_ids',
                    next
                      ? [...value.featured_category_ids, category.id].slice(0, 8)
                      : value.featured_category_ids.filter((id) => id !== category.id),
                  )
                }
              />
            )
          })}
        </div>
      </div>

      <Switch
        checked={value.show_featured_products}
        onChange={(checked) => set('show_featured_products', checked)}
        label="Show featured products"
        description="Display products marked as featured on the homepage."
        disabled={disabled}
      />
    </div>
  )
}

function AboutForm({ value, onChange, disabled }: { value: AboutContent; onChange: (v: AboutContent) => void; disabled?: boolean }) {
  const set = <K extends keyof AboutContent>(key: K, val: AboutContent[K]) => onChange({ ...value, [key]: val })
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4">
        <Input label="Title" value={value.title} onChange={(e) => set('title', e.target.value)} disabled={disabled} />
        <Textarea label="Body" value={value.body} onChange={(e) => set('body', e.target.value)} disabled={disabled} className="min-h-[160px]" hint="Separate paragraphs with a blank line." />
        <div>
          <p className="label mb-2">Image</p>
          <ImageUpload
            value={value.image_url || null}
            disabled={disabled}
            aspect="aspect-video"
            upload={async (file) => {
              const { url } = await websiteService.uploadImage(file)
              set('image_url', url)
              return url
            }}
            onRemove={async () => set('image_url', '')}
          />
        </div>
      </div>
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h4 className="text-sm font-semibold text-zinc-900 dark:text-white">Values (up to 6)</h4>
          {!disabled && value.values.length < 6 && (
            <Button variant="ghost" size="sm" icon={<Plus className="size-3.5" />} onClick={() => set('values', [...value.values, emptyBlock()])}>
              Add value
            </Button>
          )}
        </div>
        <div className="space-y-3">
          {value.values.map((item, index) => (
            <div key={index} className="grid grid-cols-1 gap-3 rounded-2xl border border-zinc-200 p-4 dark:border-zinc-800">
              <div className="flex items-start justify-between gap-2">
                <Input label="Title" value={item.title} onChange={(e) => set('values', value.values.map((v, i) => (i === index ? { ...v, title: e.target.value } : v)))} disabled={disabled} wrapperClassName="flex-1" />
                {!disabled && (
                  <Button variant="ghost" size="icon" aria-label="Remove value" onClick={() => set('values', value.values.filter((_, i) => i !== index))}>
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
              <Textarea label="Body" value={item.body} onChange={(e) => set('values', value.values.map((v, i) => (i === index ? { ...v, body: e.target.value } : v)))} disabled={disabled} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function ContactForm({ value, onChange, disabled }: { value: ContactContent; onChange: (v: ContactContent) => void; disabled?: boolean }) {
  const set = <K extends keyof ContactContent>(key: K, val: ContactContent[K]) => onChange({ ...value, [key]: val })
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Input label="Title" value={value.title} onChange={(e) => set('title', e.target.value)} disabled={disabled} wrapperClassName="sm:col-span-2" />
      <Textarea label="Intro" value={value.intro} onChange={(e) => set('intro', e.target.value)} disabled={disabled} wrapperClassName="sm:col-span-2" />
      <Input label="Phone" value={value.phone} onChange={(e) => set('phone', e.target.value)} disabled={disabled} />
      <Input label="Email" type="email" value={value.email} onChange={(e) => set('email', e.target.value)} disabled={disabled} />
      <Textarea label="Address" value={value.address} onChange={(e) => set('address', e.target.value)} disabled={disabled} wrapperClassName="sm:col-span-2" />
      <Input label="Map URL" value={value.map_url} onChange={(e) => set('map_url', e.target.value)} disabled={disabled} wrapperClassName="sm:col-span-2" hint="https:// maps link or /path" />
      <div className="sm:col-span-2">
        <Switch checked={value.enquiry_form_enabled} onChange={(checked) => set('enquiry_form_enabled', checked)} label="Enable enquiry form" description="Visitors can send contact messages from the website." disabled={disabled} />
      </div>
    </div>
  )
}

function StoreInfoForm({ value, onChange, disabled }: { value: StoreInfoContent; onChange: (v: StoreInfoContent) => void; disabled?: boolean }) {
  return (
    <div className="space-y-4">
      <Input label="Title" value={value.title} onChange={(e) => onChange({ ...value, title: e.target.value })} disabled={disabled} />
      <Textarea label="Body" value={value.body} onChange={(e) => onChange({ ...value, body: e.target.value })} disabled={disabled} className="min-h-[220px]" hint="Plain text. Separate paragraphs with a blank line." />
    </div>
  )
}

function LegalForm({ value, onChange, disabled }: { value: LegalPageContent; onChange: (v: LegalPageContent) => void; disabled?: boolean }) {
  return (
    <div className="space-y-4">
      <Input label="Title" value={value.title} onChange={(e) => onChange({ ...value, title: e.target.value })} disabled={disabled} />
      <Input label="Effective date" type="date" value={value.effective_date} onChange={(e) => onChange({ ...value, effective_date: e.target.value })} disabled={disabled} />
      <Textarea label="Body" value={value.body} onChange={(e) => onChange({ ...value, body: e.target.value })} disabled={disabled} className="min-h-[260px]" hint="Plain text. Separate paragraphs with a blank line." />
    </div>
  )
}

function PageHistoryDrawer({
  open,
  pageKey,
  label,
  canEdit,
  onClose,
  onRestored,
  onViewSnapshot,
}: {
  open: boolean
  pageKey: PageKey
  label: string
  canEdit: boolean
  onClose: () => void
  onRestored: () => Promise<void>
  onViewSnapshot: (entry: PageHistoryEntry) => void
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const history = useAsync(() => websiteService.pageHistory(pageKey), [pageKey], open)

  const restore = async (entry: PageHistoryEntry) => {
    if (!entry.snapshot) return
    const ok = await confirm({
      title: 'Restore this version to draft?',
      message: `Version ${entry.version ?? '—'} will replace the current draft. You still need to publish it for the live site.`,
      confirmLabel: 'Restore to draft',
    })
    if (!ok) return
    try {
      await websiteService.restorePage(pageKey, entry.id)
      toast.success('Draft restored from history')
      await onRestored()
    } catch (err) {
      toast.error('Could not restore', errorMessage(err))
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={`${label} history`} description="Published snapshots and restore points for this page." size="lg">
      {history.error ? (
        <ErrorState message={errorMessage(history.error)} onRetry={history.reload} />
      ) : history.loading && !history.data ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : !history.data?.length ? (
        <EmptyState icon={<History />} title="No history yet" description="Publish this page to create the first snapshot." />
      ) : (
        <div className="space-y-2">
          {history.data.map((entry) => (
            <div key={entry.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 px-4 py-3 dark:border-zinc-800">
              <div>
                <p className="text-sm font-medium text-zinc-900 dark:text-white">
                  {entry.action} {entry.version != null ? `· v${entry.version}` : ''}
                </p>
                <p className="text-xs text-zinc-500">
                  {formatDateTime(entry.created_at)} · {entry.user_name ?? 'Unknown'}
                </p>
              </div>
              <div className="flex gap-2">
                {entry.snapshot != null && (
                  <Button variant="outline" size="sm" onClick={() => onViewSnapshot(entry)}>
                    View
                  </Button>
                )}
                {canEdit && entry.snapshot != null && (
                  <Button size="sm" onClick={() => void restore(entry)}>
                    Restore
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}
