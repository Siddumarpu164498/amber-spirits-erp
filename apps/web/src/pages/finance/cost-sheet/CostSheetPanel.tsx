import { FileSpreadsheet, Grid3x3, LayoutTemplate, List, Plus } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DataTable, type Column } from '@/components/data/DataTable'
import { Button } from '@/components/ui/Button'
import { Card, StatCard } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { Badge, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { Tabs } from '@/components/ui/Misc'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useListQuery } from '@/hooks/useListQuery'
import { errorMessage } from '@/lib/api'
import { formatCurrency, formatNumber } from '@/lib/format'
import { financeCostSheetsService, financeMaterialsService } from '@/services/finance-materials.service'
import type { CostSheet } from '@/types/finance-materials'
import { FinanceRulesBanner } from '../FinanceRulesBanner'
import { findMrp130Pair, ensureMrp130ComparisonDemo } from './costSheetMrp130Demo'
import { CostSheetWorkbook } from './CostSheetWorkbook'

type TabId = 'workbook' | 'register'

export function CostSheetPanel({ defaultTab = 'workbook' }: { defaultTab?: TabId }) {
  const { can } = useAuth()
  const canCreate = can('cost_sheets.create') || can('finance.create')
  const [searchParams, setSearchParams] = useSearchParams()
  const paramSheet = searchParams.get('sheet')
  const paramCompare = searchParams.get('sheet2')

  const [tab, setTab] = useState<TabId>(defaultTab)
  const [activeSheetId, setActiveSheetId] = useState<string | null>(paramSheet)
  const [compareSheetId, setCompareSheetId] = useState<string | null>(paramCompare)

  const sheetIndex = useAsync(() => financeCostSheetsService.list({ page: 1, pageSize: 100 }), [])

  useEffect(() => {
    if (paramSheet) {
      setActiveSheetId(paramSheet)
      setTab('workbook')
    }
    if (paramCompare) setCompareSheetId(paramCompare)
  }, [paramSheet, paramCompare])

  const openWorkbook = (id: string) => {
    setActiveSheetId(id)
    setTab('workbook')
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.set('sheet', id)
      return next
    })
  }

  const setCompare = (id: string | null) => {
    setCompareSheetId(id)
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (id) next.set('sheet2', id)
      else next.delete('sheet2')
      return next
    })
  }

  const openComparison = (leftId: string, rightId: string, opts?: { replaceUrl?: boolean }) => {
    setActiveSheetId(leftId)
    setCompareSheetId(rightId)
    setTab('workbook')
    if (opts?.replaceUrl === false) return
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.set('sheet', leftId)
      next.set('sheet2', rightId)
      return next
    })
  }

  useEffect(() => {
    if (paramSheet || activeSheetId) return
    const pair = findMrp130Pair(sheetIndex.data?.data ?? [])
    if (!pair) return
    openComparison(pair.leftId, pair.rightId, { replaceUrl: false })
  }, [activeSheetId, paramSheet, sheetIndex.data])

  const tabs: { id: TabId; label: string; icon: ReactNode }[] = [
    { id: 'workbook', label: 'Workbook', icon: <Grid3x3 className="size-4" /> },
    { id: 'register', label: 'Register', icon: <List className="size-4" /> },
  ]

  return (
    <>
      <div className="mb-5">
        <Tabs tabs={tabs} active={tab} onChange={(id) => setTab(id as TabId)} />
      </div>

      {tab === 'workbook' ? (
        <CostSheetWorkbook
          sheetId={activeSheetId}
          compareSheetId={compareSheetId}
          onCompareChange={setCompare}
          onOpenSheets={openComparison}
        />
      ) : null}
      {tab === 'register' ? (
        <CostSheetRegister
          canCreate={canCreate}
          onOpenWorkbook={openWorkbook}
          onCreated={openWorkbook}
          onOpenComparison={openComparison}
        />
      ) : null}
    </>
  )
}

function CostSheetRegister({
  canCreate,
  onOpenWorkbook,
  onCreated,
  onOpenComparison,
}: {
  canCreate: boolean
  onOpenWorkbook: (id: string) => void
  onCreated: (id: string) => void
  onOpenComparison?: (leftId: string, rightId: string) => void
}) {
  const toast = useToast()
  const [demoLoading, setDemoLoading] = useState(false)
  const list = useListQuery([])
  const [open, setOpen] = useState(false)
  const [brand, setBrand] = useState('')
  const [productName, setProductName] = useState('')
  const [mrp, setMrp] = useState('')

  const rules = useAsync(() => financeMaterialsService.rules(), [])
  const dash = useAsync(() => financeCostSheetsService.dashboard(), [])
  const sheets = useAsync(
    () => financeCostSheetsService.list({ page: list.page, pageSize: 20, search: list.search || undefined }),
    [list.page, list.search],
  )

  const warnings = [...(dash.data?.warnings ?? []), ...(rules.data?.warnings ?? [])]

  const columns: Column<CostSheet>[] = [
    { key: 'brand', header: 'Brand' },
    { key: 'product_name', header: 'Product' },
    { key: 'mrp', header: 'MRP', render: (r) => (r.mrp != null ? formatCurrency(r.mrp) : '—') },
    { key: 'effective_date', header: 'Effective', render: (r) => r.effective_date ?? '—' },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <Badge tone={r.status === 'approved' ? 'success' : 'neutral'}>{r.status}</Badge>,
    },
    {
      key: 'open',
      header: '',
      align: 'right',
      render: (r) => (
        <Button size="sm" variant="ghost" onClick={() => onOpenWorkbook(r.id)}>
          Open workbook
        </Button>
      ),
    },
  ]

  const loadExcelDemo = async () => {
    if (!canCreate) return
    setDemoLoading(true)
    try {
      const { leftId, rightId } = await ensureMrp130ComparisonDemo()
      void sheets.reload()
      void dash.reload()
      onOpenComparison?.(leftId, rightId)
      toast.success('Excel demo ready', 'GRAPE HOUSE BRANDY and AHW at MRP-130 side by side.')
    } catch (err) {
      toast.error('Demo load failed', errorMessage(err))
    } finally {
      setDemoLoading(false)
    }
  }

  const create = async () => {
    try {
      const res = await financeCostSheetsService.create({
        brand: brand.trim(),
        product_name: productName.trim(),
        mrp: mrp ? Number(mrp) : null,
      })
      toast.success('Cost sheet created', 'Open the workbook to enter qty, rate and value by bottle size.')
      setOpen(false)
      setBrand('')
      setProductName('')
      setMrp('')
      void sheets.reload()
      void dash.reload()
      if (res.id) onCreated(res.id)
    } catch (err) {
      toast.error('Create failed', errorMessage(err))
    }
  }

  return (
    <div className="space-y-5">
      <FinanceRulesBanner warnings={[...new Set(warnings)]} />

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard
          label="Cost sheets"
          value={dash.data?.data?.total != null ? formatNumber(dash.data.data.total) : '…'}
          icon={<FileSpreadsheet />}
          loading={dash.loading}
        />
        <StatCard
          label="Draft"
          value={dash.data?.data?.draft != null ? formatNumber(dash.data.data.draft) : '…'}
          icon={<FileSpreadsheet />}
          loading={dash.loading}
        />
        <StatCard
          label="Approved"
          value={dash.data?.data?.approved != null ? formatNumber(dash.data.data.approved) : '…'}
          icon={<FileSpreadsheet />}
          loading={dash.loading}
        />
        <StatCard
          label="Pending rate impacts"
          value={dash.data?.data?.pending_impacts != null ? formatNumber(dash.data.data.pending_impacts) : '0'}
          icon={<FileSpreadsheet />}
          loading={dash.loading}
        />
      </div>

      <Card className="p-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold">Cost sheet register</h3>
          <div className="flex flex-wrap gap-2">
            {canCreate ? (
              <Button size="sm" variant="outline" loading={demoLoading} onClick={() => void loadExcelDemo()}>
                <LayoutTemplate className="size-4" />
                Load MRP-130 Excel demo
              </Button>
            ) : null}
            {canCreate ? (
              <Button size="sm" onClick={() => setOpen(true)}>
                <Plus className="size-4" />
                New cost sheet
              </Button>
            ) : null}
          </div>
        </div>
        {sheets.loading ? (
          <Skeleton className="h-40" />
        ) : (
          <DataTable
            columns={columns}
            rows={sheets.data?.data ?? []}
            rowKey={(row) => row.id}
            empty={{
              title: 'No cost sheets',
              description: 'Create a draft and open the workbook to match your Excel layout.',
            }}
          />
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="New cost sheet (draft)">
        <Input label="Brand" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="e.g. GRAPE HOUSE BRANDY" />
        <Input label="Product name" value={productName} onChange={(e) => setProductName(e.target.value)} />
        <Input label="MRP" value={mrp} onChange={(e) => setMrp(e.target.value)} inputMode="decimal" placeholder="e.g. 130" />
        <Button className="mt-4 w-full" disabled={!brand.trim() || !productName.trim()} onClick={() => void create()}>
          Create & open workbook
        </Button>
      </Modal>
    </div>
  )
}