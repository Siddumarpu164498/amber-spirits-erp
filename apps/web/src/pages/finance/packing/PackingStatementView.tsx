import {
  Download,
  FileSpreadsheet,
  Filter,
  Plus,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, StatCard } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { financeMaterialsService, financePackingService } from '@/services/finance-materials.service'
import type { MaterialCategory, MaterialStockLine, MaterialStockPeriod, PackingSummary } from '@/types/finance-materials'
import { recalcPackingLine, stockValue } from './packingPmCalc'

type Filters = {
  brand: string
  category_id: string
  month: string
  year: string
  bottle_size_ml: string
  search: string
  material_code: string
}

const EMPTY_FILTERS: Filters = {
  brand: '',
  category_id: '',
  month: '',
  year: '2026',
  bottle_size_ml: '',
  search: '',
  material_code: '',
}

const BRANDS = ['', 'AHW', 'GHB']

function num(v: number | null | undefined) {
  if (v == null || Number.isNaN(v)) return '—'
  return formatNumber(v)
}

type SortKey = keyof MaterialStockLine | 'stock_value'

export function PackingStatementView() {
  const toast = useToast()
  const confirm = useConfirm()
  const { can } = useAuth()
  const canEdit = can('materials.update') || can('finance.update')
  const fileRef = useRef<HTMLInputElement>(null)

  const [periods, setPeriods] = useState<MaterialStockPeriod[]>([])
  const [periodId, setPeriodId] = useState<string>('')
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS)
  const [sortKey, setSortKey] = useState<SortKey>('row_ord')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc')
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<MaterialStockLine | null>(null)
  const [importPreview, setImportPreview] = useState<Awaited<ReturnType<typeof financePackingService.previewImport>> | null>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)

  const [categories, setCategories] = useState<MaterialCategory[]>([])

  const filterParams = useMemo(() => {
    if (!periodId) return null
    return {
      period_id: periodId,
      brand: applied.brand || undefined,
      category_id: applied.category_id || undefined,
      bottle_size_ml: applied.bottle_size_ml ? Number(applied.bottle_size_ml) : undefined,
      search: applied.search || undefined,
      material_code: applied.material_code || undefined,
      year: applied.year ? Number(applied.year) : undefined,
      month: applied.month ? Number(applied.month) : undefined,
    }
  }, [periodId, applied])

  const boot = useCallback(async () => {
    await financePackingService.ensureSeeded()
    const [cat, per] = await Promise.all([
      financeMaterialsService.categories(),
      financePackingService.listPeriods(),
    ])
    setCategories(cat)
    setPeriods(per.data)
    setPeriodId((id) => id || per.data[0]?.id || '')
  }, [])

  const { loading: booting, error: bootError, reload: reloadBoot } = useAsync(boot, [])

  const loadSummary = useCallback(async () => {
    if (!filterParams) return null
    return financePackingService.summary(filterParams)
  }, [filterParams])

  const { data: summary, loading: summaryLoading, reload: refreshSummary } = useAsync(loadSummary, [filterParams], Boolean(filterParams))

  const loadLines = useCallback(async () => {
    if (!filterParams) return { data: [] as MaterialStockLine[], pagination: { total: 0, page: 1, pageSize: 0 } }
    return financePackingService.listLines(filterParams)
  }, [filterParams])

  const { data: linesRes, loading: linesLoading, error: linesError, reload: refreshLines } = useAsync(loadLines, [filterParams], Boolean(filterParams))

  const lines = useMemo(() => {
    const rows = [...(linesRes?.data ?? [])]
    rows.sort((a, b) => {
      const dir = sortDir === 'asc' ? 1 : -1
      if (sortKey === 'stock_value') {
        const av = stockValue(a) ?? 0
        const bv = stockValue(b) ?? 0
        return (av - bv) * dir
      }
      const av = a[sortKey as keyof MaterialStockLine]
      const bv = b[sortKey as keyof MaterialStockLine]
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir
      return String(av ?? '').localeCompare(String(bv ?? '')) * dir
    })
    return rows
  }, [linesRes?.data, sortKey, sortDir])

  const totals = useMemo(() => {
    let closing = 0
    let stockVal = 0
    for (const l of lines) {
      closing += l.closing_stock ?? 0
      stockVal += stockValue(l) ?? 0
    }
    return { closing, stockVal }
  }, [lines])

  const activePeriod = periods.find((p) => p.id === periodId)

  const applyFilters = () => setApplied({ ...filters })
  const resetFilters = () => {
    setFilters(EMPTY_FILTERS)
    setApplied(EMPTY_FILTERS)
  }

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir('asc')
    }
  }

  const onExport = async () => {
    if (!filterParams) return
    try {
      const blob = await financePackingService.exportExcel({
        period_id: filterParams.period_id,
        brand: filterParams.brand?.toString(),
        category_id: filterParams.category_id?.toString(),
        bottle_size_ml: filterParams.bottle_size_ml?.toString(),
        search: filterParams.search?.toString(),
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'packing-material-statement.xlsx'
      link.click()
      URL.revokeObjectURL(url)
      toast.success('Export ready', 'Your Excel file has been downloaded.')
    } catch (e) {
      toast.error('Export failed', errorMessage(e))
    }
  }

  const onPickImport = () => fileRef.current?.click()

  const onImportFile = async (file: File) => {
    try {
      const preview = await financePackingService.previewImport(file)
      setPendingFile(file)
      setImportPreview(preview)
    } catch (e) {
      toast.error('Could not read file', errorMessage(e))
    }
  }

  const confirmImport = async () => {
    if (!pendingFile) return
    const replace = await confirm({
      title: 'Import packing materials?',
      message:
        'This will load all rows from the PM sheet into the database. Choose OK to replace existing rows for this period, or Cancel to append.',
      confirmLabel: 'Replace existing rows',
      cancelLabel: 'Append rows',
    })
    try {
      const res = await financePackingService.confirmImport(pendingFile, {
        periodId: periodId || undefined,
        replace,
      })
      toast.success('Import complete', `${res.imported} rows imported.`)
      setImportPreview(null)
      setPendingFile(null)
      if (res.period_id) setPeriodId(res.period_id)
      await reloadBoot()
      void refreshLines()
      void refreshSummary()
    } catch (e) {
      toast.error('Import failed', errorMessage(e))
    }
  }

  const deleteLine = async (line: MaterialStockLine) => {
    const ok = await confirm({
      title: 'Delete this material row?',
      message: `${line.material_name} will be removed from this statement.`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await financeMaterialsService.deleteLine(line.id)
      toast.success('Deleted', 'Material row removed.')
      void refreshLines()
      void refreshSummary()
    } catch (e) {
      toast.error('Delete failed', errorMessage(e))
    }
  }

  const openAdd = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const openEdit = (line: MaterialStockLine) => {
    setEditing(line)
    setFormOpen(true)
  }

  if (bootError) {
    return <ErrorState title="Could not load packing statements" message={errorMessage(bootError)} onRetry={() => void reloadBoot()} />
  }

  if (booting && !periods.length) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-96 rounded-2xl" />
      </div>
    )
  }

  const s: PackingSummary | undefined = summary ?? undefined

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">Statement period</p>
          <Select
            label=""
            value={periodId}
            onChange={(e) => setPeriodId(e.target.value)}
            className="mt-1 min-w-[280px]"
          >
            {periods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.statement_label || p.period_end}
              </option>
            ))}
          </Select>
          {activePeriod?.statement_label && (
            <p className="mt-1 text-sm text-zinc-500">{activePeriod.statement_label}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void reloadBoot()}>
            <RefreshCw className="size-4" />
            Refresh
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onExport}>
            <Download className="size-4" />
            Export Excel
          </Button>
          {canEdit && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.xls"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void onImportFile(f)
                }}
              />
              <Button type="button" size="sm" onClick={onPickImport}>
                <Upload className="size-4" />
                Import Excel
              </Button>
              <Button type="button" size="sm" onClick={openAdd}>
                <Plus className="size-4" />
                Add material
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard label="Total materials" value={String(s?.line_count ?? lines.length)} icon={<FileSpreadsheet className="size-5" />} loading={summaryLoading} accent="amber" />
        <StatCard label="Opening stock (sum)" value={num(s?.opening)} hint="Sum of opening balances" icon={<Filter className="size-5" />} loading={summaryLoading} accent="sky" />
        <StatCard label="Total receipts" value={num((s?.receipts ?? 0) + (s?.soa ?? 0))} hint="Receipts + SOA / Conti" icon={<Filter className="size-5" />} loading={summaryLoading} accent="emerald" />
        <StatCard label="Total consumption" value={num(s?.consumption)} icon={<Filter className="size-5" />} loading={summaryLoading} accent="violet" />
        <StatCard label="Closing stock" value={num(s?.closing ?? totals.closing)} icon={<Filter className="size-5" />} loading={summaryLoading} accent="gold" />
        <StatCard label="Total stock value" value={num(s?.stock_value ?? totals.stockVal)} hint="Closing × rate where rate is set" icon={<Filter className="size-5" />} loading={summaryLoading} accent="wine" />
      </div>

      <Card className="p-4">
        <p className="mb-3 text-sm font-semibold text-zinc-800 dark:text-zinc-100">Find materials</p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
          <Select label="Brand" value={filters.brand} onChange={(e) => setFilters((f) => ({ ...f, brand: e.target.value }))}>
            {BRANDS.map((b) => (
              <option key={b || 'all'} value={b}>
                {b || 'All brands'}
              </option>
            ))}
          </Select>
          <Select label="Category" value={filters.category_id} onChange={(e) => setFilters((f) => ({ ...f, category_id: e.target.value }))}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select label="Month" value={filters.month} onChange={(e) => setFilters((f) => ({ ...f, month: e.target.value }))}>
            <option value="">All months</option>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
              <option key={m} value={String(m)}>
                {new Date(2000, m - 1, 1).toLocaleString(undefined, { month: 'long' })}
              </option>
            ))}
          </Select>
          <Input label="Year" value={filters.year} onChange={(e) => setFilters((f) => ({ ...f, year: e.target.value }))} />
          <Select label="Bottle size (ml)" value={filters.bottle_size_ml} onChange={(e) => setFilters((f) => ({ ...f, bottle_size_ml: e.target.value }))}>
            <option value="">All sizes</option>
            {[180, 375, 750, 1000].map((sz) => (
              <option key={sz} value={String(sz)}>
                {sz} ml
              </option>
            ))}
          </Select>
          <Input label="Material name" value={filters.search} onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))} placeholder="Search by name" />
          <Input label="Material code" value={filters.material_code} onChange={(e) => setFilters((f) => ({ ...f, material_code: e.target.value }))} placeholder="Optional code" />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={applyFilters}>
            <Search className="size-4" />
            Apply filters
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={resetFilters}>
            Reset
          </Button>
        </div>
      </Card>

      {linesError ? (
        <ErrorState title="Could not load rows" message={errorMessage(linesError)} onRetry={() => void refreshLines()} />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="max-h-[min(70vh,720px)] overflow-auto">
            <table className="min-w-[1400px] w-full border-collapse text-sm">
              <thead className="sticky top-0 z-10 bg-zinc-100 text-left text-xs font-semibold uppercase tracking-wide text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                <tr>
                  {[
                    ['brand', 'Brand'],
                    ['bottle_size_ml', 'Size (ml)'],
                    ['material_name', 'Material'],
                    ['opening_stock', 'Opening'],
                    ['soa_cont_qty', 'SOA / Conti'],
                    ['received_qty', 'Receipts'],
                    ['total_qty', 'Total'],
                    ['production_qty', 'Production'],
                    ['consumed_qty', 'Utilized'],
                    ['wastage_qty', 'Wastage'],
                    ['wastage_pct', 'Wastage %'],
                    ['transfer_qty', 'Transfer'],
                    ['closing_stock', 'Closing'],
                    ['cases_qty', 'Cases'],
                    ['rate', 'Rate'],
                    ['stock_value', 'Stock value'],
                  ].map(([key, label]) => (
                    <th key={key} className="whitespace-nowrap border-b border-zinc-200 px-3 py-2.5 dark:border-zinc-700">
                      <button type="button" className="hover:text-amber-800" onClick={() => toggleSort(key as SortKey)}>
                        {label}
                        {sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
                      </button>
                    </th>
                  ))}
                  {canEdit && <th className="border-b px-3 py-2.5">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {linesLoading && (
                  <tr>
                    <td colSpan={canEdit ? 17 : 16} className="p-8 text-center text-zinc-500">
                      Loading materials…
                    </td>
                  </tr>
                )}
                {!linesLoading && lines.length === 0 && (
                  <tr>
                    <td colSpan={canEdit ? 17 : 16} className="p-8 text-center text-zinc-500">
                      No materials match your filters. Try Reset, or save data from a monthly packing workbook.
                    </td>
                  </tr>
                )}
                {lines.map((line, idx) => (
                  <tr
                    key={line.id}
                    className={idx % 2 === 0 ? 'bg-white dark:bg-zinc-900' : 'bg-zinc-50/80 dark:bg-zinc-900/60'}
                  >
                    <td className="px-3 py-2">{line.brand ?? '—'}</td>
                    <td className="px-3 py-2">{line.bottle_size_ml ?? '—'}</td>
                    <td className="max-w-[220px] px-3 py-2 font-medium">{line.material_name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(line.opening_stock)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(line.soa_cont_qty)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(line.received_qty)}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">{num(line.total_qty)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(line.production_qty)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(line.consumed_qty)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(line.wastage_qty)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{line.wastage_pct != null ? `${line.wastage_pct}%` : '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(line.transfer_qty)}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold text-emerald-800 dark:text-emerald-300">{num(line.closing_stock)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(line.cases_qty)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(line.rate)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(stockValue(line))}</td>
                    {canEdit && (
                      <td className="px-3 py-2 whitespace-nowrap">
                        <button type="button" className="text-amber-800 hover:underline" onClick={() => openEdit(line)}>
                          Edit
                        </button>
                        <span className="mx-1 text-zinc-300">|</span>
                        <button type="button" className="text-red-700 hover:underline" onClick={() => void deleteLine(line)}>
                          Delete
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              {lines.length > 0 && (
                <tfoot className="sticky bottom-0 bg-amber-50 font-semibold dark:bg-amber-950/40">
                  <tr>
                    <td colSpan={13} className="px-3 py-2 text-right">
                      Totals (visible rows)
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(totals.closing)}</td>
                    <td colSpan={2} />
                    <td className="px-3 py-2 text-right tabular-nums">{num(totals.stockVal)}</td>
                    {canEdit && <td />}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      <MaterialFormModal
        open={formOpen}
        periodId={periodId}
        categories={categories}
        line={editing}
        onClose={() => setFormOpen(false)}
        onSaved={() => {
          setFormOpen(false)
          void refreshLines()
          void refreshSummary()
        }}
      />

      <Modal open={Boolean(importPreview)} onClose={() => setImportPreview(null)} title="Review Excel import">
        {importPreview && (
          <div className="space-y-4 text-sm">
            <p>
              <strong>File:</strong> {importPreview.filename}
            </p>
            <p>
              <strong>Worksheet:</strong> {importPreview.sheet_name} · <strong>{importPreview.row_count}</strong> rows detected
            </p>
            {importPreview.statement_label && <p className="text-zinc-600">{importPreview.statement_label}</p>}
            {importPreview.errors.length > 0 && (
              <ul className="list-disc pl-5 text-amber-800">
                {importPreview.errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            )}
            <div className="max-h-48 overflow-auto rounded-lg border border-zinc-200">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-zinc-100">
                    <th className="p-2 text-left">Material</th>
                    <th className="p-2 text-right">Closing</th>
                  </tr>
                </thead>
                <tbody>
                  {importPreview.preview_rows.slice(0, 8).map((r, i) => (
                    <tr key={i} className="border-t">
                      <td className="p-2">{r.material_name}</td>
                      <td className="p-2 text-right">{num(r.closing_stock)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <motionButtonsConfirm onConfirm={() => void confirmImport()} onCancel={() => setImportPreview(null)} />
          </div>
        )}
      </Modal>
    </div>
  )
}

function motionButtonsConfirm({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="button" onClick={onConfirm}>
        Confirm import
      </Button>
    </div>
  )
}

function MaterialFormModal({
  open,
  periodId,
  categories,
  line,
  onClose,
  onSaved,
}: {
  open: boolean
  periodId: string
  categories: MaterialCategory[]
  line: MaterialStockLine | null
  onClose: () => void
  onSaved: () => void
}) {
  const toast = useToast()
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState<Partial<MaterialStockLine>>({})

  useEffect(() => {
    if (line) setDraft({ ...line })
    else
      setDraft({
        period_id: periodId,
        brand: 'AHW',
        uom: 'Nos',
        material_name: '',
      })
  }, [line, periodId, open])

  const update = (patch: Partial<MaterialStockLine>) => {
    setDraft((d) => recalcPackingLine({ ...d, ...patch }))
  }

  const save = async () => {
    if (!draft.material_name?.trim()) {
      toast.error('Material name is required')
      return
    }
    setSaving(true)
    try {
      const payload = recalcPackingLine(draft)
      if (line?.id) {
        await financeMaterialsService.updateLine(line.id, payload)
        toast.success('Saved', 'Material updated.')
      } else {
        await financeMaterialsService.createLine({
          ...payload,
          period_id: periodId,
          material_name: draft.material_name!.trim(),
        })
        toast.success('Saved', 'Material added.')
      }
      onSaved()
    } catch (e) {
      toast.error('Save failed', errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={line ? 'Edit material' : 'Add material'}>
      <div className="max-h-[70vh] space-y-6 overflow-y-auto pr-1 text-sm">
        <section>
          <h3 className="mb-2 font-semibold text-zinc-900 dark:text-white">1. Material information</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Material name *" value={draft.material_name ?? ''} onChange={(e) => update({ material_name: e.target.value })} />
            <Input label="Material code" value={draft.material_code ?? ''} onChange={(e) => update({ material_code: e.target.value })} />
            <Select label="Brand" value={draft.brand ?? ''} onChange={(e) => update({ brand: e.target.value || null })}>
              {BRANDS.filter(Boolean).map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </Select>
            <Select label="Category" value={draft.category_id ?? ''} onChange={(e) => update({ category_id: e.target.value || null })}>
              <option value="">—</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Input label="Bottle size (ml)" type="number" value={draft.bottle_size_ml ?? ''} onChange={(e) => update({ bottle_size_ml: e.target.value ? Number(e.target.value) : null })} />
          </div>
        </section>
        <section>
          <h3 className="mb-2 font-semibold">2. Stock information</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <Input label="Opening stock" type="number" value={draft.opening_stock ?? ''} onChange={(e) => update({ opening_stock: e.target.value === '' ? null : Number(e.target.value) })} />
            <Input label="SOA / Conti" type="number" value={draft.soa_cont_qty ?? ''} onChange={(e) => update({ soa_cont_qty: e.target.value === '' ? null : Number(e.target.value) })} />
            <Input label="Receipts" type="number" value={draft.received_qty ?? ''} onChange={(e) => update({ received_qty: e.target.value === '' ? null : Number(e.target.value) })} />
            <Input label="Total" type="number" value={draft.total_qty ?? ''} onChange={(e) => update({ total_qty: e.target.value === '' ? null : Number(e.target.value) })} />
            <Input label="Production (cases)" type="number" value={draft.production_qty ?? ''} onChange={(e) => update({ production_qty: e.target.value === '' ? null : Number(e.target.value) })} />
            <Input label="Utilized" type="number" value={draft.consumed_qty ?? ''} onChange={(e) => update({ consumed_qty: e.target.value === '' ? null : Number(e.target.value) })} />
            <Input label="Wastage" type="number" value={draft.wastage_qty ?? ''} onChange={(e) => update({ wastage_qty: e.target.value === '' ? null : Number(e.target.value) })} />
            <Input label="Wastage %" type="number" value={draft.wastage_pct ?? ''} onChange={(e) => update({ wastage_pct: e.target.value === '' ? null : Number(e.target.value) })} />
            <Input label="Transfer to SOA" type="number" value={draft.transfer_qty ?? ''} onChange={(e) => update({ transfer_qty: e.target.value === '' ? null : Number(e.target.value) })} />
            <Input label="Closing stock" type="number" value={draft.closing_stock ?? ''} onChange={(e) => update({ closing_stock: e.target.value === '' ? null : Number(e.target.value) })} />
            <Input label="Cases" type="number" value={draft.cases_qty ?? ''} onChange={(e) => update({ cases_qty: e.target.value === '' ? null : Number(e.target.value) })} />
          </div>
          <p className="mt-2 text-xs text-zinc-500">Total, wastage, and closing update automatically when you change opening, receipts, utilization, or wastage %.</p>
        </section>
        <section>
          <h3 className="mb-2 font-semibold">3. Pricing</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Rate" type="number" value={draft.rate ?? ''} onChange={(e) => update({ rate: e.target.value === '' ? null : Number(e.target.value) })} />
          </div>
        </section>
        <section>
          <h3 className="mb-2 font-semibold">4. Remarks</h3>
          <Input label="Notes" value={(draft as { remarks?: string }).remarks ?? ''} onChange={(e) => update({ remarks: e.target.value } as Partial<MaterialStockLine>)} />
        </section>
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" loading={saving} onClick={() => void save()}>
            Save material
          </Button>
        </div>
      </div>
    </Modal>
  )
}