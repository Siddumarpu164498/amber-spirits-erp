import { BarChart3, Download, History, Layers, Package, Upload } from 'lucide-react'
import { useMemo, useState } from 'react'
import { DataTable, type Column } from '@/components/data/DataTable'
import { Button } from '@/components/ui/Button'
import { Card, StatCard } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { useAuth } from '@/context/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { formatNumber } from '@/lib/format'
import { packingContiService, type ContiLine } from '@/services/packing-conti.service'
import { PACKING_STATEMENT_YEAR } from '../lib/packing-months'
import { PackingContiUploadDialog } from './PackingContiUploadDialog'

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)
const PAGE_SIZE = 25

export function PackingContiDashboard({
  showExtendedExports = false,
  onImported,
}: {
  showExtendedExports?: boolean
  onImported?: () => void
} = {}) {
  const { can } = useAuth()
  const canImport = can('materials.import')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [page, setPage] = useState(1)
  const [q, setQ] = useState('')
  const [brand, setBrand] = useState('')
  const [month, setMonth] = useState('')
  const [year, setYear] = useState(String(PACKING_STATEMENT_YEAR))

  const { data: summary, reload: reloadSummary } = useAsync(
    () => packingContiService.summary().then((r) => r.data.data),
    [],
  )

  const { data: linesRes, loading, reload } = useAsync(
    () =>
      packingContiService
        .lines({
          q: q || undefined,
          brand: brand || undefined,
          month: month ? Number(month) : undefined,
          year: year ? Number(year) : undefined,
          limit: PAGE_SIZE,
          offset: (page - 1) * PAGE_SIZE,
        })
        .then((r) => r.data),
    [q, brand, month, year, page],
  )

  const { data: historyRes } = useAsync(
    () => packingContiService.imports({ limit: 5, offset: 0 }).then((r) => r.data),
    [],
  )

  const { data: months } = useAsync(() => packingContiService.months().then((r) => r.data.data), [])

  const monthYear = month && year ? { year: Number(year), month: Number(month) } : null

  const { data: productionRes } = useAsync(
    () =>
      monthYear
        ? packingContiService.productionLines({ year: monthYear.year, month: monthYear.month }).then((r) => r.data.data)
        : Promise.resolve([]),
    [monthYear?.year, monthYear?.month],
  )
  const { data: periodSummary } = useAsync(
    () =>
      monthYear
        ? packingContiService.monthSummary(monthYear.year, monthYear.month).then((r) => r.data.data)
        : Promise.resolve(null),
    [monthYear?.year, monthYear?.month],
  )

  const refresh = () => {
    reload()
    reloadSummary()
    onImported?.()
  }

  const columns = useMemo<Column<ContiLine>[]>(
    () => [
      { key: 'period', header: 'Period', render: (r) => `${r.reporting_month}/${r.reporting_year}` },
      { key: 'brand_name', header: 'Brand', render: (r) => r.brand_name || '—' },
      { key: 'item_name', header: 'Item', render: (r) => r.item_name },
      {
        key: 'opening_balance',
        header: 'Opening',
        align: 'right',
        render: (r) => fmt(r.opening_balance),
        className: 'tabular-nums',
      },
      { key: 'receipts', header: 'Receipts', align: 'right', render: (r) => fmt(r.receipts), className: 'tabular-nums' },
      {
        key: 'production_cases',
        header: 'Production',
        align: 'right',
        render: (r) => fmt(r.production_cases),
        className: 'tabular-nums',
      },
      {
        key: 'consumption',
        header: 'Consumption',
        align: 'right',
        render: (r) => fmt(r.consumption),
        className: 'tabular-nums',
      },
      { key: 'wastage', header: 'Wastage', align: 'right', render: (r) => fmt(r.wastage), className: 'tabular-nums' },
      {
        key: 'closing_balance',
        header: 'Closing (O)',
        align: 'right',
        render: (r) => fmt(r.closing_balance),
        className: 'tabular-nums',
      },
      {
        key: 'stock_in_cases',
        header: 'Stock (R)',
        align: 'right',
        render: (r) => fmt(r.stock_in_cases),
        className: 'tabular-nums',
      },
      {
        key: 'remarks',
        header: 'Remarks',
        render: (r) => (r as ContiLine & { remarks?: string }).remarks ?? '—',
      },
    ],
    [],
  )

  const exportUrl = packingContiService.exportXlsxUrl({
    year: year || undefined,
    month: month || undefined,
    brand: brand || undefined,
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {canImport ? (
          <Button variant="primary" onClick={() => setUploadOpen(true)}>
            <Upload className="size-4" />
            Upload Excel report
          </Button>
        ) : null}
        <a
          href={exportUrl}
          className="btn-secondary-action inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold shadow-sm"
        >
          <Download className="size-4" />
          Export Excel
        </a>
        <a
          href={packingContiService.exportCsvUrl({
            year: year || undefined,
            month: month || undefined,
            brand: brand || undefined,
          })}
          className="btn-secondary-action inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold shadow-sm"
        >
          Export CSV
        </a>
        {showExtendedExports ? (
          <>
            <a
              href={packingContiService.exportPdfUrl({ year: year || undefined, month: month || undefined })}
              target="_blank"
              rel="noreferrer"
              className="btn-secondary-action inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold shadow-sm"
            >
              Export PDF
            </a>
            <a
              href={packingContiService.downloadOriginalUrl()}
              className="btn-secondary-action inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold shadow-sm"
            >
              Download original workbook
            </a>
          </>
        ) : null}
      </div>

      {months?.length ? (
        <div className="flex flex-wrap gap-2">
          {months.map((m) => {
            const label = new Date(m.reporting_year, m.reporting_month - 1, 1).toLocaleString(undefined, {
              month: 'long',
              year: 'numeric',
            })
            const active = String(m.reporting_month) === month && String(m.reporting_year) === year
            return (
              <button
                key={`${m.reporting_year}-${m.reporting_month}`}
                type="button"
                onClick={() => {
                  setMonth(String(m.reporting_month))
                  setYear(String(m.reporting_year))
                  setPage(1)
                }}
                className={`rounded-xl px-3 py-2 text-sm font-semibold ${active ? 'btn-primary-action text-white' : 'bg-slate-100 text-slate-700'}`}
              >
                {label}
                <span className="ml-1 text-xs opacity-80">({m.sheet_name})</span>
              </button>
            )
          })}
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard
          label={periodSummary ? 'Brands (month)' : 'Brands (all)'}
          value={formatNumber(Number(periodSummary?.total_brands ?? summary?.total_brands ?? 0))}
          icon={<Layers />}
        />
        <StatCard
          label={periodSummary ? 'Items (month)' : 'Material items'}
          value={formatNumber(Number(periodSummary?.total_items ?? summary?.total_items ?? 0))}
          icon={<Package />}
        />
        <StatCard
          label="Total receipts"
          value={formatNumber(Number(periodSummary?.total_receipts ?? 0))}
          icon={<BarChart3 />}
        />
        <StatCard
          label="Total consumption"
          value={formatNumber(Number(periodSummary?.total_consumption ?? 0))}
          icon={<BarChart3 />}
        />
        <StatCard label="Total wastage" value={formatNumber(Number(periodSummary?.total_wastage ?? 0))} icon={<BarChart3 />} />
        <StatCard
          label="Closing stock"
          value={formatNumber(Number(periodSummary?.total_closing ?? 0))}
          icon={<Package />}
        />
      </div>
      {!monthYear ? (
        <p className="text-sm text-slate-500">
          Select a month tab to see month-specific totals. All-time records: {formatNumber(Number(summary?.total_records ?? 0))}.
        </p>
      ) : null}

      <Card className="space-y-4 p-4">
        <div className="grid gap-3 md:grid-cols-4">
          <Input placeholder="Search item or brand…" value={q} onChange={(e) => setQ(e.target.value)} />
          <Input placeholder="Brand filter" value={brand} onChange={(e) => setBrand(e.target.value)} />
          <Select value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="">All months</option>
            {MONTHS.map((m) => (
              <option key={m} value={m}>
                {new Date(2026, m - 1, 1).toLocaleString(undefined, { month: 'long' })}
              </option>
            ))}
          </Select>
          <Select value={year} onChange={(e) => setYear(e.target.value)}>
            <option value={PACKING_STATEMENT_YEAR}>{PACKING_STATEMENT_YEAR}</option>
          </Select>
        </div>
        <div className="max-h-[min(70vh,720px)] overflow-auto rounded-xl border border-slate-200">
          <DataTable
            columns={columns}
            rows={linesRes?.data ?? []}
            loading={loading}
            rowKey={(r) => r.id}
            bordered
            stickyHeader
            pagination={{
              page,
              pageSize: PAGE_SIZE,
              total: linesRes?.meta?.total ?? 0,
              onChange: setPage,
            }}
            empty={{ title: 'No packing material records', description: 'Upload a Conti Excel report to import monthly data.' }}
          />
        </div>
      </Card>

      {productionRes?.length ? (
        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold text-slate-800">Production &amp; despatch (imported section)</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse border border-slate-200 text-sm">
              <thead>
                <tr className="bg-sky-50 text-left text-xs uppercase text-slate-600">
                  <th className="border border-slate-200 px-3 py-2">Brand</th>
                  <th className="border border-slate-200 px-3 py-2 text-right">Opening</th>
                  <th className="border border-slate-200 px-3 py-2 text-right">Production</th>
                  <th className="border border-slate-200 px-3 py-2 text-right">Despatch</th>
                  <th className="border border-slate-200 px-3 py-2 text-right">Closing</th>
                </tr>
              </thead>
              <tbody>
                {productionRes.map((row) => (
                  <tr key={row.id}>
                    <td className="border border-slate-200 px-3 py-2">{row.brand_name}</td>
                    <td className="border border-slate-200 px-3 py-2 text-right tabular-nums">{fmt(row.opening_balance)}</td>
                    <td className="border border-slate-200 px-3 py-2 text-right tabular-nums">{fmt(row.production_qty)}</td>
                    <td className="border border-slate-200 px-3 py-2 text-right tabular-nums">{fmt(row.despatch_qty)}</td>
                    <td className="border border-slate-200 px-3 py-2 text-right tabular-nums">{fmt(row.closing_balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      <Card className="p-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <History className="size-4" />
          Import history
        </h3>
        <ul className="mt-3 space-y-2 text-sm text-slate-600">
          {(historyRes?.data as { original_filename: string; committed_at: string; uploaded_by_name: string }[] | undefined)?.map(
            (row) => (
              <li
                key={row.committed_at + row.original_filename}
                className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-2"
              >
                <span className="font-medium text-slate-800">{row.original_filename}</span>
                <span>
                  {row.uploaded_by_name ?? 'User'} · {row.committed_at ? new Date(row.committed_at).toLocaleString() : '—'}
                </span>
              </li>
            ),
          )}
          {!historyRes?.data?.length ? <li>No imports yet.</li> : null}
        </ul>
      </Card>

      <PackingContiUploadDialog open={uploadOpen} onClose={() => setUploadOpen(false)} onImported={refresh} />
    </div>
  )
}

function fmt(n: number | null | undefined) {
  if (n == null) return '—'
  return formatNumber(n)
}