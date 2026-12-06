import { Camera, Trash2 } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, CardHeader } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { Badge } from '@/components/ui/Feedback'
import { Avatar } from '@/components/ui/Misc'
import { useAuth, useSession } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { ApiError, errorMessage } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { authService } from '@/services/auth.service'

export function ProfileTab() {
  const session = useSession()
  const { setSession } = useAuth()
  const toast = useToast()
  const { user } = session
  const [fullName, setFullName] = useState(user.fullName)
  const [phone, setPhone] = useState(user.phone ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (fullName.trim().length < 2) return setErrors({ fullName: 'Name is too short' })
    setErrors({})
    setSaving(true)
    try {
      setSession(await authService.updateProfile({ fullName: fullName.trim(), phone: phone.trim() || null }))
      toast.success('Profile updated')
    } catch (error) {
      if (error instanceof ApiError) setErrors(error.fields)
      toast.error('Could not update profile', errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const upload = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 2 * 1024 * 1024) return toast.error('Image too large', 'Choose an image under 2 MB.')
    setUploading(true)
    try {
      setSession(await authService.uploadAvatar(file))
      toast.success('Profile photo updated')
    } catch (error) {
      toast.error('Upload failed', errorMessage(error))
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const removePhoto = async () => {
    try {
      setSession(await authService.removeAvatar())
      toast.success('Profile photo removed')
    } catch (error) {
      toast.error('Could not remove photo', errorMessage(error))
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
      <Card className="p-6 text-center">
        <div className="relative mx-auto w-fit">
          <Avatar name={user.fullName} src={user.avatarUrl} size="xl" className="ring-4" />
          <button
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="absolute right-0 bottom-0 flex size-8 items-center justify-center rounded-full bg-wine-600 text-zinc-950 shadow-lg ring-2 ring-white transition hover:bg-wine-500 dark:ring-zinc-900"
            aria-label="Change photo"
          >
            <Camera className="size-4" />
          </button>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
        </div>
        <h3 className="mt-4 text-lg font-semibold text-zinc-900 dark:text-white">{user.fullName}</h3>
        <p className="text-sm text-zinc-500">{user.email}</p>
        <div className="mt-3 flex justify-center">
          <Badge tone="wine">{user.role.name}</Badge>
        </div>
        {uploading && <p className="mt-3 text-xs text-zinc-500">Uploading…</p>}
        {user.avatarUrl && !uploading && (
          <Button variant="ghost" size="sm" className="mt-3" icon={<Trash2 className="size-3.5" />} onClick={removePhoto}>
            Remove photo
          </Button>
        )}
        <dl className="mt-6 space-y-2 border-t border-zinc-100 pt-5 text-left text-sm dark:border-white/5">
          <div className="flex justify-between gap-3">
            <dt className="text-zinc-500">Username</dt>
            <dd className="font-medium text-zinc-800 dark:text-zinc-200">{user.username}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-zinc-500">Access</dt>
            <dd className="text-right font-medium text-zinc-800 dark:text-zinc-200">
              {session.isCompanyWide ? 'All branches' : session.branches.map((b) => b.name).join(', ')}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-zinc-500">Previous sign-in</dt>
            <dd className="font-medium text-zinc-800 dark:text-zinc-200">{formatDateTime(user.lastLoginAt)}</dd>
          </div>
        </dl>
      </Card>

      <Card className="xl:col-span-2">
        <CardHeader title="Personal information" description="Your name and contact number appear on records you create." />
        <form onSubmit={save} className="grid grid-cols-1 gap-4 p-6 sm:grid-cols-2" noValidate>
          <Input label="Full name" required value={fullName} onChange={(e) => setFullName(e.target.value)} error={errors.fullName} />
          <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} error={errors.phone} />
          <Input label="Email" value={user.email} disabled hint="Contact an administrator to change your email." />
          <Input label="Role" value={user.role.name} disabled />
          <div className="sm:col-span-2 flex justify-end">
            <Button type="submit" loading={saving}>
              Save changes
            </Button>
          </div>
        </form>
      </Card>
    </div>
  )
}
