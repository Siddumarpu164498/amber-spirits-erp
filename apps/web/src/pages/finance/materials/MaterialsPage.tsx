import { PageHeader } from '@/components/ui/Card'
import { MaterialsPanel } from './MaterialsPanel'

export function MaterialsPage() {
  return (
    <>
      <PageHeader
        title="Materials"
        description="Amber stock statement (AHW whisky stocks) — same columns as Excel: OB, receipts, production in cases, consumption, closing, rate breakdown. Use Insert AHW template for the standard lines."
      />
      <MaterialsPanel />
    </>
  )
}