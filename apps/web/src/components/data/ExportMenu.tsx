import { Download, FileSpreadsheet, FileText, FileType, Printer, Sheet } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { useToast } from '@/context/ToastContext'
import { errorMessage } from '@/lib/api'
import { exportToCsv, exportToExcel, exportToPdf, exportToWord, printTable, type ExportColumn, type ExportMeta } from '@/lib/export'

/**
 * Export button for tables. `load` returns the rows to export: usually the full filtered result
 * fetched again with a large page size, so exports are not limited to the visible page.
 */
export function ExportMenu<T>({
  meta,
  columns,
  load,
  disabled,
}: {
  meta: ExportMeta
  columns: ExportColumn<T>[]
  load: () => Promise<T[]>
  disabled?: boolean
}) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)

  const run = async (kind: 'xlsx' | 'pdf' | 'doc' | 'csv' | 'print') => {
    setBusy(true)
    try {
      const rows = await load()
      if (!rows.length) {
        toast.info('Nothing to export', 'No rows match the current filters.')
        return
      }
      if (kind === 'xlsx') await exportToExcel(meta, columns, rows)
      else if (kind === 'pdf') await exportToPdf(meta, columns, rows)
      else if (kind === 'doc') exportToWord(meta, columns, rows)
      else if (kind === 'csv') exportToCsv(meta, columns, rows)
      else printTable(meta, columns, rows)
    } catch (err) {
      toast.error('Export failed', errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dropdown
      className="w-52"
      trigger={({ toggle }) => (
        <Button variant="outline" icon={<Download className="size-4" />} onClick={toggle} loading={busy} disabled={disabled}>
          Export <span className="sr-only">formats</span>
        </Button>
      )}
    >
      {(close) => (
        <div className="py-1.5">
          <MenuItem icon={<FileSpreadsheet />} onClick={() => { close(); void run('xlsx') }}>Excel (.xlsx)</MenuItem>
          <MenuItem icon={<FileText />} onClick={() => { close(); void run('pdf') }}>PDF (.pdf)</MenuItem>
          <MenuItem icon={<FileType />} onClick={() => { close(); void run('doc') }}>Word (.doc)</MenuItem>
          <MenuItem icon={<Sheet />} onClick={() => { close(); void run('csv') }}>CSV (.csv)</MenuItem>
          <MenuItem icon={<Printer />} onClick={() => { close(); void run('print') }}>Print</MenuItem>
        </div>
      )}
    </Dropdown>
  )
}
