import { PageHeader } from '@/components/ui/Card'
import { CostSheetPanel } from './CostSheetPanel'

export function CostSheetPage() {
  return (
    <>
      <PageHeader
        title="Cost Sheet"
        description="Product costing workbook — qty, rate and value by bottle size (1000ML, 750ML, 180ML). Matches your Excel layout; calculations stay manual until business rules are confirmed."
      />
      <CostSheetPanel defaultTab="workbook" />
    </>
  )
}