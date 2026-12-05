import { FileSpreadsheet } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'

export function ExcelTab() {
  return (
    <Card className="p-6 sm:p-8">
      <div className="mx-auto max-w-xl text-center">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl bg-wine-50 text-wine-700 dark:bg-wine-500/10 dark:text-wine-300">
          <FileSpreadsheet className="size-6" />
        </div>
        <h3 className="text-lg font-semibold text-zinc-900 dark:text-white">Stock import & reconciliation</h3>
        <p className="mt-2 text-sm text-zinc-500">
          Use Excel Management to download templates, import stock opening balances, and reconcile sheet quantities against live inventory.
          Import movements appear here under Movements as type <strong>import</strong>.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link to="/excel">
            <Button icon={<FileSpreadsheet className="size-4" />}>Open Excel Management</Button>
          </Link>
          <Link to="/reports">
            <Button variant="outline">Browse Reports</Button>
          </Link>
        </div>
      </div>
    </Card>
  )
}
