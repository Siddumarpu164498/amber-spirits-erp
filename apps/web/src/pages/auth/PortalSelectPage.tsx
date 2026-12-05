import { ArrowRight, Sparkles, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ErrorState, Skeleton } from '@/components/ui/Feedback'
import { portalByCode, SIGN_IN_PORTAL_CODES } from '@/config/portals'
import { useAsync } from '@/hooks/useAsync'
import { errorMessage } from '@/lib/api'
import { cn } from '@/lib/format'
import { forgetLastLogin, readLastLogin } from '@/lib/lastLogin'
import { authService } from '@/services/auth.service'
import { AuthShell } from './AuthShell'

export function PortalSelectPage() {
  const { data: portals, loading, error, reload } = useAsync(() => authService.portals(), [])
  const [last, setLast] = useState(readLastLogin)
  const lastTheme = last ? portalByCode(SIGN_IN_PORTAL_CODES.find((code) => portalByCode(code)?.slug === last.portalSlug) ?? '') : null

  return (
    <AuthShell
      heading={
        <>
          Every bottle, every branch — <span className="text-gold-300">Amber Spirits.</span>
        </>
      }
      subheading="Sales, stock, finance and people for Amber Spirits Pvt. Ltd. — secure access tailored to every role."
      highlights={['Consolidated multi-branch dashboard', 'Role and branch-based access control', 'Full audit trail of staff activity']}
      badge={
        <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-gold-200 ring-1 ring-white/15">
          <Sparkles className="size-3.5" /> Amber Spirits retail suite
        </span>
      }
    >
      <h2 className="font-display text-3xl font-bold text-white">Welcome back</h2>
      <p className="mt-2 text-sm text-white/55">Choose your sign-in portal to continue.</p>

      {last && lastTheme && (
        <div className="mt-6 flex items-center gap-2">
          <Link
            to={`/login/${lastTheme.slug}`}
            className="group flex flex-1 items-center gap-4 rounded-2xl border border-gold-400/40 bg-gold-400/10 p-3.5 transition hover:bg-gold-400/15"
          >
            <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br shadow-md', lastTheme.chip)}>
              <lastTheme.icon className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-white">Continue as {last.identifier}</span>
              <span className="block truncate text-xs text-white/60">{lastTheme.label} portal</span>
            </span>
            <ArrowRight className="size-4 text-gold-300 transition group-hover:translate-x-0.5" />
          </Link>
          <button
            type="button"
            onClick={() => {
              forgetLastLogin()
              setLast(null)
            }}
            className="rounded-xl p-2.5 text-white/40 transition hover:bg-white/10 hover:text-white"
            aria-label="Not you? Forget this account on this device"
            title="Not you? Forget this account"
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      <div className="mt-6 space-y-2.5">
        {loading &&
          Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-[68px] rounded-2xl bg-white/10" />
          ))}
        {error && <ErrorState message={errorMessage(error)} onRetry={reload} />}
        {SIGN_IN_PORTAL_CODES.map((code, index) => {
          const theme = portalByCode(code)
          const portal = portals?.find((row) => row.code === code)
          if (!theme || (portals && !portal)) return null
          const Icon = theme.icon
          return (
            <Link
              key={code}
              to={`/login/${theme.slug}`}
              style={{ animationDelay: `${index * 40}ms` }}
              className="group flex animate-slide-up items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.06] p-3.5 transition duration-200 hover:-translate-y-0.5 hover:border-gold-400/40 hover:bg-white/[0.1]"
            >
              <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br shadow-md', theme.chip)}>
                <Icon className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-white">{theme.label}</span>
                <span className="block truncate text-xs text-white/50">{theme.tagline}</span>
              </span>
              <ArrowRight className="size-4 text-white/30 transition group-hover:translate-x-0.5 group-hover:text-gold-300" />
            </Link>
          )
        })}
      </div>
    </AuthShell>
  )
}
