import { ImagePlus, Loader2, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { useToast } from '@/context/ToastContext'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/format'

const MAX_BYTES = 3 * 1024 * 1024
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

/** Image picker with preview. `upload` sends the file and returns the stored public URL. */
export function ImageUpload({
  value,
  upload,
  onRemove,
  label = 'Upload image',
  className,
  aspect = 'aspect-square',
  disabled,
}: {
  value: string | null | undefined
  upload: (file: File) => Promise<string>
  onRemove?: () => Promise<void>
  label?: string
  className?: string
  aspect?: string
  disabled?: boolean
}) {
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const pick = async (file: File | undefined) => {
    if (!file) return
    if (!TYPES.includes(file.type)) return toast.error('Unsupported image', 'Use JPG, PNG, WEBP or GIF.')
    if (file.size > MAX_BYTES) return toast.error('Image too large', 'Images must be 3 MB or smaller.')
    setBusy(true)
    try {
      await upload(file)
      toast.success('Image uploaded')
    } catch (err) {
      toast.error('Upload failed', errorMessage(err))
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  const remove = async () => {
    if (!onRemove) return
    setBusy(true)
    try {
      await onRemove()
    } catch (err) {
      toast.error('Could not remove image', errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={cn('group relative overflow-hidden rounded-2xl border border-dashed border-zinc-300 bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900', aspect, className)}>
      {value ? (
        <img src={value} alt="" className="size-full object-cover" />
      ) : (
        <div className="flex size-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-zinc-500">
          <ImagePlus className="size-7 text-zinc-400" />
          {label}
        </div>
      )}
      {!disabled && (
        <div className="absolute inset-0 flex items-center justify-center gap-2 bg-zinc-950/0 opacity-0 transition group-focus-within:bg-zinc-950/45 group-focus-within:opacity-100 group-hover:bg-zinc-950/45 group-hover:opacity-100">
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="rounded-xl bg-white/95 px-3 py-2 text-xs font-semibold text-zinc-800 shadow"
            disabled={busy}
          >
            {value ? 'Replace' : 'Choose image'}
          </button>
          {value && onRemove && (
            <button type="button" onClick={remove} className="rounded-xl bg-white/95 p-2 text-red-600 shadow" aria-label="Remove image" disabled={busy}>
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
      )}
      {busy && (
        <div className="absolute inset-0 flex items-center justify-center bg-white/70 dark:bg-zinc-950/70">
          <Loader2 className="size-6 animate-spin text-wine-600" />
        </div>
      )}
      <input ref={input} type="file" accept={TYPES.join(',')} className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
    </div>
  )
}
