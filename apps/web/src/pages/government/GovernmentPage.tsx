import { Building2, Download, FolderOpen, Save, Tags, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Input, Select } from '@/components/ui/Field'
import { Badge, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { exportToExcel } from '@/lib/export'
import { cn, formatNumber, todayIso } from '@/lib/format'
import { governmentService } from '@/services/government.service'
import type {
  GovernmentBrand,
  GovernmentBrandCategory,
  GovernmentDepot,
  GovernmentEntry,
} from '@/types/government'

const BRAND_CATEGORIES: { code: GovernmentBrandCategory | 'ALL'; label: string; short: string }[] = [
  { code: 'ALL', label: 'All brands', short: 'All' },
  { code: 'W', label: 'W-Whisky', short: 'W-Whisky' },
  { code: 'Y', label: 'Y-Brandy', short: 'Y-Brandy' },
  { code: 'G', label: 'G-Gin', short: 'G-Gin' },
  { code: 'E', label: 'E-Wine', short: 'E-Wine' },
  { code: 'V', label: 'V-Vodka', short: 'V-Vodka' },
  { code: 'R', label: 'R-Rum', short: 'R-Rum' },
  { code: 'B', label: 'B-Beer', short: 'B-Beer' },
  { code: 'M', label: 'M-Breezer', short: 'M-Breezer' },
  { code: 'L', label: 'L-Liqueur', short: 'L-Liqueur' },
  { code: 'T', label: 'T-Tequila', short: 'T-Tequila' },
]

type CellMap = Record<string, { quantity: number; market_share_pct: number }>

const cellKey = (depotId: string, brandId: string) => `${depotId}:${brandId}`

const MONTHS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
]

function daysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate()
}

function periodLabel(year: number, month: number, day: number) {
  const short = MONTHS.find((m) => m.value === month)?.label.slice(0, 3) ?? String(month)
  return `${day} ${short}'${String(year).slice(-2)}`
}

function entriesFromMap(map: CellMap): GovernmentEntry[] {
  return Object.entries(map)
    .map(([key, value]) => {
      const [depot_id, brand_id] = key.split(':')
      return { depot_id, brand_id, quantity: value.quantity || 0, market_share_pct: value.market_share_pct || 0 }
    })
    .filter((e) => e.quantity > 0 || e.market_share_pct > 0)
}

export function GovernmentPage() {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const fileRef = useRef<HTMLInputElement>(null)
  // Opens on today's sheet; the date pickers move to any other day.
  const [year, setYear] = useState(() => Number(todayIso().slice(0, 4)))
  const [month, setMonth] = useState(() => Number(todayIso().slice(5, 7)))
  const [day, setDay] = useState(() => Number(todayIso().slice(8, 10)))
  const [yearText, setYearText] = useState(() => todayIso().slice(0, 4))
  const [cells, setCells] = useState<CellMap>({})
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [brandsOpen, setBrandsOpen] = useState(false)
  const [categoryFilter, setCategoryFilter] = useState<GovernmentBrandCategory | 'ALL'>('ALL')
  const [brandModalFocus, setBrandModalFocus] = useState<GovernmentBrandCategory | 'ALL'>('ALL')
  const [brandSearch, setBrandSearch] = useState('')
  const [savingBrandId, setSavingBrandId] = useState<string | null>(null)

  const dayOptions = useMemo(
    () => Array.from({ length: daysInMonth(year, month) }, (_, i) => i + 1),
    [year, month],
  )

  useEffect(() => {
    const max = daysInMonth(year, month)
    if (day > max) setDay(max)
  }, [year, month, day])

  const meta = useAsync(() => governmentService.meta(), [])
  const sheet = useAsync(() => governmentService.sheet({ year, month, day }), [year, month, day])
  const periods = useAsync(() => governmentService.periods(), [])

  const canUpdate = can('government.update')
  const canCreate = can('government.create')
  const canDelete = can('government.delete')

  useEffect(() => {
    if (!sheet.data) return
    const next: CellMap = {}
    for (const entry of sheet.data.entries) {
      next[cellKey(entry.depot_id, entry.brand_id)] = {
        quantity: Number(entry.quantity) || 0,
        market_share_pct: Number(entry.market_share_pct) || 0,
      }
    }
    setCells(next)
    setDirty(false)
  }, [sheet.data])

  const depots = meta.data?.depots ?? []
  const allBrands = meta.data?.brands ?? []
  const brands = useMemo(
    () => (categoryFilter === 'ALL' ? allBrands : allBrands.filter((b) => b.category === categoryFilter)),
    [allBrands, categoryFilter],
  )
  const regions = meta.data?.regions ?? []
  const brandsByCategory = useMemo(() => {
    const groups: Record<GovernmentBrandCategory, GovernmentBrand[]> = {
      W: [],
      Y: [],
      G: [],
      E: [],
      V: [],
      R: [],
      B: [],
      M: [],
      L: [],
      T: [],
    }
    for (const brand of allBrands) {
      const key = (brand.category || 'Y') as GovernmentBrandCategory
      if (groups[key]) groups[key].push(brand)
      else groups.Y.push(brand)
    }
    return groups
  }, [allBrands])

  const setBrandCategory = async (brandId: string, category: GovernmentBrandCategory) => {
    setSavingBrandId(brandId)
    try {
      await governmentService.updateBrand(brandId, { category })
      toast.success('Brand category updated')
      await meta.reload()
    } catch (err) {
      toast.error('Could not update brand', errorMessage(err))
    } finally {
      setSavingBrandId(null)
    }
  }

  const depotsByRegion = useMemo(() => {
    return regions.map((region) => ({
      region,
      depots: depots.filter((d) => d.region_id === region.id),
    }))
  }, [regions, depots])

  const setCell = (depotId: string, brandId: string, field: 'quantity' | 'market_share_pct', raw: string) => {
    const n = Number(raw)
    const value = Number.isFinite(n) ? n : 0
    setCells((current) => {
      const key = cellKey(depotId, brandId)
      const prev = current[key] ?? { quantity: 0, market_share_pct: 0 }
      return { ...current, [key]: { ...prev, [field]: value } }
    })
    setDirty(true)
  }

  const regionTotals = (regionDepots: GovernmentDepot[]) => {
    const totals: Record<string, { quantity: number; market_share_pct: number }> = {}
    for (const brand of brands) {
      let qty = 0
      let ms = 0
      let msCount = 0
      for (const depot of regionDepots) {
        const cell = cells[cellKey(depot.id, brand.id)]
        if (!cell) continue
        qty += cell.quantity || 0
        if (cell.market_share_pct > 0) {
          ms += cell.market_share_pct
          msCount += 1
        }
      }
      totals[brand.id] = { quantity: qty, market_share_pct: msCount ? ms / msCount : 0 }
    }
    return totals
  }

  const grandTotals = useMemo(() => regionTotals(depots), [depots, brands, cells])
  const grandQuantity = useMemo(
    () => Object.values(grandTotals).reduce((sum, total) => sum + total.quantity, 0),
    [grandTotals],
  )
  const shareOfGrand = (qty: number) => (grandQuantity > 0 ? Number(((qty / grandQuantity) * 100).toFixed(2)) : 0)

  const save = async () => {
    setSaving(true)
    try {
      await governmentService.saveSheet({
        year,
        month,
        day,
        entries: entriesFromMap(cells),
      })
      toast.success('Government sheet saved', periodLabel(year, month, day))
      setDirty(false)
      await Promise.all([sheet.reload(), periods.reload()])
    } catch (err) {
      toast.error('Could not save sheet', errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const removeSheet = async () => {
    if (!sheet.data?.report_id) {
      toast.error('Nothing to delete', 'This date has no saved sheet yet.')
      return
    }
    const label = periodLabel(year, month, day)
    const ok = await confirm({
      title: `Delete the ${label} government sheet?`,
      message: 'All entries for this date are removed permanently. This cannot be undone.',
      confirmLabel: 'Delete sheet',
      danger: true,
    })
    if (!ok) return
    setDeleting(true)
    try {
      await governmentService.deleteSheet({ year, month, day })
      toast.success('Government sheet deleted', label)
      setCells({})
      setDirty(false)
      await Promise.all([sheet.reload(), periods.reload()])
    } catch (err) {
      toast.error('Could not delete sheet', errorMessage(err))
    } finally {
      setDeleting(false)
    }
  }

  const exportSheet = async () => {
    if (!depots.length || !brands.length) return
    const rows: Record<string, string | number>[] = []
    for (const group of depotsByRegion) {
      for (const depot of group.depots) {
        const row: Record<string, string | number> = {
          Region: group.region.name,
          Depot: depot.name,
        }
        let rowQty = 0
        for (const brand of brands) {
          const cell = cells[cellKey(depot.id, brand.id)] ?? { quantity: 0, market_share_pct: 0 }
          row[brand.name] = cell.quantity
          row[`${brand.name} MS%`] = cell.market_share_pct
          rowQty += cell.quantity
        }
        const label = periodLabel(year, month, day)
        row[label] = rowQty
        row[`${label} MS%`] = shareOfGrand(rowQty)
        rows.push(row)
      }
      const sub = regionTotals(group.depots)
      const subRow: Record<string, string | number> = { Region: group.region.name, Depot: `${group.region.name} Total` }
      let subQty = 0
      for (const brand of brands) {
        subRow[brand.name] = sub[brand.id]?.quantity ?? 0
        subRow[`${brand.name} MS%`] = Number((sub[brand.id]?.market_share_pct ?? 0).toFixed(2))
        subQty += sub[brand.id]?.quantity ?? 0
      }
      const label = periodLabel(year, month, day)
      subRow[label] = subQty
      subRow[`${label} MS%`] = shareOfGrand(subQty)
      rows.push(subRow)
    }
    const grand: Record<string, string | number> = { Region: 'All', Depot: 'Grand Total' }
    for (const brand of brands) {
      grand[brand.name] = grandTotals[brand.id]?.quantity ?? 0
      grand[`${brand.name} MS%`] = Number((grandTotals[brand.id]?.market_share_pct ?? 0).toFixed(2))
    }
    const label = periodLabel(year, month, day)
    grand[label] = grandQuantity
    grand[`${label} MS%`] = grandQuantity ? 100 : 0
    rows.push(grand)

    const columns = [
      { key: 'Region', header: 'Region' },
      { key: 'Depot', header: 'Depot' },
      ...brands.flatMap((b) => [
        { key: b.name, header: b.name },
        { key: `${b.name} MS%`, header: `${b.name} MS%` },
      ]),
      { key: label, header: label },
      { key: `${label} MS%`, header: `${label} MS%` },
    ]
    await exportToExcel(
      {
        title: 'Government Depots',
        filename: `government-${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      },
      columns,
      rows,
    )
    toast.success('Exported Excel file')
  }

  const openUploadPicker = () => {
    fileRef.current?.click()
  }

  const handleUpload = async (file: File | null) => {
    if (!file) return
    if (!meta.data) {
      toast.error('Catalogue not loaded', 'Wait for depots and brands to load, then try again.')
      return
    }
    setUploading(true)
    try {
      const XLSX = await import('xlsx')
      const buffer = await file.arrayBuffer()
      const book = XLSX.read(buffer, { type: 'array' })
      const sheetName = book.SheetNames[0]
      if (!sheetName) throw new Error('Workbook has no sheets')
      const matrix = XLSX.utils.sheet_to_json<Record<string, unknown>>(book.Sheets[sheetName], { defval: '' })
      if (!matrix.length) throw new Error('Sheet is empty')

      const depotByName = new Map(meta.data.depots.map((d) => [d.name.trim().toLowerCase(), d]))
      const next: CellMap = { ...cells }
      let imported = 0

      for (const row of matrix) {
        const depotName = String(row.Depot ?? row.depot ?? '').trim()
        if (!depotName || /total/i.test(depotName)) continue
        const depot = depotByName.get(depotName.toLowerCase())
        if (!depot) continue
        for (const brand of meta.data.brands) {
          const qtyRaw = row[brand.name] ?? row[brand.code]
          const msRaw = row[`${brand.name} MS%`] ?? row[`${brand.name} MS`] ?? row[`${brand.code}_ms`]
          const quantity = Number(qtyRaw)
          const market_share_pct = Number(msRaw)
          if (!Number.isFinite(quantity) && !Number.isFinite(market_share_pct)) continue
          next[cellKey(depot.id, brand.id)] = {
            quantity: Number.isFinite(quantity) ? Math.max(0, quantity) : 0,
            market_share_pct: Number.isFinite(market_share_pct) ? Math.min(100, Math.max(0, market_share_pct)) : 0,
          }
          imported += 1
        }
      }

      if (!imported) throw new Error('No matching depot/brand rows found. Use Export for the expected template.')

      setCells(next)
      setDirty(true)

      if (canCreate || canUpdate) {
        await governmentService.importSheet({
          year,
          month,
          day,
          entries: entriesFromMap(next),
        })
        toast.success('Upload imported', `${imported} cells from ${file.name}`)
        await Promise.all([sheet.reload(), periods.reload()])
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

  const loading = (meta.loading && !meta.data) || (sheet.loading && !sheet.data)

  return (
    <>
      <PageHeader
        title="Government"
        description="AP government depot offtake and market share by brand — Rayalaseema and Coastal depots."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Day"
              value={day}
              onChange={(e) => setDay(Number(e.target.value))}
              wrapperClassName="w-24"
            >
              {dayOptions.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Month"
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              wrapperClassName="w-36"
            >
              {MONTHS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </Select>
            <Input
              aria-label="Year"
              type="number"
              min={2000}
              max={2100}
              value={yearText}
              onChange={(e) => {
                // Only switch sheets once a full, valid year is typed (not on every keystroke).
                setYearText(e.target.value)
                const typed = Number(e.target.value)
                if (Number.isInteger(typed) && typed >= 2000 && typed <= 2100) setYear(typed)
              }}
              onBlur={() => setYearText(String(year))}
              wrapperClassName="w-28"
            />
            <Badge tone="wine">{periodLabel(year, month, day)}</Badge>
            {sheet.data?.report_id ? (
              <Badge tone="success">Saved</Badge>
            ) : (
              <Badge tone="neutral">Unsaved date</Badge>
            )}
            <Button
              variant="outline"
              icon={<Tags className="size-4" />}
              onClick={() => {
                setBrandModalFocus(categoryFilter === 'ALL' ? 'W' : categoryFilter)
                setBrandSearch('')
                setBrandsOpen(true)
              }}
            >
              Brands
            </Button>
            <Select
              aria-label="Brand category"
              value={categoryFilter}
              onChange={(e) => {
                const next = e.target.value as GovernmentBrandCategory | 'ALL'
                setCategoryFilter(next)
                if (next !== 'ALL') {
                  setBrandModalFocus(next)
                  setBrandSearch('')
                  setBrandsOpen(true)
                }
              }}
              wrapperClassName="w-40"
            >
              {BRAND_CATEGORIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.short}
                </option>
              ))}
            </Select>
            <Button variant="outline" icon={<Download className="size-4" />} onClick={() => void exportSheet()}>
              Export
            </Button>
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
              <Button icon={<Save className="size-4" />} loading={saving} disabled={!dirty} onClick={() => void save()}>
                Save
              </Button>
            )}
            {canDelete && (
              <Button
                variant="outline"
                icon={<Trash2 className="size-4" />}
                loading={deleting}
                disabled={!sheet.data?.report_id}
                onClick={() => void removeSheet()}
              >
                Delete
              </Button>
            )}
          </div>
        }
      />

      {(meta.error || sheet.error) && !meta.data ? (
        <Card>
          <ErrorState message={errorMessage(meta.error ?? sheet.error)} onRetry={() => void Promise.all([meta.reload(), sheet.reload()])} />
        </Card>
      ) : loading ? (
        <Skeleton className="h-[480px] w-full rounded-2xl" />
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="min-w-max w-full border-collapse text-sm">
              <thead>
                <tr className="bg-wine-800 text-white">
                  <th rowSpan={2} className="sticky left-0 z-20 border border-wine-700 bg-wine-800 px-3 py-2 text-left font-semibold">
                    Depot
                  </th>
                  {brands.map((brand) => (
                    <th key={brand.id} colSpan={2} className="border border-wine-700 px-2 py-2 text-center font-semibold">
                      {brand.name}
                    </th>
                  ))}
                  <th rowSpan={2} className="border border-wine-700 px-3 py-2 text-center font-semibold">
                    {periodLabel(year, month, day)}
                  </th>
                </tr>
                <tr className="bg-wine-700 text-zinc-950">
                  {brands.map((brand) => (
                    <BrandSubHeaders key={brand.id} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {depotsByRegion.map(({ region, depots: regionDepots }) => {
                  const sub = regionTotals(regionDepots)
                  return (
                    <RegionBlock
                      key={region.id}
                      regionName={region.name}
                      depots={regionDepots}
                      brands={brands}
                      cells={cells}
                      canEdit={canUpdate}
                      onChange={setCell}
                      subtotals={sub}
                    />
                  )
                })}
                <tr className="bg-wine-50 font-semibold dark:bg-wine-500/10">
                  <td className="sticky left-0 z-10 border border-zinc-200 bg-wine-50 px-3 py-2 dark:border-white/10 dark:bg-wine-950">
                    Grand Total
                  </td>
                  {brands.map((brand) => (
                    <TotalCells key={brand.id} quantity={grandTotals[brand.id]?.quantity ?? 0} ms={grandTotals[brand.id]?.market_share_pct ?? 0} />
                  ))}
                  <td className="border border-zinc-200 px-3 py-2 text-right tabular-nums dark:border-white/10">
                    {formatNumber(Object.values(grandTotals).reduce((s, t) => s + t.quantity, 0))}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {dirty && (
            <p className="border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
              You have unsaved changes.
            </p>
          )}
        </Card>
      )}

      <Modal
        open={brandsOpen}
        onClose={() => setBrandsOpen(false)}
        title="Government brands"
        description="Pick a spirit type to browse every brand name. Black & Gold is under Y — Brandy."
        size="lg"
        footer={
          <Button variant="outline" onClick={() => setBrandsOpen(false)}>
            Close
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {BRAND_CATEGORIES.filter((c) => c.code !== 'ALL').map((cat) => (
              <Button
                key={cat.code}
                size="sm"
                variant={brandModalFocus === cat.code ? 'primary' : 'outline'}
                onClick={() => setBrandModalFocus(cat.code as GovernmentBrandCategory)}
              >
                {cat.short} ({brandsByCategory[cat.code as GovernmentBrandCategory]?.length ?? 0})
              </Button>
            ))}
          </div>
          <Input
            aria-label="Search brands"
            placeholder="Search brand names…"
            value={brandSearch}
            onChange={(e) => setBrandSearch(e.target.value)}
          />
          {BRAND_CATEGORIES.filter((c) => c.code !== 'ALL')
            .filter((c) => brandModalFocus === 'ALL' || brandModalFocus === c.code)
            .map((cat) => {
              const code = cat.code as GovernmentBrandCategory
              const q = brandSearch.trim().toLowerCase()
              const list = (brandsByCategory[code] ?? []).filter((b) => !q || b.name.toLowerCase().includes(q))
              return (
                <section key={code} className="rounded-2xl border border-zinc-200 p-4 dark:border-white/10">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-zinc-900 dark:text-white">{cat.label}</h3>
                      <p className="text-xs text-zinc-500">
                        {list.length} brand{list.length === 1 ? '' : 's'}
                        {q ? ' matching search' : ''}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant={categoryFilter === code ? 'primary' : 'outline'}
                      onClick={() => {
                        setCategoryFilter(code)
                        setBrandsOpen(false)
                      }}
                    >
                      Show in sheet
                    </Button>
                  </div>
                  {list.length === 0 ? (
                    <p className="text-sm text-zinc-500">No brands in this category yet.</p>
                  ) : (
                    <ul className="max-h-80 space-y-2 overflow-y-auto pr-1">
                      {list.map((brand, index) => (
                        <li
                          key={brand.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-50 px-3 py-2 dark:bg-zinc-800/60"
                        >
                          <span className="min-w-0 flex-1 font-medium text-zinc-900 dark:text-white">
                            <span className="mr-2 text-xs tabular-nums text-zinc-400">{index + 1}.</span>
                            {brand.name}
                          </span>
                          {canUpdate ? (
                            <Select
                              aria-label={`Category for ${brand.name}`}
                              value={brand.category || 'Y'}
                              disabled={savingBrandId === brand.id}
                              onChange={(e) => void setBrandCategory(brand.id, e.target.value as GovernmentBrandCategory)}
                              wrapperClassName="w-40"
                            >
                              <option value="W">W-Whisky</option>
                              <option value="Y">Y-Brandy</option>
                              <option value="G">G-Gin</option>
                              <option value="E">E-Wine</option>
                              <option value="V">V-Vodka</option>
                              <option value="R">R-Rum</option>
                              <option value="B">B-Beer</option>
                              <option value="M">M-Breezer</option>
                              <option value="L">L-Liqueur</option>
                              <option value="T">T-Tequila</option>
                            </Select>
                          ) : (
                            <Badge tone="wine">{brand.category || 'Y'}</Badge>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )
            })}
          <Button
            variant="outline"
            className="w-full"
            onClick={() => {
              setCategoryFilter('ALL')
              setBrandsOpen(false)
            }}
          >
            Show all brands in sheet
          </Button>
        </div>
      </Modal>
    </>
  )
}

function BrandSubHeaders() {
  return (
    <>
      <th className="border border-wine-600 px-2 py-1 text-center text-xs font-medium">Qty</th>
      <th className="border border-wine-600 px-2 py-1 text-center text-xs font-medium">MS%</th>
    </>
  )
}

function RegionBlock({
  regionName,
  depots,
  brands,
  cells,
  canEdit,
  onChange,
  subtotals,
}: {
  regionName: string
  depots: GovernmentDepot[]
  brands: GovernmentBrand[]
  cells: CellMap
  canEdit: boolean
  onChange: (depotId: string, brandId: string, field: 'quantity' | 'market_share_pct', raw: string) => void
  subtotals: Record<string, { quantity: number; market_share_pct: number }>
}) {
  return (
    <>
      <tr className="bg-zinc-100 dark:bg-zinc-800/80">
        <td
          colSpan={2 + brands.length * 2}
          className="sticky left-0 border border-zinc-200 px-3 py-1.5 text-xs font-bold tracking-wide text-zinc-700 uppercase dark:border-white/10 dark:text-zinc-200"
        >
          <span className="inline-flex items-center gap-2">
            <Building2 className="size-3.5" />
            {regionName}
          </span>
        </td>
      </tr>
      {depots.map((depot, index) => {
        const rowQty = brands.reduce((sum, brand) => sum + (cells[cellKey(depot.id, brand.id)]?.quantity ?? 0), 0)
        return (
          <tr
            key={depot.id}
            className={cn(
              index % 2 === 0 ? 'bg-white dark:bg-zinc-950' : 'bg-zinc-50/80 dark:bg-zinc-900/40',
            )}
          >
            <td className="sticky left-0 z-10 border border-zinc-200 bg-inherit px-3 py-1.5 font-medium text-zinc-900 dark:border-white/10 dark:text-white">
              {depot.name}
            </td>
            {brands.map((brand) => {
              const cell = cells[cellKey(depot.id, brand.id)] ?? { quantity: 0, market_share_pct: 0 }
              return (
                <EditablePair
                  key={brand.id}
                  quantity={cell.quantity}
                  ms={cell.market_share_pct}
                  disabled={!canEdit}
                  onQuantity={(v) => onChange(depot.id, brand.id, 'quantity', v)}
                  onMs={(v) => onChange(depot.id, brand.id, 'market_share_pct', v)}
                />
              )
            })}
            <td className="border border-zinc-200 px-3 py-1.5 text-right tabular-nums font-medium dark:border-white/10">
              {formatNumber(rowQty)}
            </td>
          </tr>
        )
      })}
      <tr className="bg-zinc-200/70 font-semibold dark:bg-zinc-800">
        <td className="sticky left-0 z-10 border border-zinc-200 bg-zinc-200/70 px-3 py-2 dark:border-white/10 dark:bg-zinc-800">
          {regionName} Total
        </td>
        {brands.map((brand) => (
          <TotalCells key={brand.id} quantity={subtotals[brand.id]?.quantity ?? 0} ms={subtotals[brand.id]?.market_share_pct ?? 0} />
        ))}
        <td className="border border-zinc-200 px-3 py-2 text-right tabular-nums dark:border-white/10">
          {formatNumber(Object.values(subtotals).reduce((s, t) => s + t.quantity, 0))}
        </td>
      </tr>
    </>
  )
}

function EditablePair({
  quantity,
  ms,
  disabled,
  onQuantity,
  onMs,
}: {
  quantity: number
  ms: number
  disabled: boolean
  onQuantity: (value: string) => void
  onMs: (value: string) => void
}) {
  return (
    <>
      <td className="border border-zinc-200 p-0 dark:border-white/10">
        <input
          type="number"
          min={0}
          step="1"
          disabled={disabled}
          value={quantity || ''}
          onChange={(e) => onQuantity(e.target.value)}
          className="w-20 bg-transparent px-2 py-1.5 text-right tabular-nums outline-none focus:bg-wine-50 disabled:cursor-default dark:focus:bg-wine-500/10"
        />
      </td>
      <td className="border border-zinc-200 p-0 dark:border-white/10">
        <input
          type="number"
          min={0}
          max={100}
          step="0.01"
          disabled={disabled}
          value={ms || ''}
          onChange={(e) => onMs(e.target.value)}
          className="w-16 bg-transparent px-2 py-1.5 text-right tabular-nums outline-none focus:bg-wine-50 disabled:cursor-default dark:focus:bg-wine-500/10"
        />
      </td>
    </>
  )
}

function TotalCells({ quantity, ms }: { quantity: number; ms: number }) {
  return (
    <>
      <td className="border border-zinc-200 px-2 py-2 text-right tabular-nums dark:border-white/10">{formatNumber(quantity)}</td>
      <td className="border border-zinc-200 px-2 py-2 text-right tabular-nums dark:border-white/10">{ms ? ms.toFixed(2) : '0'}</td>
    </>
  )
}
