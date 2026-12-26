import { useState } from 'react'
import { Trash2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Pagination } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { formatDateTime, formatNumber } from '@/lib/format'
import { stockWorkingService } from '@/services/stock-working.service'
import type { ImportHistoryRow } from '@/types/stock-working'
import type { ReportConfig } from './reports'

const PAGE_SIZE = 15

export function DeleteUploadDialog({
  report,
  open,
  onClose,
  onDeleted,
}: {
  report: ReportConfig
  open: boolean
  onClose: () => void
  onDeleted: () => void
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const [page, setPage] = useState(1)
  const [removing, setRemoving] = useState<string | null>(null)
  const history = useAsync(() => stockWorkingService.imports(report.slug, page, PAGE_SIZE), [report.slug, page, open], open)

  const removeUpload = async (row: ImportHistoryRow) => {
    const ok = await confirm({
      title: `Delete data from “${row.original_filename}”?`,
      message: `Every record still linked to this upload is removed from ${report.title}. Rows you typed manually are not affected. This cannot be undone.`,
      confirmLabel: 'Delete uploaded data',
      danger: true,
    })
    if (!ok) return
    setRemoving(row.id)
    try {
      const result = await stockWorkingService.deleteImportData(report.slug, row.id)
      toast.success(
        result.deleted ? `${formatNumber(result.deleted)} records deleted` : 'No records left from this upload',
        result.filename,
      )
      onDeleted()
      await history.reload()
    } catch (error) {
      toast.error('Could not delete upload data', errorMessage(error))
    } finally {
      setRemoving(null)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title="Delete uploaded data"
      description="Pick an Excel upload to remove its records from the database — the same way Upload Excel adds them."
    >
      {history.error ? (
        <ErrorState message={errorMessage(history.error)} onRetry={history.reload} />
      ) : history.loading && !history.data ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : !history.data?.data.length ? (
        <EmptyState icon={<Upload />} title="Nothing uploaded yet" description="Use Upload Excel first; imports you can delete will appear here." />
      ) : (
        <div className="space-y-3">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="text-left text-xs font-semibold text-zinc-500">
                <tr>
                  <th className="py-2 pr-3">File</th>
                  <th className="py-2 pr-3">Imported</th>
                  <th className="py-2 pr-3 text-right">Rows added</th>
                  <th className="py-2 text-right">Delete</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-white/5">
                {history.data.data.map((row) => (
                  <tr key={row.id}>
                    <td className="max-w-[280px] py-2 pr-3">
                      <span className="block truncate font-medium text-zinc-900 dark:text-white" title={row.original_filename}>
                        {row.original_filename}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-zinc-600 dark:text-zinc-300">
                      {formatDateTime(row.committed_at)}
                      {row.uploaded_by_name && <span className="block text-xs text-zinc-500">{row.uploaded_by_name}</span>}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(row.inserted_count)}</td>
                    <td className="py-2 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        icon={<Trash2 />}
                        loading={removing === row.id}
                        disabled={removing !== null && removing !== row.id}
                        onClick={() => removeUpload(row)}
                        className="border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400"
                      >
                        Delete data
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={PAGE_SIZE} total={history.data.pagination.total} onChange={setPage} />
        </div>
      )}
    </Modal>
  )
}