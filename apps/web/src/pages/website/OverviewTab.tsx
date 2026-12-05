import {
  Building2,
  Clock,
  Eye,
  ExternalLink,
  FileText,
  Globe,
  Mail,
  Megaphone,
  Package,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import { MiniStat, humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { formatDateTime, formatNumber, timeAgo } from '@/lib/format'
import { websiteService } from '@/services/website.service'
import { openExternal, pageStatusLabel, pageStatusTone } from './helpers'

export function OverviewTab({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const { data, loading, error, reload } = useAsync(() => websiteService.overview(), [])

  if (error && !data) {
    return (
      <Card>
        <ErrorState message={errorMessage(error)} onRetry={reload} />
      </Card>
    )
  }

  const counts = data?.counts

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" icon={<ExternalLink className="size-4" />} onClick={() => openExternal('/site')}>
          View website
        </Button>
        <Button variant="outline" icon={<Eye className="size-4" />} onClick={() => openExternal('/site?preview=1')}>
          Preview drafts
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <MiniStat label="Products live" value={formatNumber(counts?.products_published ?? 0)} icon={<Package />} tone="wine" loading={loading && !data} onClick={() => onNavigate('catalogue')} hint={`${counts?.products_active ?? 0} active`} />
        <MiniStat label="Branches live" value={formatNumber(counts?.branches_published ?? 0)} icon={<Building2 />} tone="gold" loading={loading && !data} onClick={() => onNavigate('branches')} hint={`${counts?.branches_active ?? 0} active`} />
        <MiniStat label="Pending timings" value={formatNumber(counts?.pending_hours ?? 0)} icon={<Clock />} tone="amber" loading={loading && !data} onClick={() => onNavigate('branches')} />
        <MiniStat label="New enquiries" value={formatNumber(counts?.new_enquiries ?? 0)} icon={<Mail />} tone="sky" loading={loading && !data} onClick={() => onNavigate('enquiries')} />
        <MiniStat label="Live banners" value={formatNumber(counts?.announcements_live ?? 0)} icon={<Megaphone />} tone="emerald" loading={loading && !data} onClick={() => onNavigate('announcements')} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Page publication" description="Draft → preview → publish workflow for each public page." />
          <div className="divide-y divide-zinc-100 px-2 pb-3 dark:divide-white/5">
            {loading && !data
              ? [0, 1, 2, 3].map((i) => <Skeleton key={i} className="mx-3 my-2 h-12" />)
              : data?.pages.map((page) => (
                  <button
                    key={page.page_key}
                    type="button"
                    onClick={() => onNavigate('pages')}
                    className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left transition hover:bg-zinc-50 dark:hover:bg-white/[0.03]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-zinc-900 dark:text-white">{page.label}</p>
                      <p className="text-xs text-zinc-500">
                        {page.published_at ? `Published ${timeAgo(page.published_at)}` : 'Not published yet'}
                        {page.version > 0 ? ` · v${page.version}` : ''}
                      </p>
                    </div>
                    <Badge tone={pageStatusTone(page.status, page.has_unpublished_changes)} dot>
                      {pageStatusLabel(page.status, page.has_unpublished_changes)}
                    </Badge>
                  </button>
                ))}
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Age verification (30 days)"
              description="Visitors who confirmed or refused the legal drinking age gate."
              action={
                <Button variant="ghost" size="sm" onClick={() => onNavigate('compliance')}>
                  Compliance
                </Button>
              }
            />
            <div className="grid grid-cols-2 gap-3 px-5 pb-5">
              <div className="rounded-2xl bg-emerald-50 p-4 dark:bg-emerald-500/10">
                <div className="mb-2 flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="size-4" />
                  <span className="text-xs font-medium uppercase">Verified</span>
                </div>
                {loading && !data ? <Skeleton className="h-7 w-12" /> : <p className="text-2xl font-bold text-zinc-900 dark:text-white">{formatNumber(counts?.age_verified_30d ?? 0)}</p>}
              </div>
              <div className="rounded-2xl bg-red-50 p-4 dark:bg-red-500/10">
                <div className="mb-2 flex items-center gap-2 text-red-700 dark:text-red-300">
                  <ShieldAlert className="size-4" />
                  <span className="text-xs font-medium uppercase">Refused</span>
                </div>
                {loading && !data ? <Skeleton className="h-7 w-12" /> : <p className="text-2xl font-bold text-zinc-900 dark:text-white">{formatNumber(counts?.age_refused_30d ?? 0)}</p>}
              </div>
            </div>
            {data?.compliance && (
              <p className="border-t border-zinc-100 px-5 py-3 text-xs text-zinc-500 dark:border-white/5">
                Minimum age {data.compliance.minimum_age} · cookie lasts {data.compliance.age_verification_hours}h · offers{' '}
                {data.compliance.offers_enabled ? 'enabled' : 'disabled'}
              </p>
            )}
          </Card>

          {(counts?.pending_hours ?? 0) > 0 && (
            <Card className="border border-amber-200 bg-amber-50/50 p-5 dark:border-amber-500/20 dark:bg-amber-500/5">
              <div className="flex items-start gap-3">
                <Clock className="mt-0.5 size-5 text-amber-600" />
                <div className="flex-1">
                  <p className="font-semibold text-zinc-900 dark:text-white">{counts?.pending_hours} timing change{counts?.pending_hours === 1 ? '' : 's'} awaiting approval</p>
                  <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">Branch staff submitted new website hours that need a company-wide administrator to approve.</p>
                  <Button className="mt-3" size="sm" onClick={() => onNavigate('branches')}>
                    Review timings
                  </Button>
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>

      <Card>
        <CardHeader
          title="Latest publications"
          description="Recent publish, unpublish and approval activity across the website."
          action={
            <Button variant="ghost" size="sm" icon={<FileText className="size-3.5" />} onClick={() => onNavigate('history')}>
              Full history
            </Button>
          }
        />
        <div className="overflow-x-auto px-2 pb-3">
          {loading && !data ? (
            <div className="space-y-2 px-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : !data?.recent.length ? (
            <EmptyState icon={<Globe />} title="No publications yet" description="Publish a page, product or banner to see activity here." />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-100 text-left text-xs text-zinc-500 dark:border-white/5">
                  <th className="px-3 py-2 font-medium">When</th>
                  <th className="px-3 py-2 font-medium">Item</th>
                  <th className="px-3 py-2 font-medium">Action</th>
                  <th className="px-3 py-2 font-medium">By</th>
                </tr>
              </thead>
              <tbody>
                {data.recent.map((entry) => (
                  <tr key={entry.id} className="border-b border-zinc-50 last:border-0 dark:border-white/[0.03]">
                    <td className="px-3 py-2.5 whitespace-nowrap text-zinc-500" title={formatDateTime(entry.created_at)}>
                      {timeAgo(entry.created_at)}
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-zinc-900 dark:text-white">{entry.entity_label ?? entry.entity_key}</p>
                      <p className="text-xs text-zinc-500">{humanize(entry.entity_type)}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge tone={toneFor(entry.action)}>{humanize(entry.action)}</Badge>
                      {entry.version != null && <span className="ml-2 text-xs text-zinc-400">v{entry.version}</span>}
                    </td>
                    <td className="px-3 py-2.5 text-zinc-600 dark:text-zinc-300">{entry.user_name ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </div>
  )
}
