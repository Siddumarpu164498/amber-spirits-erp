import { Factory, FolderOpen, Save } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ExportMenu } from '@/components/data/ExportMenu'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { Badge, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { cn, formatDate, formatNumber } from '@/lib/format'
import { unitsService } from '@/services/units.service'
import type { UnitsBrand, UnitsEntry, UnitsSize, UnitsSizeCode } from '@/types/units'

type Cell = { ob_cases: number; day_production: number; day_dispatches: number }
type CellMap = Record<string, Cell>

const keyOf = (brandId: string, size: string) => `${brandId}:${size}`

const emptyCell = (): Cell => ({ ob_cases: 0, day_production: 0, day_dispatches: 0 })

function totalsOf(cell: Cell) {
  const total = cell.ob_cases + cell.day_production
  const closing = total - cell.day_dispatches
  return { total, closing }
}

function todayIso() {
  return new Date().toISOString().slice(0, 10)
}

export function UnitsPage() {
  const { can } = useAuth()
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [branchId, setBranchId] = useState('')
  const [reportDate, setReportDate] = useState(todayIso())
  const [cells, setCells] = useState<CellMap>({})
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)

  const meta = useAsync(() => unitsService.meta(), [])
  const sheet = useAsync(
    () =>
      unitsService.sheet({
        branch_id: branchId || undefined,
        report_date: reportDate,
      }),
    [branchId, reportDate],
    !!meta.data,
  )

  const canUpdate = can('units.update')
  const canCreate = can('units.create')
  const brands = meta.data?.brands ?? []
  const sizes = (meta.data?.sizes ?? []) as UnitsSize[]
  const branches = meta.data?.branches ?? []

  useEffect(() => {
    if (!branchId && branches[0]) setBranchId(branches[0].id)
  }, [branches, branchId])

  useEffect(() => {
    if (!sheet.data) return
    if (!branchId && sheet.data.branch.id) setBranchId(sheet.data.branch.id)
    const next: CellMap = {}
    for (const entry of sheet.data.entries) {
      next[keyOf(entry.brand_id, entry.size_code)] = {
        ob_cases: Number(entry.ob_cases) || 0,
        day_production: Number(entry.day_production) || 0,
        day_dispatches: Number(entry.day_dispatches) || 0,
      }
    }
    setCells(next)
    setDirty(false)
  }, [sheet.data])

  const selectedBranch = branches.find((b) => b.id === branchId) ?? sheet.data?.branch

  const setField = (brandId: string, size: UnitsSizeCode, field: keyof Cell, raw: string) => {
    const n = Number(raw)
    const value = Number.isFinite(n) ? Math.max(0, n) : 0
    setCells((current) => {
      const key = keyOf(brandId, size)
      const prev = current[key] ?? emptyCell()
      return { ...current, [key]: { ...prev, [field]: value } }
    })
    setDirty(true)
  }

  const brandTotal = (brandId: string) => {
    const acc = emptyCell()
    for (const size of sizes) {
      const cell = cells[keyOf(brandId, size.code)] ?? emptyCell()
      acc.ob_cases += cell.ob_cases
      acc.day_production += cell.day_production
      acc.day_dispatches += cell.day_dispatches
    }
    return acc
  }

  const grand = useMemo(() => {
    const acc = emptyCell()
    for (const brand of brands) {
      const t = brandTotal(brand.id)
      acc.ob_cases += t.ob_cases
      acc.day_production += t.day_production
      acc.day_dispatches += t.day_dispatches
    }
    return acc
  }, [brands, sizes, cells])

  const entriesFromCells = (): UnitsEntry[] =>
    Object.entries(cells)
      .map(([key, value]) => {
        const [brand_id, size_code] = key.split(':')
        return {
          brand_id,
          size_code: size_code as UnitsSizeCode,
          ob_cases: value.ob_cases,
          day_production: value.day_production,
          day_dispatches: value.day_dispatches,
        }
      })
      .filter((e) => e.ob_cases > 0 || e.day_production > 0 || e.day_dispatches > 0)

  const save = async () => {
    if (!branchId) return
    setSaving(true)
    try {
      await unitsService.saveSheet({
        branch_id: branchId,
        report_date: reportDate,
        entries: entriesFromCells(),
      })
      toast.success('Units sheet saved', `${selectedBranch?.name ?? 'Branch'} · ${formatDate(reportDate)}`)
      setDirty(false)
      await sheet.reload()
    } catch (err) {
      toast.error('Could not save units sheet', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const openUploadPicker = () => {
    fileRef.current?.click()
  }

  const handleUpload = async (file: File | null) => {
    if (!file) return
    if (!meta.data || !branchId) {
      toast.error('Catalogue not ready', 'Wait for the unit sheet to load, then try again.')
      return
    }
    setUploading(true)
    try {
      const XLSX = await import('xlsx')
      const buffer = await file.arrayBuffer()
      const book = XLSX.read(buffer, { type: 'array' })
      const sheetName = book.SheetNames[0]
      if (!sheetName) throw new Error('Workbook has no sheets')

      // Find the header row that contains Brand + Size (skips title rows like "Production as on …").
      const rowsAoA = XLSX.utils.sheet_to_json<(string | number | null)[]>(book.Sheets[sheetName], {
        header: 1,
        defval: '',
        raw: false,
      }) as (string | number)[][]
      const headerIndex = rowsAoA.findIndex((row) => {
        const cells = row.map((c) => String(c).trim().toLowerCase())
        return cells.some((c) => c === 'brand') && cells.some((c) => c === 'size')
      })
      if (headerIndex < 0) {
        throw new Error('Could not find Brand/Size headers. Export a template from Units first, then upload.')
      }

      const headers = rowsAoA[headerIndex].map((h) => String(h).trim())
      const norm = (value: string) => value.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim()
      const col = (...aliases: string[]) => {
        const wanted = aliases.map(norm)
        return headers.findIndex((h) => wanted.includes(norm(h)))
      }
      const brandCol = col('brand')
      const sizeCol = col('size')
      const obCol = col('ob cases', 'ob. cases', 'ob', 'opening cases', 'opening balance')
      const prodCol = col('day production', 'production', 'day prod')
      const dispCol = col('day dispatches', 'dispatches', 'day dispatch')
      if (brandCol < 0 || sizeCol < 0) {
        throw new Error('Brand and Size columns are required.')
      }

      const brandByName = new Map(
        meta.data.brands.flatMap((b) => [
          [b.name.trim().toLowerCase(), b] as const,
          [b.short_code.trim().toLowerCase(), b] as const,
        ]),
      )
      const sizeCodes = new Set(meta.data.sizes.map((s) => s.code.toUpperCase()))
      const next: CellMap = {}
      let imported = 0
      let clamped = 0
      let lastBrand: (typeof meta.data.brands)[number] | undefined

      const num = (raw: unknown) => {
        if (raw === '' || raw == null) return 0
        const n = Number(String(raw).replace(/,/g, ''))
        return Number.isFinite(n) ? Math.max(0, n) : 0
      }

      for (let i = headerIndex + 1; i < rowsAoA.length; i += 1) {
        const row = rowsAoA[i] ?? []
        const brandRaw = String(row[brandCol] ?? '').trim()
        const sizeRaw = String(row[sizeCol] ?? '').trim().toUpperCase()
        if (/total/i.test(brandRaw)) continue
        if (brandRaw) lastBrand = brandByName.get(brandRaw.toLowerCase())
        const brand = brandRaw ? brandByName.get(brandRaw.toLowerCase()) : lastBrand
        if (!brand || !sizeCodes.has(sizeRaw)) continue

        const ob_cases = obCol >= 0 ? num(row[obCol]) : 0
        const day_production = prodCol >= 0 ? num(row[prodCol]) : 0
        let day_dispatches = dispCol >= 0 ? num(row[dispCol]) : 0
        const available = ob_cases + day_production
        if (day_dispatches > available) {
          day_dispatches = available
          clamped += 1
        }

        next[keyOf(brand.id, sizeRaw)] = { ob_cases, day_production, day_dispatches }
        imported += 1
      }

      if (!imported) {
        throw new Error('No matching Brand/Size rows found. Use Export for the expected template.')
      }

      setCells(next)
      setDirty(true)

      if (canUpdate || canCreate) {
        await unitsService.saveSheet({
          branch_id: branchId,
          report_date: reportDate,
          entries: Object.entries(next)
            .map(([key, value]) => {
              const [brand_id, size_code] = key.split(':')
              return {
                brand_id,
                size_code: size_code as UnitsSizeCode,
                ob_cases: value.ob_cases,
                day_production: value.day_production,
                day_dispatches: value.day_dispatches,
              }
            })
            .filter((e) => e.ob_cases > 0 || e.day_production > 0 || e.day_dispatches > 0),
        })
        toast.success(
          'Upload imported',
          clamped
            ? `${imported} rows from ${file.name}. ${clamped} dispatch value(s) were capped to available cases.`
            : `${imported} rows from ${file.name}`,
        )
        await sheet.reload()
        setDirty(false)
      } else {
        toast.success('File loaded into the grid', 'Save when you have permission to persist.')
      }
    } catch (err) {
      toast.error('Upload failed', errorMessage(err))
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const loading = (meta.loading && !meta.data) || (sheet.loading && !sheet.data && !!branchId)

  return (
    <>
      <PageHeader
        title="Units"
        description="Daily production and dispatches by brand and size for Ongole, Chebrole and Vijayawada units."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Unit branch"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              wrapperClassName="w-44"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
            <Input
              aria-label="Report date"
              type="date"
              value={reportDate}
              onChange={(e) => setReportDate(e.target.value)}
              wrapperClassName="w-44"
            />
            <ExportMenu
              meta={{
                title: `Production as on ${reportDate}`,
                filename: `units-${selectedBranch?.code ?? 'branch'}-${reportDate}`,
                subtitle: selectedBranch ? `Amber Spirits · ${selectedBranch.name}` : 'Amber Spirits',
              }}
              columns={[
                { key: 'brand', header: 'Brand', value: (r) => r.brand },
                { key: 'size', header: 'Size', value: (r) => r.size },
                { key: 'ob', header: 'OB. Cases', value: (r) => r.ob_cases },
                { key: 'prod', header: 'Day Production', value: (r) => r.day_production },
                { key: 'total', header: 'Total', value: (r) => r.total },
                { key: 'disp', header: 'Day Dispatches', value: (r) => r.day_dispatches },
                { key: 'closing', header: 'Closing Cases', value: (r) => r.closing },
              ]}
              load={async () => {
                const rows: Array<{
                  brand: string
                  size: string
                  ob_cases: number
                  day_production: number
                  day_dispatches: number
                  total: number
                  closing: number
                }> = []
                for (const brand of brands) {
                  for (const size of sizes) {
                    const cell = cells[keyOf(brand.id, size.code)] ?? emptyCell()
                    const t = totalsOf(cell)
                    rows.push({
                      brand: brand.name,
                      size: size.code,
                      ob_cases: cell.ob_cases,
                      day_production: cell.day_production,
                      day_dispatches: cell.day_dispatches,
                      total: t.total,
                      closing: t.closing,
                    })
                  }
                  const bt = brandTotal(brand.id)
                  const btot = totalsOf(bt)
                  rows.push({
                    brand: `${brand.short_code} Total`,
                    size: '',
                    ob_cases: bt.ob_cases,
                    day_production: bt.day_production,
                    day_dispatches: bt.day_dispatches,
                    total: btot.total,
                    closing: btot.closing,
                  })
                }
                const gt = totalsOf(grand)
                rows.push({
                  brand: 'Grand Total',
                  size: '',
                  ob_cases: grand.ob_cases,
                  day_production: grand.day_production,
                  day_dispatches: grand.day_dispatches,
                  total: gt.total,
                  closing: gt.closing,
                })
                return rows
              }}
            />
            <Button
              variant="outline"
              icon={<FolderOpen className="size-4" />}
              loading={uploading}
              onClick={openUploadPicker}
              disabled={!canCreate && !canUpdate}
            >
              Upload
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              className="hidden"
              onChange={(e) => void handleUpload(e.target.files?.[0] ?? null)}
            />
            {canUpdate && (
              <Button icon={<Save className="size-4" />} loading={saving} disabled={!dirty || !branchId} onClick={() => void save()}>
                Save
              </Button>
            )}
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone="wine" dot>
          {selectedBranch?.name ?? 'Unit'}
        </Badge>
        <Badge tone="neutral">Production as on {formatDate(reportDate)}</Badge>
        {dirty && <Badge tone="warning">Unsaved changes</Badge>}
      </div>

      {(meta.error || sheet.error) && !meta.data ? (
        <Card>
          <ErrorState
            message={errorMessage(meta.error ?? sheet.error)}
            onRetry={() => void Promise.all([meta.reload(), sheet.reload()])}
          />
        </Card>
      ) : loading ? (
        <Skeleton className="h-[520px] w-full rounded-2xl" />
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="border-b border-rose-200 bg-rose-100 px-4 py-3 text-center dark:border-rose-500/20 dark:bg-rose-500/15">
            <p className="text-sm font-semibold text-rose-900 dark:text-rose-100">
              Amber Spirits Private Ltd
            </p>
            <p className="text-xs text-rose-800/80 dark:text-rose-200/80">
              Production as on {formatDate(reportDate)}
              {selectedBranch ? ` · ${selectedBranch.name} Unit` : ''}
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse text-sm">
              <thead>
                <tr className="bg-rose-200 text-rose-950 dark:bg-rose-500/25 dark:text-rose-50">
                  <th className="border border-rose-300 px-3 py-2 text-left font-semibold dark:border-rose-500/30">Brand</th>
                  <th className="border border-rose-300 px-3 py-2 text-center font-semibold dark:border-rose-500/30">Size</th>
                  <th className="border border-rose-300 px-3 py-2 text-right font-semibold dark:border-rose-500/30">OB. Cases</th>
                  <th className="border border-rose-300 px-3 py-2 text-right font-semibold dark:border-rose-500/30">Day Production</th>
                  <th className="border border-rose-300 px-3 py-2 text-right font-semibold dark:border-rose-500/30">Total</th>
                  <th className="border border-rose-300 px-3 py-2 text-right font-semibold dark:border-rose-500/30">Day Dispatches</th>
                  <th className="border border-rose-300 px-3 py-2 text-right font-semibold dark:border-rose-500/30">Closing Cases</th>
                </tr>
              </thead>
              <tbody>
                {brands.map((brand) => (
                  <BrandBlock
                    key={brand.id}
                    brand={brand}
                    sizes={sizes}
                    cells={cells}
                    canEdit={canUpdate}
                    onChange={setField}
                    total={brandTotal(brand.id)}
                  />
                ))}
                <tr className="bg-rose-100 font-bold dark:bg-rose-500/20">
                  <td colSpan={2} className="border border-zinc-200 px-3 py-2 dark:border-white/10">
                    <span className="inline-flex items-center gap-2">
                      <Factory className="size-4" />
                      Grand Total
                    </span>
                  </td>
                  <SummaryCells cell={grand} emphasize />
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  )
}

function BrandBlock({
  brand,
  sizes,
  cells,
  canEdit,
  onChange,
  total,
}: {
  brand: UnitsBrand
  sizes: UnitsSize[]
  cells: CellMap
  canEdit: boolean
  onChange: (brandId: string, size: UnitsSizeCode, field: keyof Cell, raw: string) => void
  total: Cell
}) {
  return (
    <>
      {sizes.map((size, index) => {
        const cell = cells[keyOf(brand.id, size.code)] ?? emptyCell()
        const { total: rowTotal, closing } = totalsOf(cell)
        return (
          <tr
            key={`${brand.id}-${size.code}`}
            className={cn(index % 2 === 0 ? 'bg-white dark:bg-zinc-950' : 'bg-zinc-50/80 dark:bg-zinc-900/50')}
          >
            <td className="border border-zinc-200 px-3 py-1.5 font-medium text-zinc-900 dark:border-white/10 dark:text-white">
              {index === 0 ? brand.name : ''}
            </td>
            <td className="border border-zinc-200 px-3 py-1.5 text-center font-semibold text-zinc-700 dark:border-white/10 dark:text-zinc-200">
              {size.code}
            </td>
            <EditableCell
              value={cell.ob_cases}
              disabled={!canEdit}
              onChange={(v) => onChange(brand.id, size.code, 'ob_cases', v)}
            />
            <EditableCell
              value={cell.day_production}
              disabled={!canEdit}
              highlight
              onChange={(v) => onChange(brand.id, size.code, 'day_production', v)}
            />
            <td className="border border-zinc-200 px-3 py-1.5 text-right tabular-nums dark:border-white/10">
              {formatNumber(rowTotal)}
            </td>
            <EditableCell
              value={cell.day_dispatches}
              disabled={!canEdit}
              onChange={(v) => onChange(brand.id, size.code, 'day_dispatches', v)}
            />
            <td
              className={cn(
                'border border-zinc-200 px-3 py-1.5 text-right tabular-nums font-medium dark:border-white/10',
                closing < 0 && 'text-red-600',
              )}
            >
              {formatNumber(closing)}
            </td>
          </tr>
        )
      })}
      <tr className="bg-emerald-100 font-semibold text-emerald-950 dark:bg-emerald-500/15 dark:text-emerald-100">
        <td colSpan={2} className="border border-emerald-200 px-3 py-2 dark:border-emerald-500/20">
          {brand.short_code} Total
        </td>
        <SummaryCells cell={total} />
      </tr>
    </>
  )
}

function EditableCell({
  value,
  disabled,
  highlight,
  onChange,
}: {
  value: number
  disabled: boolean
  highlight?: boolean
  onChange: (raw: string) => void
}) {
  return (
    <td
      className={cn(
        'border border-zinc-200 p-0 dark:border-white/10',
        highlight && 'bg-rose-50 dark:bg-rose-500/10',
      )}
    >
      <input
        type="number"
        min={0}
        step="1"
        disabled={disabled}
        value={value || ''}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          'w-full min-w-[5.5rem] bg-transparent px-3 py-1.5 text-right tabular-nums outline-none focus:bg-wine-50 disabled:cursor-default dark:focus:bg-wine-500/10',
          highlight && 'font-medium text-rose-800 dark:text-rose-200',
        )}
      />
    </td>
  )
}

function SummaryCells({ cell, emphasize }: { cell: Cell; emphasize?: boolean }) {
  const { total, closing } = totalsOf(cell)
  return (
    <>
      <td className="border border-zinc-200 px-3 py-2 text-right tabular-nums dark:border-white/10">{formatNumber(cell.ob_cases)}</td>
      <td
        className={cn(
          'border border-zinc-200 px-3 py-2 text-right tabular-nums dark:border-white/10',
          emphasize && 'bg-rose-200/70 dark:bg-rose-500/25',
        )}
      >
        {formatNumber(cell.day_production)}
      </td>
      <td className="border border-zinc-200 px-3 py-2 text-right tabular-nums dark:border-white/10">{formatNumber(total)}</td>
      <td className="border border-zinc-200 px-3 py-2 text-right tabular-nums dark:border-white/10">{formatNumber(cell.day_dispatches)}</td>
      <td className="border border-zinc-200 px-3 py-2 text-right tabular-nums dark:border-white/10">{formatNumber(closing)}</td>
    </>
  )
}
