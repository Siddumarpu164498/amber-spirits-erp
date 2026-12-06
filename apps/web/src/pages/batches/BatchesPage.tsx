import { Ban, CheckCircle2, ClipboardCheck, Clock, Factory, MoreVertical, Pencil, Percent, Plus, Trash2, Wine } from 'lucide-react'
import { useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { ExportMenu } from '@/components/data/ExportMenu'
import { ImportButton } from '@/components/data/ImportButton'
import { DateRangeFilter, describeRange, FilterBar, rangeParams, SearchInput, type DateRangeValue } from '@/components/data/Filters'
import { humanize, MiniStat, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Select, Textarea } from '@/components/ui/Field'
import { Badge, type BadgeTone } from '@/components/ui/Feedback'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useAsk, useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { ApiError, errorMessage } from '@/lib/api'
import type { ExportColumn } from '@/lib/export'
import { cn, formatDate, formatDateTime, formatNumber } from '@/lib/format'
import { batchesService } from '@/services/batches.service'
import type { BatchQcInput, BatchQcStatus, BatchStatus, BottlingBatch } from '@/types/batches'
import { BATCH_QC_STATUSES, BATCH_STATUSES } from '@/types/batches'
import { BatchFormModal } from './BatchFormModal'

const QC_TONES: Record<BatchQcStatus, BadgeTone> = { pending: 'warning', passed: 'success', failed: 'danger', on_hold: 'info' }
const QC_DECISIONS: { value: BatchQcInput['qc_status']; label: string; tone: string }[] = [
  { value: 'passed', label: 'Pass', tone: 'peer-checked:border-emerald-500 peer-checked:bg-emerald-50 peer-checked:text-emerald-700 dark:peer-checked:bg-emerald-500/10 dark:peer-checked:text-emerald-300' },
  { value: 'on_hold', label: 'Hold', tone: 'peer-checked:border-sky-500 peer-checked:bg-sky-50 peer-checked:text-sky-700 dark:peer-checked:bg-sky-500/10 dark:peer-checked:text-sky-300' },
  { value: 'failed', label: 'Fail', tone: 'peer-checked:border-red-500 peer-checked:bg-red-50 peer-checked:text-red-700 dark:peer-checked:bg-red-500/10 dark:peer-checked:text-red-300' },
]

const wastageClass = (value: number) =>
  value >= 5 ? 'text-red-600 dark:text-red-400' : value >= 2 ? 'text-amber-600 dark:text-amber-400' : 'text-zinc-700 dark:text-zinc-300'

export function BatchesPage() {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const ask = useAsk()
  const [range, setRange] = useState<DateRangeValue>({ range: 'this_month' })
  const [unitId, setUnitId] = useState('')
  const [brandId, setBrandId] = useState('')
  const [qcStatus, setQcStatus] = useState<BatchQcStatus | ''>('')
  const [status, setStatus] = useState<BatchStatus | ''>('')
  const list = useListQuery([range.range, range.from, range.to, unitId, brandId, qcStatus, status])
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<BottlingBatch | null>(null)
  const [qcTarget, setQcTarget] = useState<BottlingBatch | null>(null)
  const [qcDecision, setQcDecision] = useState<BatchQcInput['qc_status']>('passed')
  const [qcRemarks, setQcRemarks] = useState('')
  const [qcError, setQcError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const canCreate = can('batches.create')
  const canUpdate = can('batches.update')
  const canDelete = can('batches.delete')

  const meta = useAsync(() => batchesService.meta(), [])
  const summary = useAsync(() => batchesService.summary({ unit_id: unitId || undefined }), [unitId])

  const filterParams = () => ({
    ...rangeParams(range),
    search: list.params.search,
    unit_id: unitId || undefined,
    brand_id: brandId || undefined,
    qc_status: qcStatus || undefined,
    status: status || undefined,
  })

  const query = useAsync(
    () => batchesService.list({ page: list.params.page, pageSize: list.params.pageSize, ...filterParams() }),
    [list.params.page, list.params.search, range.range, range.from, range.to, unitId, brandId, qcStatus, status],
  )

  const reloadAll = async () => {
    await Promise.all([query.reload(), summary.reload()])
  }

  const openCreate = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const openQc = (row: BottlingBatch) => {
    setQcTarget(row)
    setQcDecision(row.qc_status === 'pending' ? 'passed' : row.qc_status)
    setQcRemarks(row.qc_remarks ?? '')
    setQcError(null)
  }

  const submitQc = async () => {
    if (!qcTarget) return
    if (qcDecision !== 'passed' && !qcRemarks.trim()) {
      setQcError('Remarks are required when QC is failed or on hold')
      return
    }
    setBusy(true)
    try {
      await batchesService.qc(qcTarget.id, { qc_status: qcDecision, qc_remarks: qcRemarks.trim() || null })
      toast.success(`QC ${humanize(qcDecision).toLowerCase()}`, qcTarget.batch_number)
      setQcTarget(null)
      await reloadAll()
    } catch (err) {
      setQcError(err instanceof ApiError && err.fields.qc_remarks ? err.fields.qc_remarks : errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const complete = async (row: BottlingBatch) => {
    const ok = await confirm({
      title: `Complete batch ${row.batch_number}?`,
      message: `${formatNumber(row.cases_produced)} cases of ${row.brand_name} (${row.size_name}) bottled on ${formatDate(row.bottling_date)}. Completed batches are locked for excise records.`,
      confirmLabel: 'Complete batch',
    })
    if (!ok) return
    try {
      await batchesService.complete(row.id)
      toast.success('Batch completed', row.batch_number)
      await reloadAll()
    } catch (err) {
      toast.error('Could not complete', errorMessage(err))
    }
  }

  const cancel = async (row: BottlingBatch) => {
    const reason = await ask({
      title: `Cancel batch ${row.batch_number}?`,
      message: 'The batch stays in the log as cancelled for traceability.',
      label: 'Reason',
      placeholder: 'e.g. Label misprint, line breakdown',
      minLength: 3,
      confirmLabel: 'Cancel batch',
      danger: true,
    })
    if (reason === null) return
    try {
      await batchesService.cancel(row.id, reason.trim())
      toast.success('Batch cancelled', row.batch_number)
      await reloadAll()
    } catch (err) {
      toast.error('Could not cancel', errorMessage(err))
    }
  }

  const remove = async (row: BottlingBatch) => {
    const ok = await confirm({
      title: `Delete batch ${row.batch_number}?`,
      message: 'Only in-progress batches with no cases produced can be deleted.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await batchesService.remove(row.id)
      toast.success('Batch deleted', row.batch_number)
      await reloadAll()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  const columns: Column<BottlingBatch>[] = [
    {
      key: 'batch_number',
      header: 'Batch',
      render: (row) => (
        <div className="min-w-0">
          <p className="font-medium text-zinc-900 dark:text-white">{row.batch_number}</p>
          <p className="text-xs text-zinc-500">
            {formatDate(row.bottling_date)}
            <span className="md:hidden"> · {row.unit_name}</span>
          </p>
          <p className="text-xs text-zinc-400 md:hidden">{row.brand_name} · {row.size_name}</p>
          {(row.line_name || row.shift || row.blend_reference) && (
            <p className="hidden text-[11px] text-zinc-400 md:block">
              {[row.line_name, row.shift && humanize(row.shift), row.blend_reference].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      ),
    },
    { key: 'unit_name', header: 'Unit', hideOnMobile: true, render: (row) => row.unit_name },
    {
      key: 'brand_name',
      header: 'Brand',
      hideOnMobile: true,
      render: (row) => (
        <div>
          <p className="text-zinc-800 dark:text-zinc-200">{row.brand_name}</p>
          {row.strength_percent !== null && <p className="text-[11px] text-zinc-400">{row.strength_percent}% v/v</p>}
        </div>
      ),
    },
    { key: 'size', header: 'Size', hideOnMobile: true, render: (row) => `${row.size_name} · ${row.volume_ml} ml` },
    {
      key: 'cases_produced',
      header: 'Cases',
      align: 'right',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{formatNumber(row.cases_produced)}</p>
          <p className="text-[11px] text-zinc-400">
            ×{row.bottles_per_case}{row.loose_bottles ? ` +${row.loose_bottles}` : ''}
            {row.planned_cases ? ` / ${formatNumber(row.planned_cases)} plan` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'wastage_percent',
      header: 'Wastage',
      align: 'right',
      hideOnMobile: true,
      render: (row) => (
        <div>
          <p className={cn('font-medium', wastageClass(row.wastage_percent))}>{row.wastage_percent.toFixed(2)}%</p>
          <p className="text-[11px] text-zinc-400">{formatNumber(row.rejected_bottles)} rejected</p>
        </div>
      ),
    },
    {
      key: 'qc_status',
      header: 'QC',
      render: (row) => (
        <div>
          <Badge tone={QC_TONES[row.qc_status]} dot>{humanize(row.qc_status)}</Badge>
          {row.qc_remarks && row.qc_status !== 'passed' && <p className="mt-1 line-clamp-2 max-w-48 text-[11px] text-zinc-500">{row.qc_remarks}</p>}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <div>
          <Badge tone={toneFor(row.status)}>{humanize(row.status)}</Badge>
          {row.cancel_reason && <p className="mt-1 line-clamp-2 max-w-48 text-[11px] text-red-600">{row.cancel_reason}</p>}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => {
        const open = row.status === 'in_progress'
        const showEdit = canUpdate && open
        const showQc = canUpdate && open
        const showComplete = canUpdate && open
        const showCancel = canUpdate && open
        const showDelete = canDelete && open && row.cases_produced === 0
        if (!(showEdit || showQc || showComplete || showCancel || showDelete)) return null
        const completeReady = row.qc_status === 'passed' && row.cases_produced > 0
        return (
          <Dropdown
            className="w-56"
            trigger={({ toggle }) => (
              <button type="button" onClick={toggle} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5" aria-label="Batch actions">
                <MoreVertical className="size-4" />
              </button>
            )}
          >
            {(close) => (
              <div className="py-1.5">
                {showEdit && <MenuItem icon={<Pencil />} onClick={() => { close(); setEditing(row); setFormOpen(true) }}>Edit batch</MenuItem>}
                {showQc && <MenuItem icon={<ClipboardCheck />} onClick={() => { close(); openQc(row) }}>Record QC</MenuItem>}
                {showComplete && (
                  <MenuItem icon={<CheckCircle2 />} disabled={!completeReady} onClick={() => { close(); if (completeReady) void complete(row) }}>
                    {completeReady ? 'Complete batch' : row.qc_status !== 'passed' ? 'Complete (needs QC pass)' : 'Complete (no cases yet)'}
                  </MenuItem>
                )}
                {(showCancel || showDelete) && <div className="my-1 h-px bg-zinc-100 dark:bg-white/5" />}
                {showCancel && <MenuItem icon={<Ban />} danger onClick={() => { close(); void cancel(row) }}>Cancel batch</MenuItem>}
                {showDelete && <MenuItem icon={<Trash2 />} danger onClick={() => { close(); void remove(row) }}>Delete</MenuItem>}
              </div>
            )}
          </Dropdown>
        )
      },
    },
  ]

  const exportColumns: ExportColumn<BottlingBatch>[] = [
    { key: 'batch_number', header: 'Batch no.' },
    { key: 'bottling_date', header: 'Bottling date', text: (row) => formatDate(row.bottling_date) },
    { key: 'unit_name', header: 'Unit' },
    { key: 'line_name', header: 'Line' },
    { key: 'shift', header: 'Shift', text: (row) => (row.shift ? humanize(row.shift) : '') },
    { key: 'brand_name', header: 'Brand' },
    { key: 'size_name', header: 'Size', text: (row) => `${row.size_name} (${row.volume_ml} ml)` },
    { key: 'blend_reference', header: 'Blend ref.' },
    { key: 'strength_percent', header: 'Strength %', align: 'right' },
    { key: 'planned_cases', header: 'Planned cases', align: 'right' },
    { key: 'bottles_per_case', header: 'Bottles/case', align: 'right' },
    { key: 'cases_produced', header: 'Cases', align: 'right' },
    { key: 'loose_bottles', header: 'Loose', align: 'right' },
    { key: 'rejected_bottles', header: 'Rejected', align: 'right' },
    { key: 'wastage_percent', header: 'Wastage %', align: 'right', text: (row) => row.wastage_percent.toFixed(2) },
    { key: 'qc_status', header: 'QC', text: (row) => humanize(row.qc_status) },
    { key: 'qc_by_name', header: 'QC by' },
    { key: 'qc_at', header: 'QC at', text: (row) => (row.qc_at ? formatDateTime(row.qc_at) : '') },
    { key: 'status', header: 'Status', text: (row) => humanize(row.status) },
  ]

  const units = meta.data?.units ?? []
  const brands = meta.data?.brands ?? []
  const stats = summary.data
  const statsLoading = summary.loading && !summary.data
  const topUnit = stats?.by_unit.slice().sort((a, b) => b.cases_produced - a.cases_produced)[0]
  const topBrand = stats?.by_brand[0]

  return (
    <>
      <PageHeader
        eyebrow={<Badge tone="wine" dot>Production</Badge>}
        title="Bottling Batches"
        description={`Batch-wise bottling log for excise traceability — ${describeRange(range)}.`}
        actions={
          <>
            <DateRangeFilter value={range} onChange={setRange} />
            {canCreate && (
              <Button icon={<Plus className="size-4" />} onClick={openCreate} disabled={!meta.data}>
                New batch
              </Button>
            )}
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniStat
          label="Cases this month"
          value={formatNumber(stats?.cases_produced)}
          icon={<Wine />}
          tone="wine"
          loading={statsLoading}
          hint={topUnit && topUnit.cases_produced > 0 ? `Top: ${topUnit.unit_name} ${formatNumber(topUnit.cases_produced)}` : `${stats?.batches ?? 0} batches`}
        />
        <MiniStat
          label="Pending QC"
          value={formatNumber(stats?.pending_qc)}
          icon={<Clock />}
          tone="amber"
          loading={statsLoading}
          hint="In-progress batches"
          active={qcStatus === 'pending'}
          onClick={() => { setQcStatus(qcStatus === 'pending' ? '' : 'pending'); setStatus(qcStatus === 'pending' ? '' : 'in_progress') }}
        />
        <MiniStat
          label="Avg wastage (month)"
          value={`${(stats?.avg_wastage_percent ?? 0).toFixed(2)}%`}
          icon={<Percent />}
          tone={(stats?.avg_wastage_percent ?? 0) >= 5 ? 'red' : 'sky'}
          loading={statsLoading}
          hint="Rejected ÷ bottles filled"
        />
        <MiniStat
          label="Completed (month)"
          value={formatNumber(stats?.completed)}
          icon={<CheckCircle2 />}
          tone="emerald"
          loading={statsLoading}
          hint={topBrand && topBrand.cases_produced > 0 ? `Top brand: ${topBrand.brand_name}` : undefined}
        />
      </div>

      <Card className="overflow-hidden">
        <FilterBar
          actions={
            <>
            <ImportButton type="batches" title="bottling batches" />
            <ExportMenu
              meta={{ title: 'Bottling batch log', subtitle: describeRange(range), filename: `bottling-batches-${range.range}` }}
              columns={exportColumns}
              load={async () => (await batchesService.list({ ...filterParams(), page: 1, pageSize: 5000 })).data}
            />
            </>
          }
        >
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search batch no. or blend ref." />
          <Select value={unitId} onChange={(e) => setUnitId(e.target.value)} wrapperClassName="sm:w-40" aria-label="Unit">
            <option value="">All units</option>
            {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
          </Select>
          <Select value={brandId} onChange={(e) => setBrandId(e.target.value)} wrapperClassName="sm:w-48" aria-label="Brand">
            <option value="">All brands</option>
            {brands.map((brand) => <option key={brand.id} value={brand.id}>{brand.name}</option>)}
          </Select>
          <Select value={qcStatus} onChange={(e) => setQcStatus(e.target.value as BatchQcStatus | '')} wrapperClassName="sm:w-36" aria-label="QC status">
            <option value="">All QC</option>
            {BATCH_QC_STATUSES.map((item) => <option key={item} value={item}>{humanize(item)}</option>)}
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value as BatchStatus | '')} wrapperClassName="sm:w-40" aria-label="Status">
            <option value="">All statuses</option>
            {BATCH_STATUSES.map((item) => <option key={item} value={item}>{humanize(item)}</option>)}
          </Select>
        </FilterBar>

        <DataTable
          columns={columns}
          rows={query.data?.data}
          rowKey={(row) => row.id}
          loading={query.loading}
          error={query.error}
          onRetry={query.reload}
          pagination={
            query.data
              ? { page: query.data.pagination.page, pageSize: query.data.pagination.pageSize, total: query.data.pagination.total, onChange: list.setPage }
              : undefined
          }
          empty={{
            icon: <Factory />,
            title: 'No bottling batches',
            description: 'Log each bottling run with its batch number and date for excise traceability.',
            action: canCreate && meta.data && <Button icon={<Plus className="size-4" />} onClick={openCreate}>New batch</Button>,
          }}
        />
        {!!query.data?.summary && query.data.pagination.total > 0 && (
          <p className="border-t border-zinc-100 px-5 py-3 text-xs text-zinc-500 dark:border-white/5 dark:text-zinc-400">
            {formatNumber(query.data.summary.batches)} batches · {formatNumber(query.data.summary.cases_produced)} cases ·{' '}
            {formatNumber(query.data.summary.rejected_bottles)} rejected bottles (excluding cancelled)
          </p>
        )}
      </Card>

      <BatchFormModal
        open={formOpen}
        batch={editing}
        meta={meta.data}
        defaultUnitId={unitId || undefined}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          setFormOpen(false)
          toast.success(editing ? 'Batch updated' : 'Batch created', saved.batch_number)
          await reloadAll()
        }}
      />

      <Modal
        open={!!qcTarget}
        onClose={() => !busy && setQcTarget(null)}
        title={qcTarget ? `QC · ${qcTarget.batch_number}` : 'Quality check'}
        description={qcTarget ? `${qcTarget.brand_name} · ${qcTarget.size_name} · ${formatNumber(qcTarget.cases_produced)} cases · wastage ${qcTarget.wastage_percent.toFixed(2)}%` : undefined}
        size="sm"
        locked={busy}
        footer={
          <>
            <Button variant="ghost" onClick={() => setQcTarget(null)} disabled={busy}>Cancel</Button>
            <Button
              variant={qcDecision === 'failed' ? 'danger' : 'primary'}
              icon={<ClipboardCheck className="size-4" />}
              loading={busy}
              onClick={() => void submitQc()}
            >
              Save QC
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">Result</legend>
            <div className="grid grid-cols-3 gap-2">
              {QC_DECISIONS.map((option) => (
                <label key={option.value} className="cursor-pointer">
                  <input
                    type="radio"
                    name="qc-decision"
                    value={option.value}
                    checked={qcDecision === option.value}
                    onChange={() => { setQcDecision(option.value); setQcError(null) }}
                    className="peer sr-only"
                  />
                  <span
                    className={cn(
                      'flex h-11 items-center justify-center rounded-xl border border-zinc-200 text-sm font-medium text-zinc-600 transition peer-focus-visible:ring-2 peer-focus-visible:ring-wine-500/40 dark:border-zinc-700 dark:text-zinc-300',
                      option.tone,
                    )}
                  >
                    {option.label}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <Textarea
            label="Remarks"
            required={qcDecision !== 'passed'}
            rows={3}
            maxLength={1000}
            value={qcRemarks}
            error={qcError ?? undefined}
            placeholder={qcDecision === 'passed' ? 'Optional — e.g. fill level, seal, label checked' : 'What failed or why it is on hold'}
            onChange={(e) => { setQcRemarks(e.target.value); setQcError(null) }}
          />
          {qcTarget?.qc_at && (
            <p className="text-xs text-zinc-500">
              Last QC: {humanize(qcTarget.qc_status)} by {qcTarget.qc_by_name ?? '—'} on {formatDateTime(qcTarget.qc_at)}
            </p>
          )}
        </div>
      </Modal>
    </>
  )
}
