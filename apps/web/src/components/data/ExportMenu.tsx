import { Download, FileSpreadsheet, FileText, Printer } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { useToast } from '@/context/ToastContext'
import { errorMessage } from '@/lib/api'
import { exportToExcel, exportToPdf, printTable, type ExportColumn, type ExportMeta } from '@/lib/export'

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

  const run = async (kind: 'xlsx' | 'pdf' | 'print') => {
    setBusy(true)
    try {
      const rows = await load()
      if (!rows.length) {
        toast.info('Nothing to export', 'No rows match the current filters.')
        return
      }
      if (kind === 'xlsx') await exportToExcel(meta, columns, rows)
      else if (kind === 'pdf') await exportToPdf(meta, columns, rows)
      else printTable(meta, columns, rows)
    } catch (err) {
      toast.error('Export failed', errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dropdown
      className="w-48"
      trigger={({ toggle }) => (
        <Button variant="outline" icon={<Download className="size-4" />} onClick={toggle} loading={busy} disabled={disabled}>
          Export
        </Button>
      )}
    >
      {(close) => (
        <div className="py-1.5">
          <MenuItem icon={<FileSpreadsheet />} onClick={() => { close(); void run('xlsx') }}>Excel (.xlsx)</MenuItem>
          <MenuItem icon={<FileText />} onClick={() => { close(); void run('pdf') }}>PDF</MenuItem>
          <MenuItem icon={<Printer />} onClick={() => { close(); void run('print') }}>Print</MenuItem>
        </div>
      )}
    </Dropdown>
  )
}
