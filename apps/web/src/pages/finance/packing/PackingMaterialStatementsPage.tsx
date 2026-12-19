import { useCallback, useState } from 'react'
import { PageHeader } from '@/components/ui/Card'
import { PackingMonthPicker } from './components/PackingMonthPicker'
import { PackingMonthWorkbook } from './components/PackingMonthWorkbook'
import { DEFAULT_PACKING_MONTH, getPackingMonth, PACKING_STATEMENT_YEAR } from './lib/packing-months'

export function PackingMaterialStatementsPage() {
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
        description={`Enter, review, and save packing material workbooks by month (${PACKING_STATEMENT_YEAR}). Each month has its own saved data and the full sheet set: PM, PRODUCTION, GUM, DESPATCHESS, and the rest.`}
        actions={
          <PackingMonthPicker month={month} onMonthChange={handleMonthChange} disabled={false} />
        }
      />

      <PackingMonthWorkbook config={config} onDirtyChange={setDirty} />
    </div>
  )
}