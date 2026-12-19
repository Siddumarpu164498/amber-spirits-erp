import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Barcode,
  Building2,
  ChartColumn,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  LayoutDashboard,
  Package,
  Scale,
  TrendingDown,
  TriangleAlert,
  Truck,
  Warehouse,
} from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { MiniStat } from '@/components/data/Stats'
import { PageHeader } from '@/components/ui/Card'
import { Select } from '@/components/ui/Field'
import { Tabs } from '@/components/ui/Misc'
import { useAsync } from '@/hooks/useAsync'
import { useBranchParam } from '@/hooks/useListQuery'
import { useCanSeeCost } from '@/hooks/useCanSeeCost'
import { formatCompactCurrency, formatNumber } from '@/lib/format'
import { inventoryService } from '@/services/inventory.service'
import { AdjustmentsTab } from './tabs/AdjustmentsTab'
import { AlertsTab } from './tabs/AlertsTab'
import { AuditsTab } from './tabs/AuditsTab'
import { BarcodesTab } from './tabs/BarcodesTab'
import { BranchesTab } from './tabs/BranchesTab'
import { ExcelTab } from './tabs/ExcelTab'
import { MovementsTab } from './tabs/MovementsTab'
import { OverviewTab } from './tabs/OverviewTab'
import { ReportsTab } from './tabs/ReportsTab'
import { StockTab } from './tabs/StockTab'
import { SuppliersTab } from './tabs/SuppliersTab'
import { TransfersTab } from './tabs/TransfersTab'

const TABS = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard /> },
  { id: 'stock', label: 'Stock', icon: <Warehouse /> },
  { id: 'inward', label: 'Inward', icon: <ArrowDownToLine /> },
  { id: 'outward', label: 'Outward', icon: <ArrowUpFromLine /> },
  { id: 'branches', label: 'Branches', icon: <Building2 /> },
  { id: 'transfers', label: 'Transfers', icon: <ArrowLeftRight /> },
  { id: 'alerts', label: 'Alerts', icon: <AlertTriangle /> },
  { id: 'adjustments', label: 'Adjustments', icon: <Scale /> },
  { id: 'audits', label: 'Audits', icon: <ClipboardCheck /> },
  { id: 'damaged', label: 'Damaged', icon: <TriangleAlert /> },
  { id: 'suppliers', label: 'Suppliers', icon: <Truck /> },
  { id: 'movements', label: 'Movements', icon: <ClipboardList /> },
  { id: 'barcodes', label: 'Barcodes', icon: <Barcode /> },
  { id: 'reports', label: 'Reports', icon: <ChartColumn /> },
  { id: 'excel', label: 'Excel', icon: <FileSpreadsheet /> },
] as const

type TabId = (typeof TABS)[number]['id']

const LEGACY_TAB_MAP: Record<string, TabId> = {
  low: 'alerts',
  counts: 'audits',
}

export function InventoryPage() {
  const seeCost = useCanSeeCost()
  const [params, setParams] = useSearchParams()
  const rawTab = params.get('tab') ?? 'overview'
  const mapped = LEGACY_TAB_MAP[rawTab] ?? rawTab
  const active: TabId = TABS.some((t) => t.id === mapped) ? (mapped as TabId) : 'overview'

  const setTab = (id: string) => {
    const next = new URLSearchParams(params)
    next.set('tab', id)
    if (id !== 'alerts') next.delete('stockStatus')
    setParams(next, { replace: true })
  }

  const branch = useBranchParam()
  const summary = useAsync(() => inventoryService.summary(branch), [branch.branch_id])
  const totals = summary.data?.totals

  return (
    <>
      <PageHeader
        title="Stock Management"
        description="Live stock, inward/outward ledger, branch transfers, alerts, physical audits, barcodes and opening/closing reports."
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-6">
        <MiniStat label="SKUs" value={formatNumber(totals?.products)} icon={<Package />} loading={summary.loading && !totals} />
        <MiniStat label="Units" value={formatNumber(totals?.units)} icon={<Warehouse />} tone="sky" loading={summary.loading && !totals} />
        {seeCost && <MiniStat label="Cost value" value={formatCompactCurrency(totals?.cost_value)} icon={<Scale />} tone="gold" loading={summary.loading && !totals} />}
        <MiniStat label="Retail value" value={formatCompactCurrency(totals?.retail_value)} icon={<TrendingDown />} tone="violet" loading={summary.loading && !totals} />
        <MiniStat
          label="Low stock"
          value={formatNumber(totals?.low_stock)}
          icon={<AlertTriangle />}
          tone="amber"
          loading={summary.loading && !totals}
          onClick={() => {
            const next = new URLSearchParams(params)
            next.set('tab', 'alerts')
            next.set('stockStatus', 'low')
            setParams(next, { replace: true })
          }}
          active={active === 'alerts' && (params.get('stockStatus') ?? 'low') === 'low'}
        />
        <MiniStat
          label="Out of stock"
          value={formatNumber(totals?.out_of_stock)}
          icon={<AlertTriangle />}
          tone="red"
          loading={summary.loading && !totals}
          onClick={() => {
            const next = new URLSearchParams(params)
            next.set('tab', 'alerts')
            next.set('stockStatus', 'out')
            setParams(next, { replace: true })
          }}
          active={active === 'alerts' && params.get('stockStatus') === 'out'}
        />
      </div>

      <div className="mb-5">
        <div className="md:hidden">
          <Select aria-label="Inventory section" value={active} onChange={(e) => setTab(e.target.value)}>
            {TABS.map((tab) => (
              <option key={tab.id} value={tab.id}>
                {tab.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="hidden md:block">
          <Tabs tabs={[...TABS]} active={active} onChange={setTab} />
        </div>
      </div>

      {active === 'overview' && (
        <OverviewTab
          summary={summary.data}
          loading={summary.loading}
          error={summary.error}
          onRetry={summary.reload}
        />
      )}
      {active === 'stock' && <StockTab onUpdated={() => void summary.reload()} />}
      {active === 'inward' && <MovementsTab mode="inward" />}
      {active === 'outward' && <MovementsTab mode="outward" />}
      {active === 'branches' && (
        <BranchesTab
          branches={summary.data?.by_branch ?? []}
          loading={summary.loading}
          error={summary.error}
          onRetry={summary.reload}
        />
      )}
      {active === 'transfers' && <TransfersTab onDone={() => void summary.reload()} />}
      {active === 'alerts' && <AlertsTab onDone={() => void summary.reload()} />}
      {active === 'adjustments' && <AdjustmentsTab onDone={() => void summary.reload()} />}
      {active === 'audits' && <AuditsTab onDone={() => void summary.reload()} />}
      {active === 'damaged' && <MovementsTab mode="damaged" />}
      {active === 'suppliers' && <SuppliersTab />}
      {active === 'movements' && <MovementsTab mode="all" />}
      {active === 'barcodes' && <BarcodesTab />}
      {active === 'reports' && <ReportsTab />}
      {active === 'excel' && <ExcelTab />}
    </>
  )
}
