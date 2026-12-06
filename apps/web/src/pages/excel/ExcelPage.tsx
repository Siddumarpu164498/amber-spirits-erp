import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  History,
  Upload,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { DataTable, type Column } from '@/components/data/DataTable'
import { SearchInput } from '@/components/data/Filters'
import { humanize, toneFor } from '@/components/data/Stats'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader, PageHeader } from '@/components/ui/Card'
import { Checkbox, Select } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { Tabs } from '@/components/ui/Misc'
import { useAuth, useSession } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useDebounce } from '@/hooks/useDebounce'
import { useBranchParam } from '@/hooks/useListQuery'
import { ApiError, errorMessage } from '@/lib/api'
import { cn, formatDateTime, formatNumber } from '@/lib/format'
import { excelService } from '@/services/excel.service'
import type {
  ExcelImportDetail,
  ExcelImportRow,
  ExcelImportSummary,
  ExcelPreviewResult,
  ExcelValidateResult,
  ImportOptions,
  ImportStatus,
  ImportType,
  RowStatus,
} from '@/types/excel'

const WIZARD_STEPS = [
  { id: 1, label: 'Type & branch' },
  { id: 2, label: 'Upload' },
  { id: 3, label: 'Map columns' },
  { id: 4, label: 'Validate' },
  { id: 5, label: 'Import' },
] as const

const MAX_FILE_BYTES = 15 * 1024 * 1024

export function ExcelPage() {
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'history' || params.get('import') ? 'history' : 'import'
  const highlightId = params.get('import')

  return (
    <>
      <PageHeader
        title="Excel Management"
        description="Import sales, stock, purchases, expenses, attendance, payments and suppliers from spreadsheets."
      />
      <div className="mb-6">
        <Tabs
          tabs={[
            { id: 'import', label: 'New import', icon: <Upload /> },
            { id: 'history', label: 'Import history', icon: <History /> },
          ]}
          active={tab}
          onChange={(id) => setParams(id === 'history' ? { tab: 'history' } : {})}
        />
      </div>
      {tab === 'import' ? (
        can('excel.create') ? (
          <ImportWizard onImported={(id) => setParams({ tab: 'history', import: id })} />
        ) : (
          <Card>
            <EmptyState
              icon={<FileSpreadsheet />}
              title="Import not permitted"
              description="You can view import history, but creating imports requires the excel.create permission."
              action={
                <Button variant="outline" onClick={() => setParams({ tab: 'history' })}>
                  View history
                </Button>
              }
            />
          </Card>
        )
      ) : (
        <ImportHistory highlightId={highlightId} canCreate={can('excel.create')} />
      )}
    </>
  )
}

/**
 * Import wizard. On the Excel page the user picks a data type; module pages (Import button next
 * to Export) pass `fixedType` so the type is preset and the template download is the first step.
 */
export function ImportWizard({ onImported, fixedType }: { onImported: (id: string) => void; fixedType?: ImportType }) {
  const session = useSession()
  const toast = useToast()
  const confirm = useConfirm()
  const headerBranch = useBranchParam()

  const { data: types, loading: typesLoading, error: typesError, reload: reloadTypes } = useAsync(
    () => excelService.types(),
    [],
  )

  const [step, setStep] = useState(1)
  const [importType, setImportType] = useState<ImportType | ''>(fixedType ?? '')
  const [branchId, setBranchId] = useState(headerBranch.branch_id ?? '')
  const [file, setFile] = useState<File | null>(null)
  const [sheetName, setSheetName] = useState('')
  const [preview, setPreview] = useState<ExcelPreviewResult | null>(null)
  const [mapping, setMapping] = useState<Record<string, string | null>>({})
  const [options, setOptions] = useState<ImportOptions>({})
  const [validation, setValidation] = useState<ExcelValidateResult | null>(null)
  const [rowStatusFilter, setRowStatusFilter] = useState<RowStatus | ''>('')
  const [rowPage, setRowPage] = useState(1)
  const [duplicateStrategy, setDuplicateStrategy] = useState<'skip' | 'update'>('skip')
  const [importResult, setImportResult] = useState<ExcelImportSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [overwriteOpen, setOverwriteOpen] = useState(false)
  const [overwriteCount, setOverwriteCount] = useState(0)
  const [dragOver, setDragOver] = useState(false)

  const selectedType = types?.find((t) => t.type === importType) ?? null
  const allowedTypes = useMemo(() => (types ?? []).filter((t) => t.allowed), [types])

  useEffect(() => {
    if (headerBranch.branch_id) setBranchId(headerBranch.branch_id)
  }, [headerBranch.branch_id])

  const { data: rowPageData, loading: rowsLoading } = useAsync(
    async () => {
      if (!preview || step < 4) return null
      return excelService.rows(preview.id, {
        page: rowPage,
        pageSize: 20,
        status: rowStatusFilter || undefined,
      })
    },
    [preview?.id, step, rowPage, rowStatusFilter],
    !!preview && step >= 4,
  )

  const pickFile = (next: File | null) => {
    if (!next) return
    if (!/\.(xlsx|xls)$/i.test(next.name)) {
      toast.error('Invalid file', 'Upload an Excel file (.xlsx or .xls).')
      return
    }
    if (next.size > MAX_FILE_BYTES) {
      toast.error('File too large', 'Maximum size is 15 MB.')
      return
    }
    setFile(next)
    setSheetName('')
    setPreview(null)
    setValidation(null)
    setImportResult(null)
  }

  const downloadTemplate = async () => {
    if (!importType) return
    try {
      await excelService.downloadTemplate(importType)
      toast.success('Template downloaded')
    } catch (err) {
      toast.error('Could not download template', errorMessage(err))
    }
  }

  const goUpload = async () => {
    if (!importType || !file || !selectedType) return
    if (selectedType.branch_required && !branchId) {
      toast.error('Branch required', 'Choose the branch these records belong to.')
      return
    }
    setBusy(true)
    try {
      if (preview) {
        try {
          await excelService.cancel(preview.id)
        } catch {
          /* previous import may already be gone */
        }
      }
      const result = await excelService.preview(file, {
        import_type: importType,
        branch_id: selectedType.branch_required || branchId ? branchId || undefined : undefined,
        sheet_name: sheetName || undefined,
      })
      setPreview(result)
      setSheetName(result.sheet_name)
      setMapping({ ...result.suggested_mapping })
      setOptions(
        importType === 'sales'
          ? { update_stock: true }
          : importType === 'purchases'
            ? { receive_and_verify: false }
            : importType === 'expenses'
              ? { expense_status: 'pending' }
              : {},
      )
      setValidation(null)
      setImportResult(null)
      setStep(3)
      if (result.previous_import) {
        toast.warning(
          'Duplicate file detected',
          `This file was already imported as “${result.previous_import.file_name}” on ${formatDateTime(result.previous_import.created_at)}.`,
        )
      }
    } catch (err) {
      toast.error('Could not read spreadsheet', errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const runValidate = async () => {
    if (!preview) return
    setBusy(true)
    try {
      const result = await excelService.validate(preview.id, { column_mapping: mapping, options })
      setValidation(result)
      setDuplicateStrategy(result.supports_update ? duplicateStrategy : 'skip')
      setRowStatusFilter('')
      setRowPage(1)
      setStep(4)
      toast.success('Validation complete', `${result.valid} valid · ${result.invalid} invalid · ${result.duplicate} duplicate`)
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) {
        toast.error('Mapping incomplete', errorMessage(err))
      } else {
        toast.error('Validation failed', errorMessage(err))
      }
    } finally {
      setBusy(false)
    }
  }

  const runImport = async (confirmOverwrite = false) => {
    if (!preview) return
    setBusy(true)
    try {
      const result = await excelService.import(preview.id, {
        duplicate_strategy: duplicateStrategy,
        confirm_overwrite: confirmOverwrite,
      })
      setImportResult(result)
      setOverwriteOpen(false)
      setStep(5)
      toast.success('Import finished', `${result.success_rows} imported · ${result.failed_rows} failed · ${result.skipped_rows} skipped`)
      onImported(result.id)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.code === 'CONFIRM_OVERWRITE') {
        const match = err.message.match(/(\d+)/)
        setOverwriteCount(match ? Number(match[1]) : 0)
        setOverwriteOpen(true)
      } else {
        toast.error('Import failed', errorMessage(err))
      }
    } finally {
      setBusy(false)
    }
  }

  const cancelCurrent = async () => {
    if (!preview || importResult) return
    const ok = await confirm({
      title: 'Cancel this import?',
      message: 'Stored preview rows will be deleted. You can upload the file again later.',
      confirmLabel: 'Cancel import',
      danger: true,
    })
    if (!ok) return
    try {
      await excelService.cancel(preview.id)
      toast.success('Import cancelled')
      setPreview(null)
      setValidation(null)
      setFile(null)
      setStep(1)
    } catch (err) {
      toast.error('Could not cancel', errorMessage(err))
    }
  }

  if (typesError && !types) {
    return (
      <Card>
        <ErrorState message={errorMessage(typesError)} onRetry={reloadTypes} />
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      <ol className="flex flex-wrap gap-2">
        {WIZARD_STEPS.map((item) => (
          <li
            key={item.id}
            className={cn(
              'inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium',
              step === item.id
                ? 'bg-wine-600 text-zinc-950'
                : step > item.id
                  ? 'bg-wine-50 text-wine-700 dark:bg-wine-500/10 dark:text-wine-300'
                  : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800',
            )}
          >
            <span className="flex size-5 items-center justify-center rounded-full bg-black/10 text-[11px]">{item.id}</span>
            {item.label}
          </li>
        ))}
      </ol>

      {step === 1 && (
        <Card className="p-5 sm:p-6">
          {typesLoading && !types ? (
            <div className="space-y-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : (
            <div className="space-y-5">
              {fixedType && selectedType && (
                <div className="rounded-2xl border border-wine-200 bg-wine-50/60 p-4 dark:border-wine-500/30 dark:bg-wine-500/10">
                  <p className="font-semibold text-zinc-900 dark:text-white">{selectedType.label}</p>
                  <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">{selectedType.description}</p>
                  <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-zinc-600 dark:text-zinc-300">
                    <li><b>Download the template</b> below and fill one row per record (keep the column headings).</li>
                    <li>Upload the filled file — columns are matched automatically.</li>
                    <li>Check the validation results, then import. Rows with errors are skipped and can be downloaded as a report.</li>
                  </ol>
                </div>
              )}
              {fixedType && !selectedType && !typesLoading && (
                <EmptyState icon={<FileSpreadsheet />} title="Import not permitted" description="Your role cannot import this data type." />
              )}
              <div className={cn('grid grid-cols-1 gap-3 md:grid-cols-2', fixedType && 'hidden')}>
                {allowedTypes.map((type) => (
                  <button
                    key={type.type}
                    type="button"
                    onClick={() => setImportType(type.type)}
                    className={cn(
                      'rounded-2xl border p-4 text-left transition',
                      importType === type.type
                        ? 'border-wine-500 bg-wine-50/60 ring-2 ring-wine-500/30 dark:bg-wine-500/10'
                        : 'border-zinc-200 hover:border-zinc-300 dark:border-white/10',
                    )}
                  >
                    <p className="font-semibold text-zinc-900 dark:text-white">{type.label}</p>
                    <p className="mt-1 text-sm text-zinc-500">{type.description}</p>
                    {type.branch_required && (
                      <Badge className="mt-2" tone="warning">
                        Branch required
                      </Badge>
                    )}
                  </button>
                ))}
              </div>
              {selectedType?.branch_required && (
                <Select
                  label="Branch"
                  required
                  value={branchId}
                  onChange={(e) => setBranchId(e.target.value)}
                  wrapperClassName="max-w-md"
                >
                  <option value="">Select branch…</option>
                  {session.branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </Select>
              )}
              {!selectedType?.branch_required && selectedType && !session.isCompanyWide && (
                <Select
                  label="Branch (optional)"
                  value={branchId}
                  onChange={(e) => setBranchId(e.target.value)}
                  wrapperClassName="max-w-md"
                >
                  <option value="">Company / assigned scope</option>
                  {session.branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </Select>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={fixedType ? 'primary' : 'outline'}
                  icon={<Download className="size-4" />}
                  disabled={!importType}
                  onClick={() => void downloadTemplate()}
                >
                  {fixedType ? '1. Download template' : 'Download template'}
                </Button>
                <Button
                  variant={fixedType ? 'outline' : 'primary'}
                  icon={<ChevronRight className="size-4" />}
                  disabled={!importType || !selectedType || (selectedType?.branch_required && !branchId)}
                  onClick={() => setStep(2)}
                >
                  {fixedType ? '2. Upload filled file' : 'Continue'}
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {step === 2 && (
        <Card className="p-5 sm:p-6">
          <div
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
            className={cn(
              'flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition',
              dragOver ? 'border-wine-500 bg-wine-50/50 dark:bg-wine-500/10' : 'border-zinc-300 dark:border-white/15',
            )}
          >
            <Upload className="mb-3 size-8 text-zinc-400" />
            <p className="font-medium text-zinc-800 dark:text-zinc-100">Drag & drop an Excel file here</p>
            <p className="mt-1 text-sm text-zinc-500">.xlsx or .xls · max 15 MB</p>
            <label className="mt-4">
              <span className="inline-flex h-10 cursor-pointer items-center rounded-xl bg-wine-600 px-4 text-sm font-medium text-zinc-950 hover:bg-wine-500">
                Choose file
              </span>
              <input
                type="file"
                accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                className="hidden"
                onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
              />
            </label>
            {file && (
              <p className="mt-4 flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-200">
                <FileSpreadsheet className="size-4" />
                {file.name} · {(file.size / 1024).toFixed(0)} KB
                <button type="button" className="rounded p-1 text-zinc-400 hover:text-zinc-700" aria-label="Remove file" onClick={() => setFile(null)}>
                  <X className="size-4" />
                </button>
              </p>
            )}
          </div>
          {preview && preview.sheet_names.length > 1 && (
            <Select
              wrapperClassName="mt-4 max-w-md"
              label="Sheet"
              value={sheetName}
              onChange={(e) => setSheetName(e.target.value)}
              hint="Re-upload after changing sheet to re-read rows from that worksheet."
            >
              {preview.sheet_names.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          )}
          {!preview && (
            <p className="mt-3 text-xs text-zinc-500">The first worksheet is used by default. Multi-sheet workbooks can switch sheets after upload.</p>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="outline" icon={<ChevronLeft className="size-4" />} onClick={() => setStep(1)}>
              Back
            </Button>
            <Button loading={busy} disabled={!file} onClick={() => void goUpload()}>
              {preview ? 'Re-upload & continue' : 'Upload & preview'}
            </Button>
          </div>
        </Card>
      )}

      {step === 3 && preview && (
        <Card className="p-5 sm:p-6">
          {preview.previous_import && (
            <div className="mb-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <div>
                <p className="font-medium">This file was imported before</p>
                <p className="mt-0.5 text-amber-800/80 dark:text-amber-100/70">
                  “{preview.previous_import.file_name}” on {formatDateTime(preview.previous_import.created_at)} ({humanize(preview.previous_import.status)}).
                  Continuing may create duplicate business records unless you use update for supported types.
                </p>
              </div>
            </div>
          )}
          {preview.sheet_names.length > 1 && (
            <Select
              label="Sheet"
              value={sheetName}
              onChange={(e) => setSheetName(e.target.value)}
              hint="Changing sheet requires re-uploading the file."
              wrapperClassName="mb-4 max-w-md"
              disabled
            >
              {preview.sheet_names.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          )}
          <div className="space-y-3">
            {preview.fields.map((field) => (
              <div key={field.key} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_1fr]">
                <div>
                  <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
                    {field.label}
                    {field.required && <span className="ml-0.5 text-wine-600">*</span>}
                  </p>
                  {field.help && <p className="text-xs text-zinc-500">{field.help}</p>}
                </div>
                <Select
                  aria-label={`Map ${field.label}`}
                  value={mapping[field.key] ?? ''}
                  onChange={(e) => setMapping({ ...mapping, [field.key]: e.target.value || null })}
                >
                  <option value="">— Not mapped —</option>
                  {preview.headers.map((header) => (
                    <option key={header} value={header}>
                      {header}
                    </option>
                  ))}
                </Select>
              </div>
            ))}
          </div>

          {(preview.import_type === 'sales' || preview.import_type === 'purchases' || preview.import_type === 'expenses') && (
            <div className="mt-5 space-y-3 rounded-xl border border-zinc-100 p-4 dark:border-white/5">
              <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">Import options</p>
              {preview.import_type === 'sales' && (
                <Checkbox
                  checked={!!options.update_stock}
                  onChange={(checked) => setOptions({ ...options, update_stock: checked })}
                  label="Deduct branch stock for imported sales"
                />
              )}
              {preview.import_type === 'purchases' && (
                <Checkbox
                  checked={!!options.receive_and_verify}
                  onChange={(checked) => setOptions({ ...options, receive_and_verify: checked })}
                  label="Receive and verify goods (increase stock immediately)"
                />
              )}
              {preview.import_type === 'expenses' && (
                <Select
                  label="Expense status"
                  value={options.expense_status ?? 'pending'}
                  onChange={(e) => setOptions({ ...options, expense_status: e.target.value as 'pending' | 'approved' })}
                  wrapperClassName="max-w-xs"
                >
                  <option value="pending">Pending approval</option>
                  <option value="approved">Approved</option>
                </Select>
              )}
            </div>
          )}

          <div className="mt-6 overflow-x-auto">
            <p className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-200">Preview (first rows)</p>
            <table className="w-full min-w-[480px] text-sm">
              <thead>
                <tr className="border-b border-zinc-100 text-left text-xs uppercase text-zinc-500 dark:border-white/5">
                  {preview.headers.map((header) => (
                    <th key={header} className="px-3 py-2 font-semibold">
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.sample.map((row, index) => (
                  <tr key={index} className="border-b border-zinc-50 dark:border-white/5">
                    {preview.headers.map((header) => (
                      <td key={header} className="px-3 py-2 text-zinc-700 dark:text-zinc-300">
                        {formatSampleCell(row[header])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setStep(2)}>
              Back
            </Button>
            <Button variant="ghost" onClick={() => void cancelCurrent()}>
              Cancel import
            </Button>
            <Button loading={busy} onClick={() => void runValidate()}>
              Validate rows
            </Button>
          </div>
        </Card>
      )}

      {step === 4 && preview && validation && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: 'Total', value: validation.total_rows },
              { label: 'Valid', value: validation.valid },
              { label: 'Invalid', value: validation.invalid },
              { label: 'Duplicates', value: validation.duplicate },
            ].map((stat) => (
              <button
                key={stat.label}
                type="button"
                onClick={() => {
                  const map: Record<string, RowStatus | ''> = {
                    Total: '',
                    Valid: 'valid',
                    Invalid: 'invalid',
                    Duplicates: 'duplicate',
                  }
                  setRowStatusFilter(map[stat.label] ?? '')
                  setRowPage(1)
                }}
                className="surface p-4 text-left"
              >
                <p className="text-xs text-zinc-500">{stat.label}</p>
                <p className="text-xl font-bold text-zinc-900 dark:text-white">{formatNumber(stat.value)}</p>
              </button>
            ))}
          </div>

          <Card>
            <CardHeader
              title="Validation results"
              description="Review row errors before importing into the database."
              action={
                <div className="flex flex-wrap gap-2">
                  <Select
                    aria-label="Filter by status"
                    value={rowStatusFilter}
                    onChange={(e) => {
                      setRowStatusFilter(e.target.value as RowStatus | '')
                      setRowPage(1)
                    }}
                    className="sm:w-40"
                  >
                    <option value="">All statuses</option>
                    <option value="valid">Valid</option>
                    <option value="invalid">Invalid</option>
                    <option value="duplicate">Duplicate</option>
                  </Select>
                  <Button
                    variant="outline"
                    size="sm"
                    icon={<Download className="size-4" />}
                    onClick={() =>
                      void excelService
                        .downloadErrorReport(preview.id, `import-errors-${preview.id}.xlsx`)
                        .then(() => toast.success('Error report downloaded'))
                        .catch((err) => toast.error('Download failed', errorMessage(err)))
                    }
                  >
                    Error report
                  </Button>
                </div>
              }
            />
            <div className="p-2 sm:p-4">
              <DataTable
                columns={rowColumns()}
                rows={rowPageData?.data}
                rowKey={(row) => String(row.row_number)}
                loading={rowsLoading}
                empty={{ icon: <FileSpreadsheet />, title: 'No rows for this filter' }}
                pagination={
                  rowPageData
                    ? {
                        page: rowPageData.pagination.page,
                        pageSize: rowPageData.pagination.pageSize,
                        total: rowPageData.pagination.total,
                        onChange: setRowPage,
                      }
                    : undefined
                }
              />
            </div>
          </Card>

          <Card className="p-5 sm:p-6">
            <p className="mb-3 text-sm font-semibold text-zinc-800 dark:text-zinc-100">Duplicate strategy</p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <label className={cn('flex-1 cursor-pointer rounded-xl border p-4', duplicateStrategy === 'skip' && 'border-wine-500 ring-2 ring-wine-500/20')}>
                <input
                  type="radio"
                  className="sr-only"
                  checked={duplicateStrategy === 'skip'}
                  onChange={() => setDuplicateStrategy('skip')}
                />
                <span className="font-medium">Skip duplicates</span>
                <span className="mt-1 block text-xs text-zinc-500">Existing records stay unchanged.</span>
              </label>
              <label
                className={cn(
                  'flex-1 rounded-xl border p-4',
                  validation.supports_update ? 'cursor-pointer' : 'cursor-not-allowed opacity-50',
                  duplicateStrategy === 'update' && 'border-wine-500 ring-2 ring-wine-500/20',
                )}
              >
                <input
                  type="radio"
                  className="sr-only"
                  disabled={!validation.supports_update}
                  checked={duplicateStrategy === 'update'}
                  onChange={() => setDuplicateStrategy('update')}
                />
                <span className="font-medium">Update duplicates</span>
                <span className="mt-1 block text-xs text-zinc-500">
                  {validation.supports_update
                    ? 'Overwrite matching records after confirmation.'
                    : 'This import type cannot overwrite existing records.'}
                </span>
              </label>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setStep(3)}>
                Back to mapping
              </Button>
              <Button variant="ghost" onClick={() => void cancelCurrent()}>
                Cancel
              </Button>
              <Button
                loading={busy}
                disabled={validation.valid === 0 && !(validation.duplicate > 0 && duplicateStrategy === 'update')}
                icon={<CheckCircle2 className="size-4" />}
                onClick={() => void runImport(false)}
              >
                Import into database
              </Button>
            </div>
          </Card>
        </div>
      )}

      {step === 5 && importResult && (
        <Card className="p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="size-8 text-emerald-600" />
            <div>
              <h3 className="text-lg font-semibold text-zinc-900 dark:text-white">Import {humanize(importResult.status)}</h3>
              <p className="mt-1 text-sm text-zinc-500">{importResult.file_name}</p>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Imported / updated', importResult.success_rows],
              ['Failed', importResult.failed_rows],
              ['Skipped', importResult.skipped_rows],
              ['Total rows', importResult.total_rows],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl bg-zinc-50 p-4 dark:bg-white/[0.03]">
                <p className="text-xs text-zinc-500">{label}</p>
                <p className="text-xl font-bold">{formatNumber(Number(value))}</p>
              </div>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            {(importResult.failed_rows > 0 || importResult.skipped_rows > 0) && (
              <Button
                variant="outline"
                icon={<Download className="size-4" />}
                onClick={() =>
                  void excelService
                    .downloadErrorReport(importResult.id)
                    .then(() => toast.success('Error report downloaded'))
                    .catch((err) => toast.error('Download failed', errorMessage(err)))
                }
              >
                Download error report
              </Button>
            )}
            <Button
              onClick={() => {
                setStep(1)
                setFile(null)
                setPreview(null)
                setValidation(null)
                setImportResult(null)
                setImportType('')
              }}
            >
              New import
            </Button>
            <Button variant="outline" onClick={() => onImported(importResult.id)}>
              View in history
            </Button>
          </div>
        </Card>
      )}

      <Modal
        open={overwriteOpen}
        onClose={() => !busy && setOverwriteOpen(false)}
        title="Overwrite existing records?"
        description={`${overwriteCount || 'Some'} row(s) match existing data and will be updated. This cannot be undone automatically.`}
        locked={busy}
        footer={
          <>
            <Button variant="outline" disabled={busy} onClick={() => setOverwriteOpen(false)}>
              Cancel
            </Button>
            <Button loading={busy} onClick={() => void runImport(true)}>
              Confirm overwrite
            </Button>
          </>
        }
      >
        <p className="text-sm text-zinc-600 dark:text-zinc-300">
          Choose confirm only if you intend to replace the existing values with the spreadsheet data.
        </p>
      </Modal>
    </div>
  )
}

function formatSampleCell(value: unknown) {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string' && value.startsWith('__date:')) return value.slice(7)
  return String(value)
}

function rowColumns(): Column<ExcelImportRow>[] {
  return [
    { key: 'row_number', header: 'Row', render: (row) => row.row_number + 1 },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <Badge tone={toneFor(row.status)}>{humanize(row.status)}</Badge>,
    },
    {
      key: 'errors',
      header: 'Problems',
      render: (row) =>
        row.errors?.length ? (
          <span className="text-red-600 dark:text-red-400">{row.errors.join('; ')}</span>
        ) : (
          <span className="text-zinc-400">—</span>
        ),
    },
    {
      key: 'data',
      header: 'Data',
      hideOnMobile: true,
      render: (row) => (
        <span className="line-clamp-2 max-w-md text-xs text-zinc-500">
          {Object.entries(row.data)
            .slice(0, 4)
            .map(([k, v]) => `${k}: ${formatSampleCell(v)}`)
            .join(' · ')}
        </span>
      ),
    },
  ]
}

function ImportHistory({ highlightId, canCreate }: { highlightId: string | null; canCreate: boolean }) {
  const toast = useToast()
  const confirm = useConfirm()
  const branch = useBranchParam()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<ImportStatus | ''>('')
  const [importType, setImportType] = useState<ImportType | ''>('')
  const [page, setPage] = useState(1)
  const debounced = useDebounce(search.trim())
  const [detailId, setDetailId] = useState<string | null>(highlightId)

  useEffect(() => {
    if (highlightId) setDetailId(highlightId)
  }, [highlightId])

  const { data, loading, error, reload } = useAsync(
    () =>
      excelService.list({
        page,
        pageSize: 20,
        search: debounced || undefined,
        status: status || undefined,
        import_type: importType || undefined,
        ...branch,
      }),
    [page, debounced, status, importType, branch.branch_id],
  )

  const { data: detail, loading: detailLoading, error: detailError, reload: reloadDetail } = useAsync(
    async () => (detailId ? excelService.get(detailId) : null),
    [detailId],
    !!detailId,
  )

  const cancelImport = async (row: ExcelImportSummary) => {
    const ok = await confirm({
      title: `Cancel ${row.file_name}?`,
      message: 'Unfinished preview/validation data will be removed.',
      confirmLabel: 'Cancel import',
      danger: true,
    })
    if (!ok) return
    try {
      await excelService.cancel(row.id)
      toast.success('Import cancelled')
      if (detailId === row.id) setDetailId(null)
      await reload()
    } catch (err) {
      toast.error('Could not cancel', errorMessage(err))
    }
  }

  const columns: Column<ExcelImportSummary>[] = [
    {
      key: 'file_name',
      header: 'File',
      render: (row) => (
        <div>
          <p className="font-medium text-zinc-900 dark:text-white">{row.file_name}</p>
          <p className="text-xs text-zinc-500">{humanize(row.import_type)} · {row.branch_name ?? 'Company-wide'}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <Badge tone={toneFor(row.status)} dot>
          {humanize(row.status)}
        </Badge>
      ),
    },
    {
      key: 'counts',
      header: 'Rows',
      hideOnMobile: true,
      render: (row) => (
        <span className="text-xs text-zinc-600 dark:text-zinc-300">
          {formatNumber(row.success_rows)} ok · {formatNumber(row.failed_rows)} fail · {formatNumber(row.skipped_rows)} skip / {formatNumber(row.total_rows)}
        </span>
      ),
    },
    {
      key: 'created_at',
      header: 'Uploaded',
      hideOnMobile: true,
      render: (row) => (
        <div className="text-xs">
          <p>{formatDateTime(row.created_at)}</p>
          <p className="text-zinc-500">{row.imported_by_name ?? '—'}</p>
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" onClick={() => setDetailId(row.id)}>
            Details
          </Button>
          {canCreate && (row.status === 'previewed' || row.status === 'validated') && (
            <Button size="sm" variant="ghost" onClick={() => void cancelImport(row)}>
              Cancel
            </Button>
          )}
          {(row.failed_rows > 0 || row.skipped_rows > 0 || row.duplicate_rows > 0) && (
            <Button
              size="sm"
              variant="outline"
              icon={<Download className="size-3.5" />}
              onClick={() =>
                void excelService
                  .downloadErrorReport(row.id)
                  .catch((err) => toast.error('Download failed', errorMessage(err)))
              }
              aria-label="Download error report"
            />
          )}
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row">
        <SearchInput value={search} onChange={(value) => { setSearch(value); setPage(1) }} placeholder="Search by file name…" />
        <Select
          aria-label="Filter by type"
          value={importType}
          onChange={(e) => { setImportType(e.target.value as ImportType | ''); setPage(1) }}
          wrapperClassName="lg:w-44"
        >
          <option value="">All types</option>
          {(['sales', 'stock', 'purchases', 'expenses', 'attendance', 'payments', 'suppliers', 'products', 'customers', 'employees', 'cheques', 'vehicles', 'fuel_logs', 'maintenance', 'batches', 'sales_targets'] as ImportType[]).map((type) => (
            <option key={type} value={type}>
              {humanize(type)}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => { setStatus(e.target.value as ImportStatus | ''); setPage(1) }}
          wrapperClassName="lg:w-48"
        >
          <option value="">All statuses</option>
          {(['previewed', 'validated', 'completed', 'partially_completed', 'failed', 'cancelled'] as ImportStatus[]).map((value) => (
            <option key={value} value={value}>
              {humanize(value)}
            </option>
          ))}
        </Select>
      </div>

      <Card>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(row) => row.id}
          loading={loading}
          error={error}
          onRetry={reload}
          empty={{ icon: <History />, title: 'No imports yet', description: 'Completed and in-progress imports appear here.' }}
          pagination={
            data
              ? { page: data.pagination.page, pageSize: data.pagination.pageSize, total: data.pagination.total, onChange: setPage }
              : undefined
          }
          rowClassName={(row) => (highlightId === row.id ? 'bg-wine-50/50 dark:bg-wine-500/10' : undefined)}
        />
      </Card>

      <Modal
        open={!!detailId}
        onClose={() => setDetailId(null)}
        title={detail?.file_name ?? 'Import details'}
        description={detail ? `${humanize(detail.import_type)} · ${detail.branch_name ?? 'Company-wide'}` : undefined}
        size="lg"
      >
        {detailError ? (
          <ErrorState message={errorMessage(detailError)} onRetry={reloadDetail} />
        ) : detailLoading && !detail ? (
          <div className="space-y-3">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : detail ? (
          <ImportDetailBody detail={detail} />
        ) : null}
      </Modal>
    </div>
  )
}

function ImportDetailBody({ detail }: { detail: ExcelImportDetail }) {
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap gap-2">
        <Badge tone={toneFor(detail.status)}>{humanize(detail.status)}</Badge>
        <Badge tone="neutral">{formatNumber(detail.total_rows)} rows</Badge>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <DetailItem label="Valid" value={formatNumber(detail.valid_rows)} />
        <DetailItem label="Duplicates" value={formatNumber(detail.duplicate_rows)} />
        <DetailItem label="Success" value={formatNumber(detail.success_rows)} />
        <DetailItem label="Failed" value={formatNumber(detail.failed_rows)} />
        <DetailItem label="Skipped" value={formatNumber(detail.skipped_rows)} />
        <DetailItem label="Uploaded" value={formatDateTime(detail.created_at)} />
        <DetailItem label="By" value={detail.imported_by_name ?? '—'} />
        <DetailItem label="Completed" value={detail.completed_at ? formatDateTime(detail.completed_at) : '—'} />
        <DetailItem label="Sheet" value={detail.sheet_name ?? '—'} />
      </dl>
      {!!detail.row_counts?.length && (
        <div>
          <p className="mb-2 font-medium text-zinc-800 dark:text-zinc-100">Row status counts</p>
          <ul className="flex flex-wrap gap-2">
            {detail.row_counts.map((row) => (
              <li key={row.status}>
                <Badge tone={toneFor(row.status)}>
                  {humanize(row.status)}: {row.count}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="font-medium text-zinc-800 dark:text-zinc-100">{value}</dd>
    </div>
  )
}
