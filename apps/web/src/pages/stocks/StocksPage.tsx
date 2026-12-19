import { Bot, Boxes, FlaskConical, Layers, Package, ReceiptText } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { MiniStat } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { PageHeader } from '@/components/ui/Card'
import { ErrorState } from '@/components/ui/Feedback'
import { Tabs, type TabItem } from '@/components/ui/Misc'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { formatCompactCurrency, formatNumber } from '@/lib/format'
import { stocksService } from '@/services/stocks.service'
import { AutoPoSettingsCard } from './AutoPoSettingsCard'
import { MastersTab } from './MastersTab'
import { PackagingTab } from './PackagingTab'
import { PurchaseOrdersTab } from './PurchaseOrdersTab'
import { RawTab } from './RawTab'

type TabId = 'packaging' | 'raw' | 'po' | 'masters'
const TAB_IDS: TabId[] = ['packaging', 'raw', 'po', 'masters']

export function StocksPage() {
  const { can } = useAuth()
  const toast = useToast()
  // The active tab lives in the URL so deep links such as /stocks?tab=po open the right tab.
  const [params, setParams] = useSearchParams()
  const rawTab = params.get('tab')
  const tab: TabId = TAB_IDS.includes(rawTab as TabId) ? (rawTab as TabId) : 'packaging'
  const [poKey, setPoKey] = useState(0)
  const [lowOnly, setLowOnly] = useState(false)
  const [agentRunning, setAgentRunning] = useState(false)
  const meta = useAsync(() => stocksService.meta(), [])
  const summary = useAsync(() => stocksService.summary(), [])

  const tabs: TabItem[] = [
    { id: 'packaging', label: 'Packaging', icon: <Package /> },
    { id: 'raw', label: 'Raw materials', icon: <FlaskConical /> },
    { id: 'po', label: 'Purchase orders', icon: <ReceiptText /> },
    { id: 'masters', label: 'Units · brands · suppliers', icon: <Layers /> },
  ]

  const runAgent = async () => {
    setAgentRunning(true)
    try {
      const result = await stocksService.runAgent()
      const n = result.created_pos.length
      if (result.skipped_no_supplier.length > 0) {
        toast.error(
          `${result.skipped_no_supplier.length} low-stock line${result.skipped_no_supplier.length === 1 ? '' : 's'} not ordered`,
          `No active preferred supplier for: ${result.skipped_no_supplier.slice(0, 3).join('; ')}${result.skipped_no_supplier.length > 3 ? '…' : ''}`,
        )
      }
      if (n > 0) {
        toast.success(
          `Auto-PO agent drafted ${n} purchase order${n === 1 ? '' : 's'}`,
          `${result.created_pos.map((p) => p.po_number).join(', ')}. Review the rates, then issue them.`,
        )
        showTab('po', false)
      } else if (result.skipped_no_supplier.length === 0) {
        toast.success(
          'No new purchase orders needed',
          result.skipped_already_ordered > 0 ? `${result.skipped_already_ordered} low-stock lines already have an open PO.` : 'All packaging is above its reorder level.',
        )
      }
      setPoKey((k) => k + 1)
      await summary.reload()
    } catch (err) {
      toast.error('Auto-PO agent failed', errorMessage(err))
    } finally {
      setAgentRunning(false)
    }
  }

  const showTab = (next: TabId, low: boolean) => {
    setParams((current) => {
      const updated = new URLSearchParams(current)
      if (next === 'packaging') updated.delete('tab')
      else updated.set('tab', next)
      return updated
    }, { replace: true })
    setLowOnly(low)
  }

  const reloadMeta = () => {
    void meta.reload()
    void summary.reload()
  }

  const s = summary.data
  return (
    <>
      <PageHeader
        title="Stocks"
        description="Packaging (PET & glass), raw components, purchase orders and production — with automatic deduction and low-stock ordering."
        actions={
          can('stocks.create') ? (
            <Button variant="outline" icon={<Bot className="size-4" />} loading={agentRunning} onClick={runAgent}>
              Run auto-PO agent
            </Button>
          ) : undefined
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MiniStat label="Packaging lines" value={formatNumber(s?.packaging_lines)} icon={<Boxes />} loading={summary.loading && !s} onClick={() => showTab('packaging', false)} active={tab === 'packaging' && !lowOnly} />
        <MiniStat label="Packaging low" value={formatNumber(s?.packaging_low)} icon={<Package />} tone={s && s.packaging_low > 0 ? 'red' : 'wine'} loading={summary.loading && !s} hint="Tap to see them" onClick={() => showTab('packaging', true)} active={tab === 'packaging' && lowOnly} />
        <MiniStat label="Raw low" value={formatNumber(s?.raw_low)} icon={<FlaskConical />} tone={s && s.raw_low > 0 ? 'red' : 'wine'} loading={summary.loading && !s} hint={`of ${formatNumber(s?.raw_components)} components`} onClick={() => showTab('raw', true)} active={tab === 'raw' && lowOnly} />
        <MiniStat label="Open POs" value={formatNumber(s?.open_pos)} icon={<ReceiptText />} loading={summary.loading && !s} hint={formatCompactCurrency(s?.open_po_value)} onClick={() => showTab('po', false)} active={tab === 'po'} />
      </div>

      <div className="mb-5">
        <Tabs tabs={tabs} active={tab} onChange={(id) => showTab(id as TabId, false)} />
      </div>

      {meta.error && !meta.data ? (
        <ErrorState message={errorMessage(meta.error)} onRetry={meta.reload} />
      ) : !meta.data ? null : tab === 'packaging' ? (
        <PackagingTab meta={meta.data} lowOnly={lowOnly} onLowOnly={setLowOnly} onChanged={() => void summary.reload()} />
      ) : tab === 'raw' ? (
        <RawTab meta={meta.data} lowOnly={lowOnly} onLowOnly={setLowOnly} onChanged={() => void summary.reload()} />
      ) : tab === 'po' ? (
        <>
          <PurchaseOrdersTab meta={meta.data} refreshKey={poKey} onChanged={() => void summary.reload()} />
          {can('stocks.update') && <AutoPoSettingsCard onSaved={() => void summary.reload()} />}
        </>
      ) : (
        <MastersTab meta={meta.data} onChanged={reloadMeta} />
      )}
    </>
  )
}
