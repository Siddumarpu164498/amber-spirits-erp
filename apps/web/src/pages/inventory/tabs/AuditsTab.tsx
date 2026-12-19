import { ClipboardCheck, Plus } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { FilterBar, SearchInput } from '@/components/data/Filters'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth, useSession } from '@/context/AuthContext'
import { useAsk, useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam, useListQuery } from '@/hooks/useListQuery'
import { ApiError, errorMessage } from '@/lib/api'
import { formatDateTime, formatNumber } from '@/lib/format'
import { inventoryService } from '@/services/inventory.service'
import type { AuditStatus, StockAudit, StockAuditItem } from '@/types/inventory'

export function AuditsTab({ onDone }: { onDone: () => void }) {
  const { can } = useAuth()
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const ask = useAsk()
  const branchParam = useBranchParam()
  const [status, setStatus] = useState<AuditStatus | ''>('')
  const list = useListQuery([status])
  const [createOpen, setCreateOpen] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [completing, setCompleting] = useState(false)

  const canWrite = can('inventory.create') || can('inventory.update')

  const audits = useAsync(
    () => inventoryService.listAudits({ ...list.params, status: status || undefined }),
    [list.params.page, list.params.pageSize, list.params.search, list.params.branch_id, status],
  )

  const detail = useAsync(() => inventoryService.getAudit(detailId!), [detailId], !!detailId)

  const openDetail = async (id: string) => {
    setDetailId(id)
    setCounts({})
  }

  const syncCountsFromDetail = (audit: StockAudit) => {
    const next: Record<string, string> = {}
    for (const item of audit.items ?? []) {
      if (item.counted_quantity != null) next[item.product_id] = String(item.counted_quantity)
    }
    setCounts(next)
  }

  useEffect(() => {
    if (detail.data?.items) syncCountsFromDetail(detail.data)
  }, [detail.data?.id])

  const dirtyItems = useMemo(() => {
    const items = detail.data?.items ?? []
    return items
      .map((item) => {
        const raw = counts[item.product_id]
        if (raw === undefined || raw === '') return null
        const value = Number(raw)
        if (!Number.isFinite(value) || value < 0 || !Number.isInteger(value)) return null
        if (item.counted_quantity === value) return null
        return { product_id: item.product_id, counted_quantity: value }
      })
      .filter(Boolean) as { product_id: string; counted_quantity: number }[]
  }, [detail.data, counts])

  const saveCounts = async () => {
    if (!detailId || !dirtyItems.length) {
      toast.info('Nothing to save', 'Enter counted quantities that differ from the last saved values.')
      return
    }
    setSaving(true)
    try {
      const updated = await inventoryService.saveAuditItems(detailId, { items: dirtyItems })
      toast.success('Counts saved')
      syncCountsFromDetail(updated)
      await audits.reload()
      await detail.reload()
    } catch (err) {
      toast.error('Could not save counts', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const complete = async () => {
    if (!detail.data) return
    if (dirtyItems.length) {
      toast.warning('Save counts first', 'Save entered counts before completing the audit.')
      return
    }
    const ok = await confirm({
      title: `Complete ${detail.data.audit_number}?`,
      message: 'Variances will post as stock adjustments. All products must be counted. This cannot be undone.',
      confirmLabel: 'Complete audit',
      danger: true,
    })
    if (!ok) return
    setCompleting(true)
    try {
      await inventoryService.completeAudit(detail.data.id)
      toast.success('Audit completed — variances posted')
      await audits.reload()
      await detail.reload()
      onDone()
    } catch (err) {
      toast.error('Could not complete audit', errorMessage(err))
    } finally {
      setCompleting(false)
    }
  }

  const cancelAudit = async () => {
    if (!detail.data) return
    const reason = await ask({
      title: `Cancel ${detail.data.audit_number}?`,
      message: 'No stock is changed. Counts entered so far are kept for reference.',
      label: 'Reason for cancelling',
      minLength: 3,
      confirmLabel: 'Cancel audit',
      danger: true,
    })
    if (reason === null) return
    try {
      await inventoryService.cancelAudit(detail.data.id, reason.trim())
      toast.success('Audit cancelled')
      await audits.reload()
      await detail.reload()
    } catch (err) {
      toast.error('Could not cancel audit', errorMessage(err))
    }
  }

  const columns: Column<StockAudit>[] = [
    {
      key: 'number',
      header: 'Audit',
      render: (r) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{r.audit_number}</p>
          <p className="text-xs text-zinc-500">{formatDateTime(r.created_at)}</p>
        </div>
      ),
    },
    { key: 'branch', header: 'Branch', hideOnMobile: true, render: (r) => `${r.branch_name} (${r.branch_code})` },
    {
      key: 'progress',
      header: 'Counted',
      align: 'right',
      render: (r) => `${formatNumber(r.counted_count)} / ${formatNumber(r.item_count)}`,
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <Badge tone={toneFor(r.status)} dot>
          {humanize(r.status)}
        </Badge>
      ),
    },
    { key: 'by', header: 'Counted by', hideOnMobile: true, render: (r) => r.counted_by_name ?? '—' },
  ]

  const itemColumns: Column<StockAuditItem>[] = [
    {
      key: 'product',
      header: 'Product',
      render: (r) => (
        <div>
          <p className="font-medium">{r.product_name}</p>
          <p className="text-xs text-zinc-500">
            {r.sku}
            {r.barcode ? ` · ${r.barcode}` : ''}
          </p>
        </div>
      ),
    },
    { key: 'system', header: 'System', align: 'right', render: (r) => formatNumber(r.system_quantity) },
    {
      key: 'counted',
      header: 'Counted',
      align: 'right',
      render: (r) =>
        detail.data?.status === 'completed' || detail.data?.status === 'cancelled' ? (
          formatNumber(r.counted_quantity ?? 0)
        ) : (
          <Input
            type="number"
            min={0}
            className="w-24 text-right"
            value={counts[r.product_id] ?? ''}
            onChange={(e) => setCounts((c) => ({ ...c, [r.product_id]: e.target.value }))}
            aria-label={`Counted qty for ${r.product_name}`}
            disabled={!can('inventory.update')}
          />
        ),
    },
    {
      key: 'variance',
      header: 'Variance',
      align: 'right',
      render: (r) => {
        const raw = counts[r.product_id]
        const counted = raw === undefined || raw === '' ? r.counted_quantity : Number(raw)
        if (counted == null || !Number.isFinite(counted)) return '—'
        const delta = counted - r.system_quantity
        return (
          <span className={delta < 0 ? 'text-red-600' : delta > 0 ? 'text-emerald-600' : ''}>
            {delta > 0 ? '+' : ''}
            {formatNumber(delta)}
          </span>
        )
      },
    },
  ]

  return (
    <>
      <Card>
        <FilterBar
          actions={
            canWrite && (
              <Button icon={<Plus className="size-4" />} onClick={() => setCreateOpen(true)}>
                New audit
              </Button>
            )
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search audit number" />
          <Select aria-label="Audit status" value={status} onChange={(e) => setStatus(e.target.value as AuditStatus | '')} wrapperClassName="sm:w-40">
            <option value="">All statuses</option>
            <option value="draft">Draft</option>
            <option value="in_progress">In progress</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </Select>
        </FilterBar>

        <DataTable
          columns={columns}
          rows={audits.data?.data}
          rowKey={(r) => r.id}
          loading={audits.loading}
          error={audits.error}
          onRetry={audits.reload}
          onRowClick={(r) => void openDetail(r.id)}
          empty={{
            icon: <ClipboardCheck />,
            title: 'No stock audits',
            description: 'Start a physical audit to count stock and post variances formally.',
            action: canWrite && (
              <Button icon={<Plus className="size-4" />} onClick={() => setCreateOpen(true)}>
                New audit
              </Button>
            ),
          }}
          pagination={
            audits.data
              ? {
                  page: audits.data.pagination.page,
                  pageSize: audits.data.pagination.pageSize,
                  total: audits.data.pagination.total,
                  onChange: list.setPage,
                }
              : undefined
          }
        />
      </Card>

      <CreateAuditModal
        open={createOpen}
        defaultBranchId={branchParam.branch_id ?? session.branches[0]?.id ?? ''}
        onClose={() => setCreateOpen(false)}
        onCreated={async (audit) => {
          setCreateOpen(false)
          toast.success('Audit started', audit.audit_number)
          await audits.reload()
          await openDetail(audit.id)
        }}
      />

      <Modal
        open={!!detailId}
        onClose={() => setDetailId(null)}
        title={detail.data?.audit_number ?? 'Stock audit'}
        description={
          detail.data
            ? `${detail.data.branch_name} · ${humanize(detail.data.status)} · ${formatNumber(detail.data.counted_count)}/${formatNumber(detail.data.item_count)} counted`
            : undefined
        }
        size="xl"
        footer={
          detail.data && detail.data.status !== 'completed' && detail.data.status !== 'cancelled' && can('inventory.update') ? (
            <>
              <Button variant="ghost" onClick={() => void cancelAudit()} disabled={saving || completing}>
                Cancel audit
              </Button>
              <Button variant="outline" onClick={() => void saveCounts()} loading={saving} disabled={!dirtyItems.length}>
                Save counts
              </Button>
              <Button onClick={() => void complete()} loading={completing}>
                Complete audit
              </Button>
            </>
          ) : undefined
        }
      >
        {detail.error && !detail.data ? (
          <ErrorState message={errorMessage(detail.error)} onRetry={detail.reload} />
        ) : detail.loading && !detail.data ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : detail.data ? (
          <div className="space-y-3">
            {detail.data.notes && <p className="text-sm text-zinc-500">{detail.data.notes}</p>}
            <DataTable
              columns={itemColumns}
              rows={detail.data.items}
              rowKey={(r) => r.id}
              empty={{ icon: <ClipboardCheck />, title: 'No products', description: 'This audit has no inventory lines.' }}
            />
          </div>
        ) : null}
      </Modal>
    </>
  )
}

function CreateAuditModal({
  open,
  defaultBranchId,
  onClose,
  onCreated,
}: {
  open: boolean
  defaultBranchId: string
  onClose: () => void
  onCreated: (audit: StockAudit) => void
}) {
  const session = useSession()
  const [branchId, setBranchId] = useState(defaultBranchId)
  const [notes, setNotes] = useState('')
  const [seed, setSeed] = useState(true)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setFormError(null)
    setErrors({})
    try {
      const audit = await inventoryService.createAudit({
        branch_id: branchId,
        notes: notes.trim() || null,
        seed_inventory: seed,
      })
      onCreated(audit)
      setNotes('')
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) setErrors(error.fields)
      setFormError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  if (!session.branches.length) {
    return (
      <Modal open={open} onClose={onClose} title="New stock audit">
        <EmptyState icon={<ClipboardCheck />} title="No branches" description="You need access to a branch to start an audit." />
      </Modal>
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      title="New stock audit"
      description="Seeds active branch inventory so you can enter physical counts and post variances on complete."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="audit-create-form" loading={saving} disabled={!branchId}>
            Start audit
          </Button>
        </>
      }
    >
      <form id="audit-create-form" onSubmit={submit} className="space-y-4" noValidate>
        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </div>
        )}
        <Select label="Branch" required value={branchId} onChange={(e) => setBranchId(e.target.value)} error={errors.branch_id}>
          <option value="">Select branch</option>
          {session.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} ({b.code})
            </option>
          ))}
        </Select>
        <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} error={errors.notes} rows={2} />
        <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-200">
          <input type="checkbox" checked={seed} onChange={(e) => setSeed(e.target.checked)} className="rounded border-zinc-300" />
          Seed all active products at this branch
        </label>
      </form>
    </Modal>
  )
}
