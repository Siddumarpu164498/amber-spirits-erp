import { ArrowLeftRight, Plus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { FilterBar, SearchInput } from '@/components/data/Filters'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Badge, ErrorState } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { ApiError, errorMessage } from '@/lib/api'
import { formatDateTime, formatNumber } from '@/lib/format'
import { catalogService } from '@/services/catalog.service'
import { inventoryService } from '@/services/inventory.service'
import type { Transfer, TransferStatus } from '@/types/inventory'

export function TransfersTab({ onDone }: { onDone: () => void }) {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [status, setStatus] = useState<TransferStatus | ''>('')
  const list = useListQuery([status])
  const [createOpen, setCreateOpen] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)

  const transfers = useAsync(
    () => inventoryService.listTransfers({ ...list.params, status: status || undefined }),
    [list.params.page, list.params.pageSize, list.params.search, list.params.branch_id, status],
  )

  const detail = useAsync(() => inventoryService.getTransfer(detailId!), [detailId], !!detailId)

  const refresh = async (id?: string) => {
    await transfers.reload()
    if (id && detailId === id) await detail.reload()
    onDone()
  }

  const approveTransfer = async (transfer: Transfer) => {
    const ok = await confirm({
      title: `Approve ${transfer.transfer_number}?`,
      message: `Marks the transfer as approved so ${transfer.from_branch_name} can dispatch stock to ${transfer.to_branch_name}.`,
      confirmLabel: 'Approve',
    })
    if (!ok) return
    try {
      await inventoryService.approveTransfer(transfer.id)
      toast.success('Transfer approved')
      await refresh(transfer.id)
    } catch (err) {
      toast.error('Could not approve', errorMessage(err))
    }
  }

  const dispatchTransfer = async (transfer: Transfer) => {
    const ok = await confirm({
      title: `Dispatch ${transfer.transfer_number}?`,
      message: `Stock will leave ${transfer.from_branch_name} immediately and move to in-transit until ${transfer.to_branch_name} receives it.`,
      confirmLabel: 'Dispatch',
    })
    if (!ok) return
    try {
      await inventoryService.dispatchTransfer(transfer.id)
      toast.success('Transfer dispatched — stock left source')
      await refresh(transfer.id)
    } catch (err) {
      toast.error('Could not dispatch', errorMessage(err))
    }
  }

  const confirmTransfer = async (transfer: Transfer) => {
    const legacy = transfer.status === 'pending'
    const ok = await confirm({
      title: legacy ? `Confirm receipt of ${transfer.transfer_number}?` : `Receive ${transfer.transfer_number}?`,
      message: legacy
        ? `Legacy pending confirm moves stock from ${transfer.from_branch_name} to ${transfer.to_branch_name} in one step. This cannot be undone.`
        : `Adds in-transit stock to ${transfer.to_branch_name}. This cannot be undone.`,
      confirmLabel: legacy ? 'Confirm receipt' : 'Receive',
    })
    if (!ok) return
    try {
      await inventoryService.confirmTransfer(transfer.id)
      toast.success(legacy ? 'Transfer received — stock updated' : 'Transfer received at destination')
      await refresh(transfer.id)
    } catch (err) {
      toast.error('Could not confirm transfer', errorMessage(err))
    }
  }

  const cancelTransfer = async (transfer: Transfer) => {
    const ok = await confirm({
      title: `Cancel ${transfer.transfer_number}?`,
      message: transfer.status === 'approved'
        ? 'Approved but not yet dispatched — no stock has moved.'
        : 'No stock has moved yet. Provide a reason after confirming.',
      confirmLabel: 'Continue',
      danger: true,
    })
    if (!ok) return
    const reason = window.prompt('Cancellation reason')
    if (!reason || reason.trim().length < 3) {
      toast.warning('Reason required', 'Enter at least 3 characters.')
      return
    }
    try {
      await inventoryService.cancelTransfer(transfer.id, reason.trim())
      toast.success('Transfer cancelled')
      await refresh(transfer.id)
    } catch (err) {
      toast.error('Could not cancel transfer', errorMessage(err))
    }
  }

  const actionsFor = (r: Transfer) => {
    if (!can('inventory.update')) return null
    return (
      <div className="flex flex-wrap justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        {r.status === 'pending' && (
          <>
            <Button size="sm" variant="outline" onClick={() => void approveTransfer(r)}>
              Approve
            </Button>
            <Button size="sm" variant="outline" onClick={() => void confirmTransfer(r)}>
              Receive
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void cancelTransfer(r)}>
              Cancel
            </Button>
          </>
        )}
        {r.status === 'approved' && (
          <>
            <Button size="sm" variant="outline" onClick={() => void dispatchTransfer(r)}>
              Dispatch
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void cancelTransfer(r)}>
              Cancel
            </Button>
          </>
        )}
        {r.status === 'dispatched' && (
          <Button size="sm" variant="outline" onClick={() => void confirmTransfer(r)}>
            Receive
          </Button>
        )}
      </div>
    )
  }

  const columns: Column<Transfer>[] = [
    {
      key: 'number',
      header: 'Transfer',
      render: (r) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{r.transfer_number}</p>
          <p className="text-xs text-zinc-500">{formatDateTime(r.created_at)}</p>
        </div>
      ),
    },
    {
      key: 'route',
      header: 'From → To',
      render: (r) => (
        <span>
          {r.from_branch_name} → {r.to_branch_name}
        </span>
      ),
    },
    { key: 'items', header: 'Items', align: 'right', hideOnMobile: true, render: (r) => `${formatNumber(r.item_count)} / ${formatNumber(r.total_quantity)}` },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <Badge tone={toneFor(r.status)} dot>
          {humanize(r.status)}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => actionsFor(r),
    },
  ]

  const detailFooter = () => {
    if (!detail.data || !can('inventory.update')) return undefined
    const t = detail.data
    if (t.status === 'pending') {
      return (
        <>
          <Button variant="outline" onClick={() => void cancelTransfer(t)}>
            Cancel
          </Button>
          <Button variant="outline" onClick={() => void approveTransfer(t)}>
            Approve
          </Button>
          <Button onClick={() => void confirmTransfer(t)}>Receive (legacy)</Button>
        </>
      )
    }
    if (t.status === 'approved') {
      return (
        <>
          <Button variant="outline" onClick={() => void cancelTransfer(t)}>
            Cancel
          </Button>
          <Button onClick={() => void dispatchTransfer(t)}>Dispatch</Button>
        </>
      )
    }
    if (t.status === 'dispatched') {
      return <Button onClick={() => void confirmTransfer(t)}>Receive</Button>
    }
    return undefined
  }

  return (
    <>
      <Card>
        <FilterBar
          actions={
            can('inventory.create') && (
              <Button icon={<Plus className="size-4" />} onClick={() => setCreateOpen(true)}>
                New transfer
              </Button>
            )
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search transfer number" />
          <Select aria-label="Transfer status" value={status} onChange={(e) => setStatus(e.target.value as TransferStatus | '')} wrapperClassName="sm:w-40">
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="dispatched">Dispatched</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </Select>
        </FilterBar>

        <div className="border-b border-amber-100 bg-amber-50/80 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
          Workflow: <strong>Approve</strong> → <strong>Dispatch</strong> (stock leaves source) → <strong>Receive</strong> (stock arrives). Pending transfers can still use legacy one-step receive.
        </div>

        <DataTable
          columns={columns}
          rows={transfers.data?.data}
          rowKey={(r) => r.id}
          loading={transfers.loading}
          error={transfers.error}
          onRetry={transfers.reload}
          onRowClick={(r) => setDetailId(r.id)}
          empty={{
            icon: <ArrowLeftRight />,
            title: 'No transfers',
            description: 'Move stock between branches with approve → dispatch → receive.',
            action: can('inventory.create') && (
              <Button icon={<Plus className="size-4" />} onClick={() => setCreateOpen(true)}>
                New transfer
              </Button>
            ),
          }}
          pagination={
            transfers.data
              ? {
                  page: transfers.data.pagination.page,
                  pageSize: transfers.data.pagination.pageSize,
                  total: transfers.data.pagination.total,
                  onChange: list.setPage,
                }
              : undefined
          }
        />
      </Card>

      <TransferCreateModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={async () => {
          setCreateOpen(false)
          toast.success('Transfer created — awaiting approval or legacy receive')
          await transfers.reload()
          onDone()
        }}
      />

      <Modal
        open={!!detailId}
        onClose={() => setDetailId(null)}
        title={detail.data?.transfer_number ?? 'Transfer'}
        description={
          detail.data
            ? `${detail.data.from_branch_name} → ${detail.data.to_branch_name} · ${humanize(detail.data.status)}`
            : undefined
        }
        size="lg"
        footer={detailFooter()}
      >
        {detail.error && !detail.data ? (
          <ErrorState message={errorMessage(detail.error)} onRetry={detail.reload} />
        ) : detail.loading && !detail.data ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : detail.data ? (
          <div className="space-y-4">
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              Requested by {detail.data.requested_by_name ?? '—'}
              {detail.data.approved_by_name ? ` · Approved by ${detail.data.approved_by_name}` : ''}
              {detail.data.dispatched_by_name ? ` · Dispatched by ${detail.data.dispatched_by_name}` : ''}
              {detail.data.confirmed_by_name ? ` · Received by ${detail.data.confirmed_by_name}` : ''}
              {detail.data.cancel_reason ? ` · Cancelled: ${detail.data.cancel_reason}` : ''}
            </p>
            {detail.data.notes && <p className="text-sm text-zinc-500">{detail.data.notes}</p>}
            <ul className="divide-y divide-zinc-100 rounded-2xl border border-zinc-100 dark:divide-white/5 dark:border-white/5">
              {(detail.data.items ?? []).map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                  <div>
                    <p className="font-medium">{item.product_name}</p>
                    <p className="text-xs text-zinc-500">
                      {item.sku}
                      {item.volume_ml != null ? ` · ${item.volume_ml} ml` : ''} · source stock {formatNumber(item.source_stock)}
                    </p>
                  </div>
                  <p className="font-semibold">{formatNumber(item.quantity)}</p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Modal>
    </>
  )
}

function TransferCreateModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated: () => void
}) {
  const session = useSession()
  const [fromId, setFromId] = useState(session.branches[0]?.id ?? '')
  const [toId, setToId] = useState('')
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<{ product_id: string; quantity: string }[]>([{ product_id: '', quantity: '1' }])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const destinations = useAsync(() => inventoryService.transferDestinations(), [], open)
  const products = useAsync(
    () => catalogService.listProducts({ page: 1, pageSize: 200, status: 'active', branch_id: fromId || undefined }),
    [fromId],
    open && !!fromId,
  )

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setErrors({})
    setFormError(null)
    try {
      await inventoryService.createTransfer({
        from_branch_id: fromId,
        to_branch_id: toId,
        notes: notes.trim() || null,
        items: lines
          .filter((l) => l.product_id)
          .map((l) => ({ product_id: l.product_id, quantity: Number(l.quantity) || 0 })),
      })
      onCreated()
      setLines([{ product_id: '', quantity: '1' }])
      setNotes('')
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) setErrors(error.fields)
      setFormError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="lg"
      title="New stock transfer"
      description="Creating a transfer does not move stock. Approve then dispatch to leave the source, then receive at the destination."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="transfer-form" loading={saving}>
            Create transfer
          </Button>
        </>
      }
    >
      <form id="transfer-form" onSubmit={submit} className="space-y-4" noValidate>
        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select label="From branch" required value={fromId} onChange={(e) => setFromId(e.target.value)} error={errors.from_branch_id}>
            {session.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
          <Select label="To branch" required value={toId} onChange={(e) => setToId(e.target.value)} error={errors.to_branch_id}>
            <option value="">Select destination</option>
            {(destinations.data ?? [])
              .filter((b) => b.id !== fromId)
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
          </Select>
        </div>
        <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} error={errors.notes} rows={2} />

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold">Items</h4>
            <Button
              type="button"
              size="sm"
              variant="outline"
              icon={<Plus className="size-3.5" />}
              onClick={() => setLines((rows) => [...rows, { product_id: '', quantity: '1' }])}
            >
              Add line
            </Button>
          </div>
          {errors.items && <p className="text-xs text-red-600">{errors.items}</p>}
          {lines.map((line, index) => (
            <div key={index} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_100px_auto]">
              <Select
                aria-label={`Product ${index + 1}`}
                value={line.product_id}
                onChange={(e) =>
                  setLines((rows) => rows.map((r, i) => (i === index ? { ...r, product_id: e.target.value } : r)))
                }
              >
                <option value="">Product</option>
                {(products.data?.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku}) — {formatNumber(p.stock_quantity)}
                  </option>
                ))}
              </Select>
              <Input
                type="number"
                min={1}
                aria-label={`Quantity ${index + 1}`}
                value={line.quantity}
                onChange={(e) =>
                  setLines((rows) => rows.map((r, i) => (i === index ? { ...r, quantity: e.target.value } : r)))
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={lines.length === 1}
                onClick={() => setLines((rows) => rows.filter((_, i) => i !== index))}
              >
                Remove
              </Button>
            </div>
          ))}
        </div>
      </form>
    </Modal>
  )
}
