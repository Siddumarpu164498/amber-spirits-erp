import { ArrowLeft, KeyRound, Lock, Mail, MailCheck, ShieldCheck } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { FullScreenLoader } from '@/components/layout/Guards'
import { Button } from '@/components/ui/Button'
import { Input, PasswordInput } from '@/components/ui/Field'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { ApiError, errorMessage } from '@/lib/api'
import { readLastLogin } from '@/lib/lastLogin'
import { authService } from '@/services/auth.service'
import { AuthShell, isStrongEnough, PasswordStrength } from './AuthShell'

const RECOVERY_COPY = {
  heading: 'Locked out? We’ll get you back in.',
  subheading: 'Password reset links are single-use, expire shortly after they are sent, and sign out every existing session.',
}

export function ForgotPasswordPage() {
  // Pre-filled with the username last used on this device.
  const [identifier, setIdentifier] = useState(() => readLastLogin()?.identifier ?? '')
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!identifier.trim()) return setError('Enter your email or username')
    setError(null)
    setSubmitting(true)
    try {
      const result = await authService.forgotPassword(identifier.trim())
      setSent(result.message)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthShell {...RECOVERY_COPY}>
      <BackToLogin />
      {sent ? (
        <div className="animate-slide-up text-center">
          <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-300">
            <MailCheck className="size-7" />
          </span>
          <h2 className="mt-5 font-display text-2xl font-bold text-white">Check your inbox</h2>
          <p className="mt-2 text-sm text-white/55">{sent}</p>
          <p className="mt-6 text-xs text-white/40">Didn’t get it? Check spam, or ask an administrator to reset your password.</p>
        </div>
      ) : (
        <>
          <h2 className="font-display text-3xl font-bold text-white">Forgot password</h2>
          <p className="mt-2 text-sm text-white/55">Enter your email or username and we’ll email you a reset link.</p>
          <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
            <Input
              label="Email or username"
              icon={<Mail />}
              autoFocus
              autoComplete="username"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              error={error ?? undefined}
            />
            <Button
              type="submit"
              size="lg"
              className="w-full border-0 bg-gradient-to-b from-gold-400 to-gold-600 text-black shadow-lg shadow-gold-600/25 hover:from-gold-300 hover:to-gold-500"
              loading={submitting}
            >
              Send reset link
            </Button>
          </form>
        </>
      )}
    </AuthShell>
  )
}

export function ResetPasswordPage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const toast = useToast()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!isStrongEnough(password)) next.newPassword = 'Use at least 8 characters with letters and numbers'
    if (password !== confirm) next.confirm = 'Passwords do not match'
    setErrors(next)
    if (Object.keys(next).length) return

    setSubmitting(true)
    try {
      const result = await authService.resetPassword({ token, newPassword: password })
      toast.success('Password updated', result.message)
      navigate('/login', { replace: true })
    } catch (err) {
      setErrors(err instanceof ApiError && Object.keys(err.fields).length ? err.fields : { form: errorMessage(err) })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthShell {...RECOVERY_COPY}>
      <BackToLogin />
      {!token ? (
        <div className="text-center">
          <h2 className="font-display text-2xl font-bold text-white">Invalid reset link</h2>
          <p className="mt-2 text-sm text-white/55">This link is missing its token. Request a new one.</p>
          <Link to="/forgot-password" className="mt-6 inline-block text-sm font-semibold text-gold-300 hover:text-gold-200">
            Request a new link
          </Link>
        </div>
      ) : (
        <>
          <span className="shrink-0 flex size-12 items-center justify-center rounded-2xl bg-white/10 text-gold-300">
            <KeyRound className="size-6" />
          </span>
          <h2 className="mt-5 font-display text-3xl font-bold text-white">Set a new password</h2>
          <FormError message={errors.form} />
          <form onSubmit={submit} className="mt-6 space-y-5" noValidate>
            <div>
              <PasswordInput label="New password" icon={<Lock />} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.newPassword} />
              <PasswordStrength password={password} />
            </div>
            <PasswordInput label="Confirm password" icon={<Lock />} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} />
            <Button
              type="submit"
              size="lg"
              className="w-full border-0 bg-gradient-to-b from-gold-400 to-gold-600 text-black shadow-lg shadow-gold-600/25 hover:from-gold-300 hover:to-gold-500"
              loading={submitting}
            >
              Update password
            </Button>
          </form>
        </>
      )}
    </AuthShell>
  )
}

/** Shown when the account is using a temporary password set by an administrator. */
export function ForceChangePasswordPage() {
  const { status, session, logout, refresh } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)

  if (status === 'loading') return <FullScreenLoader />
  if (!session) return <Navigate to="/login" replace />
  if (!session.user.mustChangePassword && !submitting) return <Navigate to="/" replace />

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const next: Record<string, string> = {}
    if (!current) next.currentPassword = 'Enter your temporary password'
    if (!isStrongEnough(password)) next.newPassword = 'Use at least 8 characters with letters and numbers'
    if (password !== confirm) next.confirm = 'Passwords do not match'
    setErrors(next)
    if (Object.keys(next).length) return

    setSubmitting(true)
    try {
      await authService.changePassword({ currentPassword: current, newPassword: password })
      await refresh()
      toast.success('Password changed', 'Your account is now secured.')
      navigate('/', { replace: true })
    } catch (err) {
      setErrors(err instanceof ApiError && Object.keys(err.fields).length ? err.fields : { form: errorMessage(err) })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthShell
      heading="Secure your account"
      subheading="Your administrator issued a temporary password. Choose a personal password before continuing."
      highlights={['Other sessions are signed out', 'Your password is stored as a salted hash', 'You can change it anytime in Settings']}
    >
      <span className="shrink-0 flex size-12 items-center justify-center rounded-2xl bg-white/10 text-gold-300">
        <ShieldCheck className="size-6" />
      </span>
      <h2 className="mt-5 font-display text-3xl font-bold text-white">Change your password</h2>
      <p className="mt-2 text-sm text-white/55">
        Signed in as <span className="font-medium text-white">{session.user.email}</span>
      </p>
      <FormError message={errors.form} />
      <form onSubmit={submit} className="mt-6 space-y-5" noValidate>
        <PasswordInput label="Temporary password" icon={<Lock />} autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={errors.currentPassword} />
        <div>
          <PasswordInput label="New password" icon={<Lock />} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={errors.newPassword} />
          <PasswordStrength password={password} />
        </div>
        <PasswordInput label="Confirm new password" icon={<Lock />} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} />
        <Button
          type="submit"
          size="lg"
          className="w-full border-0 bg-gradient-to-b from-gold-400 to-gold-600 text-black shadow-lg shadow-gold-600/25 hover:from-gold-300 hover:to-gold-500"
          loading={submitting}
        >
          Save and continue
        </Button>
        <button
          type="button"
          onClick={async () => {
            await logout()
            navigate('/login', { replace: true })
          }}
          className="w-full text-center text-sm font-medium text-white/50 hover:text-white"
        >
          Sign out instead
        </button>
      </form>
    </AuthShell>
  )
}

function BackToLogin() {
  return (
    <Link to="/login" className="mb-8 inline-flex items-center gap-1.5 text-sm font-medium text-white/55 transition hover:text-gold-300">
      <ArrowLeft className="size-4" /> Back to sign in
    </Link>
  )
}

function FormError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <div role="alert" className="mt-5 rounded-xl border border-red-400/30 bg-red-500/10 p-3.5 text-sm text-red-200">
      {message}
    </div>
  )
}
