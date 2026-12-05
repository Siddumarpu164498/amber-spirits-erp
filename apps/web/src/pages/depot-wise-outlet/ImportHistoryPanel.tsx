import { Download, History, RefreshCw, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/context/ToastContext'
import { download, errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { depotOutletService } from '@/services/depot-outlet.service'
import type { DepotOutletImportJob } from '@/types/depot-outlet'

function statusTone(status: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'wine' {
  if (status === 'completed') return 'success'
  if (status === 'partially_completed' || status === 'processing' || status === 'queued') return 'warning'
  if (status === 'failed' || status === 'cancelled') return 'danger'
  return 'neutral'
}

export function ImportHistoryPanel({
  open,
  onClose,
  canResume,
}: {
  open: boolean
  onClose: () => void
  canResume: boolean
}) {
  const toast = useToast()
  const [loading, setLoading] = useState(false)
  const [resumingId, setResumingId] = useState<string | null>(null)
  const [jobs, setJobs] = useState<DepotOutletImportJob[]>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const pageSize = 10

  const load = useCallback(async (p = page) => {
    setLoading(true)
    try {
      const res = await depotOutletService.bulkHistory({ page: p, pageSize })
      setJobs(res.data)
      setTotal(res.pagination.total)
      setPage(res.pagination.page)
    } catch (err) {
      toast.error('Could not load import history', errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [page, toast])

  useEffect(() => {
    if (open) void load(1)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const onResume = async (jobId: string) => {
    setResumingId(jobId)
    try {
      await depotOutletService.bulkResume(jobId)
      toast.success('Import resumed', 'Processing continues from the last saved row')
      await load(page)
    } catch (err) {
      toast.error('Resume failed', errorMessage(err))
    } finally {
      setResumingId(null)
    }
  }

  const pages = Math.max(1, Math.ceil(total / pageSize))

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import history"
      description="Bulk CSV/XLSX jobs with progress, duplicates, failures, and resume."
      size="xl"
      footer={
        <>
          <Button variant="outline" loading={loading} onClick={() => void load(page)}>
            <RefreshCw className="size-4" />
            Refresh
          </Button>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {!jobs.length && !loading ? (
          <Card className="p-6 text-center text-sm text-zinc-500">No import jobs yet.</Card>
        ) : null}
        {jobs.map((job) => {
          const p = job.progress
          const remaining = Math.max(0, (p?.total_records ?? job.total_rows) - (p?.processed ?? job.processed_rows))
          const canResumeJob = canResume && (job.status === 'failed' || job.status === 'cancelled')
          return (
            <Card key={job.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-50">{job.file_name}</p>
                  <p className="mt-0.5 text-xs text-zinc-500">
                    Job {job.id.slice(0, 8)}
                    {job.sheet_name ? ` · ${job.sheet_name}` : ''}
                  </p>
                </div>
                <Badge tone={statusTone(job.status)}>{job.status.replace(/_/g, ' ')}</Badge>
              </div>

              <div className="h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-700">
                <div
                  className="h-full rounded-full bg-wine-600 transition-all"
                  style={{ width: `${Math.min(100, p?.progress_pct ?? 0)}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4 lg:grid-cols-7">
                <Stat label="Total" value={p?.total_records ?? job.total_rows} />
                <Stat label="Processed" value={p?.processed ?? job.processed_rows} />
                <Stat label="Imported" value={p?.successful ?? job.success_rows} tone="success" />
                <Stat label="Duplicates" value={p?.duplicates ?? job.duplicate_rows} tone="warning" />
                <Stat label="Failed" value={p?.failed ?? job.failed_rows} tone="danger" />
                <Stat label="Remaining" value={remaining} />
                <Stat label="Progress" value={`${p?.progress_pct ?? 0}%`} />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
                <span>
                  {p?.started_at ? `Started ${p.started_at}` : 'Not started'}
                  {p?.completed_at ? ` · Completed ${p.completed_at}` : ''}
                </span>
                <div className="flex flex-wrap gap-2">
                  {(p?.failed ?? job.failed_rows) > 0 ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void download(
                          `/depot-outlet/bulk/jobs/${job.id}/errors.csv`,
                          `import-errors-${job.id.slice(0, 8)}.csv`,
                        )
                      }
                    >
                      <Download className="size-3.5" />
                      Failed rows
                    </Button>
                  ) : null}
                  {canResumeJob ? (
                    <Button
                      size="sm"
                      loading={resumingId === job.id}
                      onClick={() => void onResume(job.id)}
                    >
                      <RotateCcw className="size-3.5" />
                      Resume
                    </Button>
                  ) : null}
                </div>
              </div>
              {job.error_message ? (
                <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                  {job.error_message}
                </p>
              ) : null}
            </Card>
          )
        })}

        {pages > 1 ? (
          <div className="flex items-center justify-between pt-2 text-sm">
            <span className="text-zinc-500">
              Page {page} of {pages} · {formatNumber(total)} jobs
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1 || loading}
                onClick={() => void load(page - 1)}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= pages || loading}
                onClick={() => void load(page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  )
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string
  value: string | number
  tone?: 'success' | 'warning' | 'danger'
}) {
  const color =
    tone === 'success'
      ? 'text-emerald-700 dark:text-emerald-300'
      : tone === 'warning'
        ? 'text-amber-700 dark:text-amber-300'
        : tone === 'danger'
          ? 'text-rose-700 dark:text-rose-300'
          : 'text-zinc-800 dark:text-zinc-100'
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wide text-zinc-500">{label}</p>
      <p className={`font-semibold tabular-nums ${color}`}>
        {typeof value === 'number' ? formatNumber(value) : value}
      </p>
    </div>
  )
}

export function ImportHistoryButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="outline" onClick={onClick}>
      <History className="size-4" />
      Import History
    </Button>
  )
}
