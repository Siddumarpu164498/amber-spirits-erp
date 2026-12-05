import { Download, UploadCloud } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Checkbox, Input, Select } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/context/ToastContext'
import { ApiError, download, errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { depotOutletService } from '@/services/depot-outlet.service'
import type {
  DepotOutletBulkPreview,
  DepotOutletBulkProgress,
  DepotOutletColumnMapping,
  DepotOutletImportJob,
} from '@/types/depot-outlet'

type Step = 'pick' | 'map' | 'running' | 'done'

export function BulkImportModal({
  open,
  onClose,
  onCompleted,
  spreadsheetId,
}: {
  open: boolean
  onClose: () => void
  onCompleted: () => void
  spreadsheetId?: string
}) {
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [step, setStep] = useState<Step>('pick')
  const [uploading, setUploading] = useState(false)
  const [starting, setStarting] = useState(false)
  const [force, setForce] = useState(false)
  const [syncProducts, setSyncProducts] = useState(true)
  const [duplicatePolicy, setDuplicatePolicy] = useState<'skip' | 'insert'>('skip')
  const [preview, setPreview] = useState<DepotOutletBulkPreview | null>(null)
  const [mapping, setMapping] = useState<DepotOutletColumnMapping>({})
  const [job, setJob] = useState<DepotOutletImportJob | null>(null)
  const [progress, setProgress] = useState<DepotOutletBulkProgress | null>(null)

  useEffect(() => {
    if (!open) {
      setStep('pick')
      setPreview(null)
      setMapping({})
      setJob(null)
      setProgress(null)
      setForce(false)
      setUploading(false)
      setStarting(false)
    }
  }, [open])

  useEffect(() => {
    if (!job?.id || (step !== 'running' && step !== 'done')) return
    let cancelled = false
    const tick = async () => {
      try {
        const fresh = await depotOutletService.bulkJob(job.id)
        if (cancelled) return
        setJob(fresh)
        setProgress(fresh.progress)
        if (['completed', 'partially_completed', 'failed', 'cancelled'].includes(fresh.status)) {
          setStep('done')
          if (fresh.status !== 'failed') onCompleted()
        }
      } catch {
        /* ignore transient poll errors */
      }
    }
    void tick()
    const id = window.setInterval(() => void tick(), 1500)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [job?.id, step, onCompleted])

  const onPickFile = async (file: File) => {
    setUploading(true)
    try {
      const data = await depotOutletService.bulkUpload(file, { force, spreadsheet_id: spreadsheetId })
      setPreview(data)
      setMapping(data.suggested_mapping)
      setStep('map')
      toast.success('File uploaded', `${data.file_name} — preview ready`)
    } catch (err) {
      const message = errorMessage(err)
      if (err instanceof ApiError && err.status === 409) {
        toast.error('Already imported', `${message} Turn on Force re-import and try again.`)
      } else {
        toast.error('Upload failed', message)
      }
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const onChangeSheet = async (sheet: string) => {
    if (!preview) return
    try {
      const data = await depotOutletService.bulkChangeSheet(preview.job_id, sheet)
      setPreview((prev) =>
        prev
          ? {
              ...prev,
              sheet_name: data.sheet_name,
              sheet_names: data.sheet_names,
              headers: data.headers,
              preview_rows: data.preview_rows,
              suggested_mapping: data.suggested_mapping,
              import_mode: data.import_mode,
              header_row: data.header_row,
            }
          : prev,
      )
      setMapping(data.suggested_mapping)
    } catch (err) {
      toast.error('Could not change sheet', errorMessage(err))
    }
  }

  const onStart = async () => {
    if (!preview) return
    setStarting(true)
    try {
      const started = await depotOutletService.bulkStart(preview.job_id, {
        column_mapping: mapping,
        duplicate_policy: duplicatePolicy,
        sync_products: syncProducts,
        batch_size: 5000,
      })
      setJob(started)
      setProgress(started.progress)
      setStep('running')
      toast.success('Import started', 'Processing in the background — you can keep using the app.')
    } catch (err) {
      toast.error('Could not start import', errorMessage(err))
    } finally {
      setStarting(false)
    }
  }

  const pct = progress?.progress_pct ?? 0

  return (
    <Modal
      open={open}
      onClose={() => {
        if (step === 'running') return
        onClose()
      }}
      title="Bulk Excel Import"
      description="Upload large competitor outlet sheets (100,000+ rows). Preview, map columns, then import in batches."
      size="xl"
      locked={step === 'running' || uploading || starting}
      footer={
        <>
          {step === 'done' && progress && progress.failed > 0 && job ? (
            <Button
              variant="outline"
              onClick={() => void download(`/depot-outlet/bulk/jobs/${job.id}/errors.csv`, `import-errors-${job.id.slice(0, 8)}.csv`)}
            >
              <Download className="size-4" />
              Download failed rows
            </Button>
          ) : null}
          <Button variant="outline" disabled={step === 'running'} onClick={onClose}>
            {step === 'done' || step === 'running' ? 'Close' : 'Cancel'}
          </Button>
          {step === 'pick' && (
            <Button loading={uploading} onClick={() => fileRef.current?.click()}>
              <UploadCloud className="size-4" />
              Choose Excel
            </Button>
          )}
          {step === 'map' && (
            <Button loading={starting} onClick={() => void onStart()}>
              Start import
            </Button>
          )}
        </>
      }
    >
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void onPickFile(file)
        }}
      />

      {step === 'pick' && (
        <div className="space-y-4">
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-zinc-300 bg-zinc-50 px-6 py-12 text-center transition hover:border-wine-500 hover:bg-wine-50/40 dark:border-zinc-700 dark:bg-zinc-800/40"
          >
            <UploadCloud className="size-10 text-wine-600" />
            <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
              Drop or choose .csv / .xlsx (preferred: CSV for 1L+ rows)
            </p>
            <p className="max-w-md text-xs text-zinc-500">
              Streaming server import in 5,000-row batches — resumable if a job fails mid-way.
            </p>
          </button>
          <Checkbox
            checked={force}
            onChange={setForce}
            label="Force re-import if this exact file was imported before"
          />
        </div>
      )}

      {step === 'map' && preview && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone="wine">{preview.file_name}</Badge>
            <Badge tone="neutral">{formatNumber(Math.round(preview.file_size / 1024))} KB</Badge>
            <Select
              aria-label="Sheet"
              value={preview.sheet_name}
              onChange={(e) => void onChangeSheet(e.target.value)}
              wrapperClassName="sm:w-48"
            >
              {preview.sheet_names.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </div>

          {preview.import_mode === 'segment_matrix' ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100">
              This sheet is <strong>competitor segment sales</strong> (brands across columns). We auto-map{' '}
              <strong>Depot</strong> and <strong>Outlet Code</strong> and import one row per brand column with sales
              value. Product Code / Cases are not required for this layout.
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            {preview.fields.map((field) => (
              <Select
                key={field.key}
                label={`${field.label}${field.required ? ' *' : ''}`}
                value={mapping[field.key] ?? ''}
                onChange={(e) =>
                  setMapping((m) => ({ ...m, [field.key]: e.target.value || null }))
                }
              >
                <option value="">— Not mapped —</option>
                {preview.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </Select>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Duplicate policy"
              value={duplicatePolicy}
              onChange={(e) => setDuplicatePolicy(e.target.value as 'skip' | 'insert')}
            >
              <option value="skip">Skip exact duplicates (never overwrite)</option>
              <option value="insert">Always append new rows</option>
            </Select>
            <div className="flex items-end pb-2">
              <Checkbox
                checked={syncProducts}
                onChange={setSyncProducts}
                label="Also add unique product codes to Product Management (skip existing SKUs)"
              />
            </div>
          </div>

          <div>
            <p className="mb-2 text-sm font-semibold text-zinc-800 dark:text-zinc-100">Preview (first 10 rows)</p>
            <div className="max-h-56 overflow-auto rounded-xl border border-zinc-200 dark:border-zinc-700">
              <table className="min-w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-sky-50 dark:bg-sky-950/40">
                    {preview.headers.map((h) => (
                      <th key={h} className="border border-zinc-300 px-2 py-1 text-left dark:border-zinc-600">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.preview_rows.map((row, i) => (
                    <tr key={i}>
                      {preview.headers.map((h) => (
                        <td key={h} className="border border-zinc-300 px-2 py-1 dark:border-zinc-600">
                          {row[h] ?? ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {(step === 'running' || step === 'done') && progress && (
        <div className="space-y-4">
          <div>
            <div className="mb-1 flex items-center justify-between text-sm">
              <span className="font-medium capitalize text-zinc-700 dark:text-zinc-200">{progress.status.replace(/_/g, ' ')}</span>
              <span className="tabular-nums text-zinc-500">{pct}%</span>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-wine-600 to-wine-500 transition-all duration-500"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat label="Total records" value={progress.total_records} />
            <Stat label="Processed" value={progress.processed} />
            <Stat label="Successful" value={progress.successful} tone="success" />
            <Stat label="Duplicates" value={progress.duplicates} tone="warning" />
            <Stat label="Failed" value={progress.failed} tone="danger" />
            <Stat label="Remaining" value={progress.remaining ?? Math.max(0, progress.total_records - progress.processed)} />
            <Stat label="Products created" value={progress.products_created} tone="info" />
            <Stat label="Batch size" value={progress.batch_size ?? 5000} />
          </div>
          {(progress.started_at || progress.completed_at) && (
            <p className="text-xs text-zinc-500">
              {progress.started_at ? `Started: ${progress.started_at}` : null}
              {progress.completed_at ? ` · Completed: ${progress.completed_at}` : null}
            </p>
          )}

          {job?.error_message && (
            <Input label="Error" value={job.error_message} readOnly />
          )}

          {step === 'done' && (
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              Import finished. Outlet rows are searchable on this page; unique product codes were
              {syncProducts ? ' synced to Product Management (existing SKUs skipped).' : ' not synced to Product Management.'}
            </p>
          )}
        </div>
      )}
    </Modal>
  )
}

function Stat({
  label,
  value,
  tone = 'neutral',
}: {
  label: string
  value: number
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info'
}) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-800/50">
      <p className="text-[11px] uppercase tracking-wide text-zinc-500">{label}</p>
      <p className="mt-0.5 text-lg font-bold tabular-nums text-zinc-900 dark:text-white">
        <Badge tone={tone}>{formatNumber(value)}</Badge>
      </p>
    </div>
  )
}
