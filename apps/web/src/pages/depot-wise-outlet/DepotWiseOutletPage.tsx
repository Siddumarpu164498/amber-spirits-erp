import { UploadCloud } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { PageHeader } from '@/components/ui/Card'
import { useAuth } from '@/context/AuthContext'
import { BulkImportModal } from './BulkImportModal'
import { ImportHistoryButton, ImportHistoryPanel } from './ImportHistoryPanel'
import { SpreadsheetWorkbench } from './SpreadsheetWorkbench'

export function DepotWiseOutletPage() {
  const { can } = useAuth()
  const canCreate = can('depot_outlet.create')
  const canUpdate = can('depot_outlet.update')
  const canDelete = can('depot_outlet.delete')

  const [bulkOpen, setBulkOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [activeSheetId, setActiveSheetId] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  return (
    <div className="space-y-4">
      <PageHeader
        title="Depot Wise Outlet"
        description="Competitor spreadsheet — search, filters, smart MRP, bulk import, and Excel-style sheet editing."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ImportHistoryButton onClick={() => setHistoryOpen(true)} />
            {canCreate ? (
              <Button onClick={() => setBulkOpen(true)}>
                <UploadCloud className="size-4" />
                Bulk Import
              </Button>
            ) : null}
          </div>
        }
      />

      <SpreadsheetWorkbench
        key={reloadKey}
        canCreate={canCreate}
        canUpdate={canUpdate}
        canDelete={canDelete}
        onOpenBulk={(spreadsheetId) => {
          setActiveSheetId(spreadsheetId)
          setBulkOpen(true)
        }}
      />

      <BulkImportModal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        onCompleted={() => {
          setReloadKey((k) => k + 1)
        }}
        spreadsheetId={activeSheetId ?? undefined}
      />
      <ImportHistoryPanel
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        canResume={canCreate}
      />
    </div>
  )
}
