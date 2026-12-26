import { useState } from 'react'
import { Download, History } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Pagination } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { formatDateTime, formatNumber } from '@/lib/format'
import { stockWorkingService } from '@/services/stock-working.service'
import type { ImportHistoryRow } from '@/types/stock-working'
import type { ReportConfig } from './reports'

const PAGE_SIZE = 15
const MODE: Record<ImportHistoryRow['import_mode'], string> = { append: 'Added', update: 'Updated', replace: 'Replaced' }

export function ImportHistoryDialog({ report, open, onClose }: { report: ReportConfig; open: boolean; onClose: () => void }) {
  const toast = useToast()
  const [page, setPage] = useState(1)
  const [downloading, setDownloading] = useState<string | null>(null)
  const history = useAsync(() => stockWorkingService.imports(report.slug, page, PAGE_SIZE), [report.slug, page, open], open)

  const download = async (row: ImportHistoryRow) => {
    setDownloading(row.id)
    try {
      await stockWorkingService.downloadImportFile(report.slug, row)
    } catch (error) {
      toast.error('Download failed', errorMessage(error))
    } finally {
      setDownloading(null)
    }
  }

  return (
    <Modal open={open} onClose={onClose} size="xl" title="Upload history" description={`Excel files imported into ${report.title}`}>
      {history.error ? (
        <ErrorState message={errorMessage(history.error)} onRetry={history.reload} />
      ) : history.loading && !history.data ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : !history.data?.data.length ? (
        <EmptyState icon={<History />} title="No files imported yet" description="Files you upload with “Upload Excel” are listed here." />
      ) : (
        <div className="space-y-3">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs font-semibold text-zinc-500">
                <tr>
                  <th className="py-2 pr-3">File</th>
                  <th className="py-2 pr-3">Imported</th>
                  <th className="py-2 pr-3 text-right">Added</th>
                  <th className="py-2 pr-3 text-right">Updated</th>
                  <th className="py-2 pr-3 text-right">Skipped</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-white/5">
                {history.data.data.map((row) => (
                  <tr key={row.id}>
                    <td className="max-w-[260px] py-2 pr-3">
                      <span className="block truncate font-medium text-zinc-900 dark:text-white" title={row.original_filename}>
                        {row.original_filename}
                      </span>
                      <span className="text-xs text-zinc-500">
                        {MODE[row.import_mode]}
                        {row.replaced_count ? ` · ${formatNumber(row.replaced_count)} old records replaced` : ''}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-zinc-600 dark:text-zinc-300">
                      {formatDateTime(row.committed_at)}
                      {row.uploaded_by_name && <span className="block text-xs text-zinc-500">{row.uploaded_by_name}</span>}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(row.inserted_count)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(row.updated_count)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums" title="Already saved + rows with problems">
                      {formatNumber(row.duplicate_count + row.invalid_count)}
                    </td>
                    <td className="py-2 text-right">
                      {row.has_file && (
                        <Button variant="ghost" size="sm" icon={<Download />} loading={downloading === row.id} onClick={() => download(row)}>
                          Original file
                        </Button>
                      )}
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
