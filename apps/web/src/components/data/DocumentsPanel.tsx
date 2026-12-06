import { Download, FileText, Paperclip, Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Feedback'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { api, errorMessage, get, send, sendForm } from '@/lib/api'
import { formatDateTime } from '@/lib/format'

export type DocumentEntity = 'supplier' | 'purchase' | 'cheque' | 'expense' | 'vehicle' | 'employee' | 'receipt' | 'payment' | 'compliance_document'

interface StoredDocument {
  id: string
  doc_type: string
  file_name: string
  mime_type: string | null
  size_bytes: number
  created_at: string
  uploaded_by_name: string | null
}

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf'
const sizeLabel = (bytes: number) => (bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`)

/** Lists, uploads, opens and deletes the files attached to a record (bills, invoices, cheque images…). */
export function DocumentsPanel({
  entityType,
  entityId,
  canEdit,
  docType = 'other',
  title = 'Attachments',
}: {
  entityType: DocumentEntity
  entityId: string
  canEdit: boolean
  docType?: string
  title?: string
}) {
  const toast = useToast()
  const confirm = useConfirm()
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const { data, loading, reload } = useAsync(
    () => get<StoredDocument[]>('/documents', { entity_type: entityType, entity_id: entityId }),
    [entityType, entityId],
  )

  const upload = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 10 * 1024 * 1024) return toast.error('File too large', 'Attachments must be 10 MB or smaller.')
    setUploading(true)
    try {
      await sendForm('/documents', 'file', file, { entity_type: entityType, entity_id: entityId, doc_type: docType })
      toast.success('File attached', file.name)
      await reload()
    } catch (err) {
      toast.error('Upload failed', errorMessage(err))
    } finally {
      setUploading(false)
      if (input.current) input.current.value = ''
    }
  }

  const open = async (doc: StoredDocument) => {
    try {
      const response = await api.get<Blob>(`/documents/${doc.id}/download`, { responseType: 'blob' })
      const url = URL.createObjectURL(response.data)
      window.open(url, '_blank', 'noopener')
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (err) {
      toast.error('Could not open file', errorMessage(err))
    }
  }

  const remove = async (doc: StoredDocument) => {
    if (!(await confirm({ title: 'Delete attachment?', message: `${doc.file_name} will be permanently removed.`, confirmLabel: 'Delete', danger: true }))) return
    try {
      await send('delete', `/documents/${doc.id}`)
      toast.success('Attachment deleted')
      await reload()
    } catch (err) {
      toast.error('Could not delete', errorMessage(err))
    }
  }

  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-semibold text-zinc-800 dark:text-zinc-200">
          <Paperclip className="size-4 text-zinc-400" /> {title}
        </h4>
        {canEdit && (
          <>
            <Button size="sm" variant="outline" icon={<Upload className="size-3.5" />} loading={uploading} onClick={() => input.current?.click()}>
              Attach file
            </Button>
            <input ref={input} type="file" accept={ACCEPT} className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
          </>
        )}
      </div>
      {loading && !data ? (
        <Skeleton className="h-12 w-full" />
      ) : !data?.length ? (
        <p className="rounded-xl border border-dashed border-zinc-200 px-4 py-3 text-xs text-zinc-500 dark:border-zinc-700">No files attached.</p>
      ) : (
        <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 dark:divide-white/5 dark:border-white/10">
          {data.map((doc) => (
            <li key={doc.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <FileText className="size-4 shrink-0 text-zinc-400" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-zinc-800 dark:text-zinc-200">{doc.file_name}</p>
                <p className="text-xs text-zinc-500">
                  {sizeLabel(doc.size_bytes)} · {formatDateTime(doc.created_at)}
                  {doc.uploaded_by_name ? ` · ${doc.uploaded_by_name}` : ''}
                </p>
              </div>
              <button type="button" onClick={() => void open(doc)} className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/5" aria-label={`Open ${doc.file_name}`}>
                <Download className="size-4" />
              </button>
              {canEdit && (
                <button type="button" onClick={() => void remove(doc)} className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" aria-label={`Delete ${doc.file_name}`}>
                  <Trash2 className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
