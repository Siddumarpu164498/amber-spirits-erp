import { useCallback, useState } from 'react'
import { PageHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { PackingContiDashboard } from './components/PackingContiDashboard'
import { PackingMonthPicker } from './components/PackingMonthPicker'
import { PackingMonthWorkbook } from './components/PackingMonthWorkbook'
import { DEFAULT_PACKING_MONTH, getPackingMonth, PACKING_STATEMENT_YEAR } from './lib/packing-months'

type Tab = 'reports' | 'workbook'

export function PackingMaterialStatementsPage() {
  const [tab, setTab] = useState<Tab>('reports')
  const [month, setMonth] = useState(DEFAULT_PACKING_MONTH)
  const [dirty, setDirty] = useState(false)
  const config = getPackingMonth(month)

  const handleMonthChange = useCallback(
    (next: number) => {
      if (next === month) return
      if (dirty) {
        const leave = window.confirm(
          'You have unsaved changes in this month’s workbook. Switch month anyway? Unsaved edits will be lost.',
        )
        if (!leave) return
      }
      setDirty(false)
      setMonth(next)
    },
    [dirty, month],
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="Packing material statements"
        description={`Import the Raw & Packing Material Report (Conti) into the database, then search, filter, and export. Optional sheet workbook editor for manual multi-tab entry (${PACKING_STATEMENT_YEAR}).`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl border border-slate-200 bg-slate-50 p-1">
              <Button
                type="button"
                size="sm"
                variant={tab === 'reports' ? 'primary' : 'ghost'}
                onClick={() => setTab('reports')}
              >
                Imported reports
              </Button>
              <Button
                type="button"
                size="sm"
                variant={tab === 'workbook' ? 'primary' : 'ghost'}
                onClick={() => setTab('workbook')}
              >
                Sheet workbook
              </Button>
            </div>
            {tab === 'workbook' ? (
              <PackingMonthPicker month={month} onMonthChange={handleMonthChange} disabled={false} />
            ) : null}
          </div>
        }
      />

      {tab === 'reports' ? (
        <PackingContiDashboard />
      ) : (
        <PackingMonthWorkbook config={config} onDirtyChange={setDirty} />
      )}
    </div>
  )
}