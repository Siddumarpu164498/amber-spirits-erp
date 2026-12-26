import { FileSpreadsheet, Upload, X } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Field'
import { useToast } from '@/context/ToastContext'
import { errorMessage } from '@/lib/api'
import { formatNumber } from '@/lib/format'
import { packingContiService, type ContiPreview } from '@/services/packing-conti.service'

type Props = {
  open: boolean
  onClose: () => void
  onImported: () => void
}

export function PackingContiUploadDialog({ open, onClose, onImported }: Props) {
  const toast = useToast()
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [loading, setLoading] = useState(false)
  const [batchId, setBatchId] = useState<string | null>(null)
  const [preview, setPreview] = useState<ContiPreview | null>(null)
  const [existingMonths, setExistingMonths] = useState<string[]>([])
  const [selectedSheets, setSelectedSheets] = useState<Set<string>>(new Set())
  const [duplicatePolicy, setDuplicatePolicy] = useState<'skip' | 'update' | 'new_version'>('update')

  const reset = useCallback(() => {
    setFile(null)
    setBatchId(null)
    setPreview(null)
    setExistingMonths([])
    setSelectedSheets(new Set())
    setDuplicatePolicy('update')
  }, [])

  const pickFile = (next: File | null) => {
    if (!next) return
    if (!/\.(xlsx|xls)$/i.test(next.name)) {
      toast.error('Unsupported file', 'Choose a .xlsx or .xls workbook.')
      return
    }
    setFile(next)
    setBatchId(null)
    setPreview(null)
  }

  const runPreview = async () => {
    if (!file) return
    setLoading(true)
    try {
      const result = await packingContiService.upload(file)
      setBatchId(result.batchId)
      setPreview(result.preview)
      setExistingMonths(result.existingMonths)
      const names = new Set(result.preview.validSheets.map((s) => s.sheetName))
      setSelectedSheets(names)
      toast.success('Workbook parsed', `${result.preview.totalRecords} rows ready to review.`)
    } catch (e) {
      toast.error('Upload failed', errorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  const toggleSheet = (name: string) => {
    setSelectedSheets((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const confirm = async () => {
    if (!batchId || selectedSheets.size === 0) {
      toast.error('Select sheets', 'Choose at least one monthly report to import.')
      return
    }
    setLoading(true)
    try {
      const res = await packingContiService.confirm(batchId, [...selectedSheets], duplicatePolicy)
      const s = res.data.data
      toast.success(
        'Import complete',
        `${s.imported} new, ${s.updated} updated, ${s.skipped} skipped, ${s.versioned} versioned.`,
      )
      reset()
      onImported()
      onClose()
    } catch (e) {
      toast.error('Import failed', errorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  const previewRows =
    preview?.validSheets
      .filter((s) => selectedSheets.has(s.sheetName))
      .flatMap((s) =>
        s.lines.slice(0, 3).map((line) => ({
          sheet: s.sheetName,
          brand: line.brandName,
          item: line.itemName,
          issues: line.validation_issues?.length ?? 0,
        })),
      )
      .slice(0, 12) ?? []

  return (
    <Modal
      open={open}
      onClose={() => {
        reset()
        onClose()
      }}
      title="Upload Excel report"
      description="Raw & Packing Material Report (Conti). Data is previewed before anything is saved to the database."
      size="xl"
    >
      <div className="space-y-5">
        {!preview ? (
          <>
            <div
              role="button"
              tabIndex={0}
              onDragOver={(e) => {
                e.preventDefault()
                setDragOver(true)
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragOver(false)
                pickFile(e.dataTransfer.files?.[0] ?? null)
              }}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition ${
                dragOver ? 'border-gold-500 bg-gold-50/60' : 'border-slate-200 bg-slate-50/80 hover:border-gold-400'
              }`}
            >
              <Upload className="mb-3 size-10 text-wine-700" />
              <p className="text-sm font-semibold text-slate-800">Drag and drop your Excel file here</p>
              <p className="mt-1 text-sm text-slate-500">or click to browse (.xlsx / .xls, max 15 MB)</p>
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
              />
            </div>
            {file ? (
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3">
                <div className="flex items-center gap-3">
                  <FileSpreadsheet className="size-5 text-emerald-600" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{file.name}</p>
                    <p className="text-xs text-slate-500">{(file.size / 1024).toFixed(1)} KB</p>
                  </div>
                </div>
                <button type="button" className="text-slate-400 hover:text-slate-700" onClick={() => setFile(null)}>
                  <X className="size-5" />
                </button>
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button variant="primary" disabled={!file || loading} onClick={runPreview}>
                {loading ? 'Processing…' : 'Preview import'}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Worksheets" value={String(preview.worksheetCount)} />
              <Stat label="Valid months" value={String(preview.validSheets.length)} />
              <Stat label="Records" value={formatNumber(preview.totalRecords)} />
              <Stat label="Brands / items" value={`${preview.totalBrands} / ${preview.totalItems}`} />
            </div>
            {existingMonths.length > 0 ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Data already exists for: <strong>{existingMonths.join(', ')}</strong>. Choose how to handle duplicates below.
              </p>
            ) : null}
            {preview.formulaAttentionCount > 0 ? (
              <p className="text-sm text-rose-700">
                {preview.formulaAttentionCount} cell(s) have formulas without a cached value — review validation flags in the preview table.
              </p>
            ) : null}
            <div>
              <p className="mb-2 text-sm font-semibold text-slate-800">Monthly sheets to import</p>
              <div className="flex flex-wrap gap-2">
                {preview.validSheets.map((s) => (
                  <label
                    key={s.sheetName}
                    className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={selectedSheets.has(s.sheetName)}
                      onChange={() => toggleSheet(s.sheetName)}
                    />
                    {s.sheetName}
                    {s.reportingMonth ? ` (${s.reportingMonth}/${s.reportingYear})` : ''}
                  </label>
                ))}
              </div>
              {preview.emptySheets.length > 0 ? (
                <p className="mt-2 text-xs text-slate-500">Skipped empty sheets: {preview.emptySheets.join(', ')}</p>
              ) : null}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="text-sm font-medium text-slate-700">
                If the same month, brand, and item already exists
                <Select
                  value={duplicatePolicy}
                  onChange={(e) => setDuplicatePolicy(e.target.value as typeof duplicatePolicy)}
                  className="mt-1"
                >
                  <option value="update">Update existing records</option>
                  <option value="skip">Skip existing records</option>
                  <option value="new_version">Import as new version (keep history)</option>
                </Select>
              </label>
            </div>
            <div className="max-h-56 overflow-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-100 text-xs uppercase text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Sheet</th>
                    <th className="px-3 py-2">Brand</th>
                    <th className="px-3 py-2">Item</th>
                    <th className="px-3 py-2">Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((row, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="px-3 py-2">{row.sheet}</td>
                      <td className="px-3 py-2">{row.brand}</td>
                      <td className="px-3 py-2">{row.item}</td>
                      <td className="px-3 py-2">{row.issues ? `⚠ ${row.issues}` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={reset}>
                Choose another file
              </Button>
              <Button variant="primary" disabled={loading} onClick={confirm}>
                {loading ? 'Saving…' : 'Confirm import'}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-3">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-slate-900">{value}</p>
    </div>
  )
}
