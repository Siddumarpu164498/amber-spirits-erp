import { Upload } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import type { ImportType } from '@/types/excel'

// The wizard lives with the Excel page; load it only when someone opens an import.
const ImportWizard = lazy(() => import('@/pages/excel/ExcelPage').then((m) => ({ default: m.ImportWizard })))

/** Permission needed to import each type — mirrors IMPORT_PERMISSIONS in the API. */
const IMPORT_PERMISSION: Record<ImportType, string | string[]> = {
  sales: 'sales.create',
  stock: 'inventory.update',
  purchases: 'purchases.create',
  expenses: 'expenses.create',
  attendance: 'attendance.update',
  payments: 'payments.create',
  suppliers: 'suppliers.create',
  products: 'products.create',
  customers: 'customers.create',
  employees: 'employees.create',
  cheques: 'cheques.create',
  vehicles: 'vehicles.create',
  fuel_logs: 'vehicles.update',
  maintenance: ['vehicles.create', 'vehicles.update'],
  batches: 'batches.create',
  sales_targets: 'sales_targets.update',
}

/**
 * "Import" button shown next to "Export" on module pages. Opens the Excel import wizard preset to
 * this data type: download the template first, fill it, upload, validate, import.
 */
export function ImportButton({ type, title, onImported }: { type: ImportType; title: string; onImported?: () => void }) {
  const { can } = useAuth()
  const [open, setOpen] = useState(false)
  const [imported, setImported] = useState(false)
  const needed = IMPORT_PERMISSION[type]
  if (!(Array.isArray(needed) ? needed : [needed]).every((p) => can(p))) return null

  const close = () => {
    setOpen(false)
    if (!imported) return
    setImported(false)
    // Show the new records: use the page's own refresh when given, otherwise reload the view.
    if (onImported) onImported()
    else window.location.reload()
  }

  return (
    <>
      <Button variant="outline" icon={<Upload className="size-4" />} onClick={() => setOpen(true)}>
        Import
      </Button>
      <Modal open={open} onClose={close} title={`Import ${title}`} size="xl">
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          {open && <ImportWizard fixedType={type} onImported={() => setImported(true)} />}
        </Suspense>
      </Modal>
    </>
  )
}
