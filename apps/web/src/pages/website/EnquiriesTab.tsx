import { Mail, Search } from 'lucide-react'
import { useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { toneFor, humanize } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useDebounce } from '@/hooks/useDebounce'
import { useBranchParam } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { websiteService } from '@/services/website.service'
import type { EnquiryStatus, WebsiteEnquiry } from '@/types/website'

export function EnquiriesTab() {
  const { can } = useAuth()
  const toast = useToast()
  const canUpdate = can('website.update')
  const branch = useBranchParam()

  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<EnquiryStatus | ''>('')
  const [page, setPage] = useState(1)
  const [viewing, setViewing] = useState<WebsiteEnquiry | null>(null)
  const debounced = useDebounce(search.trim())

  const list = useAsync(
    () =>
      websiteService.listEnquiries({
        search: debounced || undefined,
        status: status || undefined,
        page,
        pageSize: 20,
        ...branch,
      }),
    [debounced, status, page, branch.branch_id],
  )

  const setStatusFor = async (enquiry: WebsiteEnquiry, next: EnquiryStatus) => {
    try {
      await websiteService.updateEnquiry(enquiry.id, next)
      toast.success(`Marked as ${humanize(next)}`)
      if (viewing?.id === enquiry.id) setViewing({ ...enquiry, status: next })
      await list.reload()
    } catch (err) {
      toast.error('Could not update enquiry', errorMessage(err))
    }
  }

  const columns: Column<WebsiteEnquiry>[] = [
    {
      key: 'from',
      header: 'From',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.name}</p>
          <p className="text-xs text-zinc-500">{[row.email, row.phone].filter(Boolean).join(' · ') || '—'}</p>
        </div>
      ),
    },
    {
      key: 'subject',
      header: 'Subject',
      render: (row) => (
        <div className="max-w-xs">
          <p className="truncate font-medium text-zinc-800 dark:text-zinc-100">{row.subject || 'No subject'}</p>
          <p className="truncate text-xs text-zinc-500">{row.message}</p>
        </div>
      ),
    },
    { key: 'branch', header: 'Branch', hideOnMobile: true, render: (row) => row.branch_name ?? '—' },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <Badge tone={toneFor(row.status)} dot>
          {humanize(row.status)}
        </Badge>
      ),
    },
    {
      key: 'when',
      header: 'Received',
      hideOnMobile: true,
      render: (row) => <span className="whitespace-nowrap text-zinc-500">{formatDateTime(row.created_at)}</span>,
    },
    {
      key: 'actions',
      header: '',
      render: (row) => (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setViewing(row)}>
            View
          </Button>
          {canUpdate && row.status !== 'in_progress' && (
            <Button size="sm" variant="ghost" onClick={() => void setStatusFor(row, 'in_progress')}>
              In progress
            </Button>
          )}
          {canUpdate && row.status !== 'closed' && (
            <Button size="sm" variant="ghost" onClick={() => void setStatusFor(row, 'closed')}>
              Close
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row">
        <Input
          icon={<Search />}
          placeholder="Search name, email or message"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value)
            setPage(1)
          }}
          wrapperClassName="flex-1"
        />
        <Select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as EnquiryStatus | '')
            setPage(1)
          }}
          wrapperClassName="sm:w-48"
          aria-label="Status"
        >
          <option value="">All statuses</option>
          <option value="new">New</option>
          <option value="in_progress">In progress</option>
          <option value="closed">Closed</option>
        </Select>
      </div>

      <Card className="overflow-hidden">
        <DataTable
          columns={columns}
          rows={list.data?.data}
          rowKey={(row) => row.id}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          empty={{ icon: <Mail />, title: 'No enquiries', description: 'Contact form messages from the website appear here.' }}
          pagination={{
            page,
            pageSize: 20,
            total: list.data?.pagination.total ?? 0,
            onChange: setPage,
          }}
        />
      </Card>

      <Modal
        open={!!viewing}
        onClose={() => setViewing(null)}
        title={viewing?.subject || 'Enquiry'}
        description={viewing ? `${viewing.name} · ${formatDateTime(viewing.created_at)}` : undefined}
        size="lg"
        footer={
          viewing && canUpdate ? (
            <div className="flex flex-wrap gap-2">
              <Select
                value={viewing.status}
                onChange={(e) => void setStatusFor(viewing, e.target.value as EnquiryStatus)}
                aria-label="Set status"
                wrapperClassName="w-44"
              >
                <option value="new">New</option>
                <option value="in_progress">In progress</option>
                <option value="closed">Closed</option>
              </Select>
            </div>
          ) : undefined
        }
      >
        {viewing && (
          <div className="space-y-4 text-sm">
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-zinc-500">Email</dt>
                <dd>{viewing.email ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Phone</dt>
                <dd>{viewing.phone ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Branch</dt>
                <dd>{viewing.branch_name ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Status</dt>
                <dd>
                  <Badge tone={toneFor(viewing.status)}>{humanize(viewing.status)}</Badge>
                </dd>
              </div>
            </dl>
            <div>
              <p className="mb-1 text-xs text-zinc-500">Message</p>
              <p className="whitespace-pre-wrap rounded-2xl bg-zinc-50 p-4 text-zinc-800 dark:bg-white/[0.03] dark:text-zinc-100">{viewing.message}</p>
            </div>
            {viewing.handled_by_name && (
              <p className="text-xs text-zinc-500">
                Handled by {viewing.handled_by_name}
                {viewing.handled_at ? ` · ${formatDateTime(viewing.handled_at)}` : ''}
              </p>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
