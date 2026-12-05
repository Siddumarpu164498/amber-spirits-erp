import { History } from 'lucide-react'
import { useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { humanize, toneFor } from '@/components/data/Stats'
import { Card } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { useAsync } from '@/hooks/useAsync'
import { formatDateTime } from '@/lib/format'
import { websiteService } from '@/services/website.service'
import type { PublicationEntity, PublicationRecord } from '@/types/website'

export function HistoryTab() {
  const [entityType, setEntityType] = useState<PublicationEntity | ''>('')
  const [entityKey, setEntityKey] = useState('')
  const [page, setPage] = useState(1)
  const [snapshot, setSnapshot] = useState<PublicationRecord | null>(null)

  const list = useAsync(
    () =>
      websiteService.listHistory({
        entity_type: entityType || undefined,
        entity_key: entityKey.trim() || undefined,
        page,
        pageSize: 20,
      }),
    [entityType, entityKey, page],
  )

  const columns: Column<PublicationRecord>[] = [
    {
      key: 'when',
      header: 'When',
      render: (row) => <span className="whitespace-nowrap text-zinc-500">{formatDateTime(row.created_at)}</span>,
    },
    {
      key: 'item',
      header: 'Item',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.entity_label ?? row.entity_key}</p>
          <p className="text-xs text-zinc-500">
            {humanize(row.entity_type)} · {row.entity_key}
          </p>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      render: (row) => (
        <div className="flex items-center gap-2">
          <Badge tone={toneFor(row.action)}>{humanize(row.action)}</Badge>
          {row.version != null && <span className="text-xs text-zinc-400">v{row.version}</span>}
        </div>
      ),
    },
    { key: 'user', header: 'By', render: (row) => row.user_name ?? '—' },
    {
      key: 'snapshot',
      header: '',
      render: (row) =>
        row.snapshot != null ? (
          <Button variant="outline" size="sm" onClick={() => setSnapshot(row)}>
            Snapshot
          </Button>
        ) : null,
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row">
        <Select
          label="Entity type"
          value={entityType}
          onChange={(e) => {
            setEntityType(e.target.value as PublicationEntity | '')
            setPage(1)
          }}
          wrapperClassName="sm:w-52"
        >
          <option value="">All types</option>
          <option value="page">Page</option>
          <option value="announcement">Announcement</option>
          <option value="product">Product</option>
          <option value="branch">Branch</option>
          <option value="branch_hours">Branch hours</option>
          <option value="compliance">Compliance</option>
        </Select>
        <Input
          label="Entity key"
          value={entityKey}
          onChange={(e) => {
            setEntityKey(e.target.value)
            setPage(1)
          }}
          placeholder="page key, UUID…"
          wrapperClassName="flex-1"
        />
      </div>

      <Card className="overflow-hidden">
        <DataTable
          columns={columns}
          rows={list.data?.data}
          rowKey={(row) => row.id}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          empty={{ icon: <History />, title: 'No history', description: 'Publication and approval activity will appear here.' }}
          pagination={{
            page,
            pageSize: 20,
            total: list.data?.pagination.total ?? 0,
            onChange: setPage,
          }}
        />
      </Card>

      <Modal
        open={!!snapshot}
        onClose={() => setSnapshot(null)}
        title="Publication snapshot"
        description={snapshot ? `${snapshot.entity_label ?? snapshot.entity_key} · ${formatDateTime(snapshot.created_at)}` : undefined}
        size="lg"
      >
        <pre className="overflow-auto rounded-2xl bg-zinc-950 p-4 text-xs text-zinc-100">{JSON.stringify(snapshot?.snapshot ?? {}, null, 2)}</pre>
      </Modal>
    </div>
  )
}
