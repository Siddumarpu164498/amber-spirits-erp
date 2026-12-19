import { AlertCircle, ArrowLeft, AtSign, Lock } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { Input, PasswordInput } from '@/components/ui/Field'
import { portalByCode, portalBySlug } from '@/config/portals'
import { useAuth } from '@/context/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { useToast } from '@/context/ToastContext'
import { ApiError, errorMessage } from '@/lib/api'
import { cn } from '@/lib/format'
import { readLastLogin, saveLastLogin } from '@/lib/lastLogin'
import { authService } from '@/services/auth.service'
import { AuthShell } from './AuthShell'

/** Keyed by portal so switching portals starts a fresh form (focus, pre-fill). */
export function LoginPage() {
  const { portal = '' } = useParams()
  return <LoginForm key={portal} />
}

function LoginForm() {
  const { portal: slug = '' } = useParams()
  const theme = portalBySlug(slug)
  const { login } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const location = useLocation()
  const { data: policy } = useAsync(() => authService.policy(), [])
  // Returning users on this device get their username pre-filled for the portal they used last.
  const remembered = readLastLogin()
  const [identifier, setIdentifier] = useState(
    (location.state as { identifier?: string } | null)?.identifier ??
      (remembered?.portalSlug === slug ? remembered.identifier : ''),
  )
  const [switchTo, setSwitchTo] = useState<{ slug: string; label: string } | null>(null)
  const [password, setPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  if (!theme) return <Navigate to="/login" replace />
  const Icon = theme.icon
  const title = theme.label

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setFormError(null)
    setSwitchTo(null)
    const errors: Record<string, string> = {}
    if (!identifier.trim()) errors.identifier = 'Enter your email or username'
    if (!password) errors.password = 'Enter your password'
    setFieldErrors(errors)
    if (Object.keys(errors).length) return

    setSubmitting(true)
    try {
      const session = await login(identifier.trim(), password, theme.code)
      saveLastLogin({ portalSlug: theme.slug, identifier: identifier.trim() })
      toast.success(`Welcome, ${session.user.fullName.split(' ')[0]}`)
      const from = (location.state as { from?: string } | null)?.from
      navigate(session.user.mustChangePassword ? '/change-password' : (from ?? '/'), { replace: true })
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) setFieldErrors(error.fields)
      // Signed in through the wrong portal: offer the right one instead of a dead end.
      if (error instanceof ApiError && error.code === 'WRONG_PORTAL') {
        const target = portalByCode(String((error.details as { portal?: string } | undefined)?.portal ?? ''))
        if (target) setSwitchTo({ slug: target.slug, label: target.label })
      }
      setFormError(errorMessage(error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthShell
      gradient={theme.gradient}
      heading={`${title} portal`}
      subheading={theme.tagline}
      highlights={theme.highlights}
      badge={
        <span className={cn('inline-flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br shadow-xl', theme.chip)}>
          <Icon className="size-7" />
        </span>
      }
    >
      <Link
        to="/login"
        className="mb-8 inline-flex items-center gap-1.5 text-sm font-medium text-white/55 transition hover:text-gold-300"
      >
        <ArrowLeft className="size-4" /> All portals
      </Link>

      <div className="flex items-center gap-3 xl:hidden">
        <span className={cn('flex size-11 items-center justify-center rounded-xl bg-gradient-to-br', theme.chip)}>
          <Icon className="size-5" />
        </span>
        <p className="text-sm font-semibold text-white">{title} portal</p>
      </div>

      <h2 className="mt-4 font-display text-3xl font-bold text-white xl:mt-0">Sign in</h2>
      <p className="mt-2 text-sm text-white/55">Use the credentials provided by your administrator.</p>

      {formError && (
        <div role="alert" className="mt-6 flex animate-slide-up items-start gap-3 rounded-xl border border-red-400/30 bg-red-500/10 p-3.5 text-sm text-red-200">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <div className="flex-1">
            {formError}
            {switchTo && (
              <button
                type="button"
                onClick={() => {
                  setFormError(null)
                  setSwitchTo(null)
                  setPassword('')
                  navigate(`/login/${switchTo.slug}`, { state: { identifier: identifier.trim() } })
                }}
                className="mt-2 block font-semibold text-gold-300 underline-offset-2 hover:underline"
              >
                Go to {switchTo.label} portal →
              </button>
            )}
          </div>
        </div>
      )}

      <form onSubmit={submit} className="mt-6 space-y-5" noValidate>
        <Input
          label="Email or username"
          icon={<AtSign />}
          autoComplete="username"
          autoFocus={!identifier}
          value={identifier}
          onChange={(event) => setIdentifier(event.target.value)}
          error={fieldErrors.identifier}
          placeholder="you@company.com"
        />
        <div>
          <PasswordInput
            label="Password"
            icon={<Lock />}
            autoComplete="current-password"
            autoFocus={!!identifier}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            error={fieldErrors.password}
            placeholder="••••••••"
          />
          <div className="mt-2 text-right">
            <Link to="/forgot-password" className="text-sm font-medium text-gold-300 hover:text-gold-200">
              Forgot password?
            </Link>
          </div>
        </div>
        <Button
          type="submit"
          size="lg"
          className="w-full border-0 bg-gradient-to-b from-gold-400 to-gold-600 text-black shadow-lg shadow-gold-600/25 hover:from-gold-300 hover:to-gold-500 focus-visible:ring-gold-500/30"
          loading={submitting}
        >
          Sign in to {title} portal
        </Button>
      </form>

      <p className="mt-8 text-center text-xs text-white/40">
        {policy
          ? `Accounts lock for ${policy.lockMinutes} minutes after ${policy.maxFailedAttempts} failed attempts.`
          : 'Repeated failed attempts temporarily lock the account.'}{' '}
        All sign-ins are recorded.
      </p>
    </AuthShell>
  )
}
