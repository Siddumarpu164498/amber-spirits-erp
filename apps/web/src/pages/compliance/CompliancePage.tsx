import { AlertTriangle, Archive, ArchiveRestore, CalendarClock, Eye, MoreVertical, Pencil, Plus, RefreshCw, ShieldCheck, ShieldX, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DataTable, type Column } from '@/components/data/DataTable'
import { DocumentsPanel, type DocumentEntity } from '@/components/data/DocumentsPanel'
import { FilterBar, SearchInput } from '@/components/data/Filters'
import { MiniStat } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader, PageHeader } from '@/components/ui/Card'
import { Checkbox, Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam, useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { complianceService } from '@/services/compliance.service'
import type { ComplianceDocType, ComplianceDocument, ComplianceStatus } from '@/types/compliance'
import { COMPLIANCE_DOC_TYPES } from '@/types/compliance'
import { ComplianceFormModal, ComplianceRenewModal } from './ComplianceFormModal'
import { ComplianceStatusBadge, docTypeLabel, expiryText } from './complianceShared'

/** The documents API accepts this entity type (see documents.routes.ts ENTITIES). */
const DOC_ENTITY: DocumentEntity = 'compliance_document'

export function CompliancePage() {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const { selectedBranchId, selectedBranch, allLabel } = useBranch()
  const branchParam = useBranchParam()
  const [searchParams, setSearchParams] = useSearchParams()
  const [docType, setDocType] = useState<ComplianceDocType | ''>('')
  const [status, setStatus] = useState<ComplianceStatus | ''>('')
  const [includeArchived, setIncludeArchived] = useState(false)
  const list = useListQuery([docType, status, includeArchived])
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ComplianceDocument | null>(null)
  const [renewTarget, setRenewTarget] = useState<ComplianceDocument | null>(null)
  const [detailId, setDetailId] = useState<string | null>(() => searchParams.get('id'))

  const canCreate = can('compliance.create')
  const canUpdate = can('compliance.update')
  const canDelete = can('compliance.delete')

  // Deep links from notifications: /compliance?id=<uuid>
  useEffect(() => {
    const id = searchParams.get('id')
    if (id) setDetailId(id)
  }, [searchParams])

  const query = useAsync(
    () =>
      complianceService.list({
        ...list.params,
        doc_type: docType || undefined,
        status: status || undefined,
        include_archived: includeArchived || undefined,
      }),
    [list.params.page, list.params.search, list.params.branch_id, docType, status, includeArchived],
  )
  const summary = useAsync(() => complianceService.summary(branchParam), [branchParam.branch_id])
  const detail = useAsync(() => (detailId ? complianceService.get(detailId) : Promise.resolve(null)), [detailId], !!detailId)

  const reloadAll = async () => {
    await Promise.all([query.reload(), summary.reload(), detailId ? detail.reload() : Promise.resolve()])
  }

  const scopeLabel = selectedBranchId === ALL_BRANCHES ? allLabel : (selectedBranch?.name ?? 'Branch')

  const openDetail = (id: string) => setDetailId(id)
  const closeDetail = () => {
    setDetailId(null)
    if (searchParams.get('id')) {
      const next = new URLSearchParams(searchParams)
      next.delete('id')
      setSearchParams(next, { replace: true })
    }
  }

  const openCreate = () => { setEditing(null); setFormOpen(true) }
  const openEdit = (row: ComplianceDocument) => { setEditing(row); setFormOpen(true) }

  const toggleArchive = async (row: ComplianceDocument) => {
    const archiving = !row.is_archived
    const ok = await confirm({
      title: archiving ? 'Archive this licence?' : 'Restore this licence?',
      message: archiving
        ? 'Archived records are hidden from the register and no longer raise expiry reminders.'
        : 'The record returns to the active register and expiry reminders resume.',
      confirmLabel: archiving ? 'Archive' : 'Restore',
    })
    if (!ok) return
    try {
      await complianceService.archive(row.id, archiving)
      toast.success(archiving ? 'Licence archived' : 'Licence restored', row.title)
      await reloadAll()
    } catch (err) {
      toast.error('Action failed', errorMessage(err))
    }
  }

  const remove = async (row: ComplianceDocument) => {
    const ok = await confirm({
      title: 'Delete licence record?',
      message: 'The record and its attached scans are removed permanently. Records that have been renewed cannot be deleted — archive them instead.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await complianceService.remove(row.id)
      toast.success('Licence deleted', row.title)
      if (detailId === row.id) closeDetail()
      await Promise.all([query.reload(), summary.reload()])
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  const rowActions = (row: ComplianceDocument) => (
    <Dropdown
      className="w-48"
      trigger={({ toggle }) => (
        <button
          type="button"
          onClick={(event) => { event.stopPropagation(); toggle() }}
          className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5"
          aria-label="Licence actions"
        >
          <MoreVertical className="size-4" />
        </button>
      )}
    >
      {(close) => (
        <div className="py-1.5" onClick={(event) => event.stopPropagation()}>
          <MenuItem icon={<Eye />} onClick={() => { close(); openDetail(row.id) }}>View & scans</MenuItem>
          {canUpdate && <MenuItem icon={<Pencil />} onClick={() => { close(); openEdit(row) }}>Edit</MenuItem>}
          {canUpdate && !row.is_archived && (
            <MenuItem icon={<RefreshCw />} onClick={() => { close(); setRenewTarget(row) }}>Renew</MenuItem>
          )}
          {canUpdate && (
            <MenuItem icon={row.is_archived ? <ArchiveRestore /> : <Archive />} onClick={() => { close(); void toggleArchive(row) }}>
              {row.is_archived ? 'Restore' : 'Archive'}
            </MenuItem>
          )}
          {canDelete && !row.renewed_to_id && (
            <>
              <div className="my-1 h-px bg-zinc-100 dark:bg-white/5" />
              <MenuItem icon={<Trash2 />} danger onClick={() => { close(); void remove(row) }}>Delete</MenuItem>
            </>
          )}
        </div>
      )}
    </Dropdown>
  )

  const columns: Column<ComplianceDocument>[] = [
    {
      key: 'title',
      header: 'Licence',
      render: (row) => (
        <div className="min-w-0">
          <p className="font-medium text-zinc-900 dark:text-white">{row.title}</p>
          <p className="text-xs text-zinc-500">{docTypeLabel(row.doc_type)}{row.reference_number ? ` · ${row.reference_number}` : ''}</p>
          <p className="text-xs text-zinc-400">{row.branch_name ?? 'Company-level'}</p>
        </div>
      ),
    },
    {
      key: 'issuing_authority',
      header: 'Authority',
      hideOnMobile: true,
      render: (row) => row.issuing_authority || '—',
    },
    {
      key: 'expires_on',
      header: 'Expires',
      render: (row) => (
        <div>
          <p className="text-zinc-900 dark:text-white">{row.expires_on ? formatDate(row.expires_on) : 'No expiry'}</p>
          {row.expires_on && <p className="text-xs text-zinc-500">{expiryText(row)}</p>}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <ComplianceStatusBadge doc={row} />,
    },
    {
      key: 'document_count',
      header: 'Scans',
      hideOnMobile: true,
      align: 'center',
      render: (row) => (row.document_count ? <Badge tone="info">{row.document_count}</Badge> : <span className="text-xs text-zinc-400">None</span>),
    },
    { key: 'actions', header: '', align: 'right', render: rowActions },
  ]

  const counts = summary.data
  const loadingSummary = summary.loading && !summary.data
  const upcoming = counts?.upcoming ?? []
  // Ignore the previous record while a different one loads.
  const d = detail.data && detail.data.id === detailId ? detail.data : null

  return (
    <>
      <PageHeader
        eyebrow={<Badge tone="wine" dot>{scopeLabel}</Badge>}
        title="Licences & Compliance"
        description="Excise, bottling, label, FSSAI, pollution and other statutory licences with expiry reminders. Company-level licences appear for every branch."
        actions={canCreate && (
          <Button icon={<Plus className="size-4" />} onClick={openCreate}>Add licence</Button>
        )}
      />

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <MiniStat
          label="Valid"
          value={String(counts?.valid ?? 0)}
          icon={<ShieldCheck />}
          tone="emerald"
          loading={loadingSummary}
          onClick={() => setStatus(status === 'valid' ? '' : 'valid')}
          active={status === 'valid'}
        />
        <MiniStat
          label="Expiring soon"
          value={String(counts?.expiring ?? 0)}
          icon={<CalendarClock />}
          tone="amber"
          loading={loadingSummary}
          hint="Within each licence's reminder window"
          onClick={() => setStatus(status === 'expiring' ? '' : 'expiring')}
          active={status === 'expiring'}
        />
        <MiniStat
          label="Expired"
          value={String(counts?.expired ?? 0)}
          icon={<ShieldX />}
          tone="red"
          loading={loadingSummary}
          hint={counts?.expired ? 'Renew immediately' : undefined}
          onClick={() => setStatus(status === 'expired' ? '' : 'expired')}
          active={status === 'expired'}
        />
      </div>

      {upcoming.length > 0 && (
        <Card className="mb-5">
          <CardHeader title="Next expiries" description="The five licences expiring soonest" />
          <ul className="divide-y divide-zinc-100 px-4 pb-2 dark:divide-white/5">
            {upcoming.map((row) => (
              <li key={row.id}>
                <button type="button" onClick={() => openDetail(row.id)} className="flex w-full items-center justify-between gap-3 py-2.5 text-left">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-zinc-900 dark:text-white">{row.title}</p>
                    <p className="truncate text-xs text-zinc-500">{row.branch_name ?? 'Company-level'} · {formatDate(row.expires_on)}</p>
                  </div>
                  <ComplianceStatusBadge doc={row} />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="overflow-hidden">
        <FilterBar>
          <SearchInput value={list.search} onChange={list.setSearch} placeholder="Search title, licence no., authority" />
          <Select value={docType} onChange={(e) => setDocType(e.target.value as ComplianceDocType | '')} wrapperClassName="sm:w-52" aria-label="Type">
            <option value="">All types</option>
            {COMPLIANCE_DOC_TYPES.map((type) => <option key={type} value={type}>{docTypeLabel(type)}</option>)}
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value as ComplianceStatus | '')} wrapperClassName="sm:w-40" aria-label="Status">
            <option value="">All statuses</option>
            <option value="valid">Valid</option>
            <option value="expiring">Expiring soon</option>
            <option value="expired">Expired</option>
          </Select>
          <Checkbox checked={includeArchived} onChange={setIncludeArchived} label="Show archived" />
        </FilterBar>

        <DataTable
          columns={columns}
          rows={query.data?.data}
          rowKey={(row) => row.id}
          loading={query.loading}
          error={query.error}
          onRetry={query.reload}
          onRowClick={(row) => openDetail(row.id)}
          rowClassName={(row) => (row.is_archived ? 'opacity-60' : undefined)}
          pagination={
            query.data
              ? { page: query.data.pagination.page, pageSize: query.data.pagination.pageSize, total: query.data.pagination.total, onChange: list.setPage }
              : undefined
          }
          empty={{
            icon: <ShieldCheck />,
            title: 'No licences found',
            description: 'Record statutory licences and registrations to get reminders before they expire.',
            action: canCreate && <Button icon={<Plus className="size-4" />} onClick={openCreate}>Add licence</Button>,
          }}
        />
      </Card>

      <ComplianceFormModal
        open={formOpen}
        doc={editing}
        defaultBranchId={selectedBranchId === ALL_BRANCHES ? undefined : selectedBranchId}
        onClose={() => setFormOpen(false)}
        onSaved={async (saved) => {
          setFormOpen(false)
          toast.success(editing ? 'Licence updated' : 'Licence added', saved.title)
          await reloadAll()
        }}
      />

      <ComplianceRenewModal
        doc={renewTarget}
        onClose={() => setRenewTarget(null)}
        onRenewed={async (renewed) => {
          setRenewTarget(null)
          toast.success('Licence renewed', renewed.expires_on ? `Valid until ${formatDate(renewed.expires_on)}` : renewed.title)
          if (detailId) setDetailId(renewed.id)
          await Promise.all([query.reload(), summary.reload()])
        }}
      />

      <Modal
        open={!!detailId}
        onClose={closeDetail}
        title={d?.title ?? 'Licence'}
        description={d ? `${docTypeLabel(d.doc_type)} · ${d.branch_name ?? 'Company-level'}` : undefined}
        size="lg"
        footer={d && (
          <>
            {canUpdate && <Button variant="ghost" icon={<Pencil className="size-4" />} onClick={() => openEdit(d)}>Edit</Button>}
            {canUpdate && !d.is_archived && (
              <Button icon={<RefreshCw className="size-4" />} onClick={() => setRenewTarget(d)}>Renew</Button>
            )}
          </>
        )}
      >
        {!d && !detail.error ? (
          <p className="text-sm text-zinc-500">Loading…</p>
        ) : detail.error ? (
          <p className="text-sm text-red-600">{errorMessage(detail.error)}</p>
        ) : d ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <ComplianceStatusBadge doc={d} />
              {d.renewed_to_id && (
                <button type="button" className="text-xs font-medium text-wine-600 hover:underline" onClick={() => setDetailId(d.renewed_to_id)}>
                  Superseded — view renewal
                </button>
              )}
            </div>
            {d.status !== 'valid' && !d.is_archived && (
              <div className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <span>{d.status === 'expired' ? 'This licence has expired. Renew it and upload the new certificate.' : `Renewal due — expires ${expiryText(d)}.`}</span>
              </div>
            )}
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <Field label="Licence / reference no." value={d.reference_number} />
              <Field label="Issuing authority" value={d.issuing_authority} />
              <Field label="Issued on" value={d.issued_on ? formatDate(d.issued_on) : null} />
              <Field label="Valid from" value={d.valid_from ? formatDate(d.valid_from) : null} />
              <Field label="Expires on" value={d.expires_on ? formatDate(d.expires_on) : 'No expiry'} />
              <Field label="Reminder" value={`${d.renewal_lead_days} days before expiry`} />
              <Field label="Recorded by" value={d.created_by_name} />
              <Field label="Last updated" value={formatDate(d.updated_at)} />
              {d.notes && <Field label="Notes" value={d.notes} wide />}
            </dl>
            {d.history.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Renewal history</p>
                <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-100 dark:divide-white/5 dark:border-white/5">
                  {d.history.map((item) => (
                    <li key={item.id}>
                      <button type="button" onClick={() => setDetailId(item.id)} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm">
                        <span className="min-w-0 truncate">
                          {item.reference_number || item.title}
                          <span className="text-xs text-zinc-500"> · {item.valid_from ? formatDate(item.valid_from) : '—'} to {item.expires_on ? formatDate(item.expires_on) : 'no expiry'}</span>
                        </span>
                        <Badge tone="neutral">Previous</Badge>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <DocumentsPanel entityType={DOC_ENTITY} entityId={d.id} canEdit={canUpdate || canCreate} docType="licence" title="Licence scans" />
          </div>
        ) : null}
      </Modal>
    </>
  )
}

function Field({ label, value, wide }: { label: string; value: string | null | undefined; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <dt className="text-xs text-zinc-500 dark:text-zinc-400">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line text-zinc-900 dark:text-white">{value || '—'}</dd>
    </div>
  )
}
