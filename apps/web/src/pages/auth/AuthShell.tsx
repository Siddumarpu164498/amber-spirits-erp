import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import { Logo } from '@/components/layout/Logo'
import { AccentPicker } from '@/components/ui/AccentPicker'
import { cn } from '@/lib/format'

const AUTH_HERO_SRC = '/branding/auth-hero.jpg?v=2'

interface AuthShellProps {
  children: ReactNode
  /** Optional soft color wash over the photo (portal-specific). */
  gradient?: string
  heading: ReactNode
  subheading: string
  highlights?: string[]
  badge?: ReactNode
}

/** Full-bleed dark bar aesthetic for every authentication screen. */
export function AuthShell({
  children,
  gradient,
  heading,
  subheading,
  highlights,
  badge,
}: AuthShellProps) {
  return (
    <div className="relative flex min-h-screen overflow-hidden bg-black text-white">
      <img
        src={AUTH_HERO_SRC}
        alt=""
        className="absolute inset-0 size-full object-cover object-center"
        decoding="async"
      />
      {/* Soft wash only — keep the glass and bar clearly visible */}
      <div className="absolute inset-0 bg-black/25" />
      <div className="absolute inset-0 bg-gradient-to-r from-black/55 via-transparent to-black/30" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-black/20" />
      {gradient ? <div className={cn('absolute inset-0 bg-gradient-to-br opacity-10', gradient)} /> : null}

      <aside className="relative z-10 hidden w-[46%] max-w-[720px] flex-col justify-between p-12 xl:flex xl:p-16">
        <Logo light />
        <div className="max-w-md animate-slide-up rounded-3xl bg-black/25 p-6 shadow-[0_0_60px_rgba(0,0,0,0.35)] backdrop-blur-[2px] xl:p-7">
          {badge}
          <h1 className="mt-5 font-display text-4xl leading-tight font-bold text-white drop-shadow-md xl:text-5xl">{heading}</h1>
          <p className="mt-4 text-base leading-relaxed text-white/85 drop-shadow-sm">{subheading}</p>
          {highlights && (
            <ul className="mt-8 space-y-3">
              {highlights.map((item) => (
                <li key={item} className="flex items-center gap-3 text-sm text-white/95">
                  <span className="shrink-0 flex size-6 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/25 backdrop-blur-sm">
                    <Check className="size-3.5 text-gold-300" />
                  </span>
                  {item}
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="text-xs text-white/55 drop-shadow-sm">Secure sign-in · Sessions are encrypted and monitored</p>
      </aside>

      <AccentPicker onDark className="absolute top-4 right-4 z-20 rounded-full bg-black/40 px-3 py-1.5 backdrop-blur-md" />

      <main className="relative z-10 flex flex-1 items-center justify-center px-5 py-10 sm:px-10">
        <div className="auth-panel w-full max-w-[440px] animate-slide-up rounded-3xl border border-white/15 bg-black/40 p-6 shadow-2xl shadow-black/50 backdrop-blur-md sm:p-8">
          <div className="mb-8 xl:hidden">
            <Logo light />
          </div>
          {children}
        </div>
      </main>
    </div>
  )
}

export function PasswordStrength({ password }: { password: string }) {
  const checks = [
    { label: '8+ characters', ok: password.length >= 8 },
    { label: 'A letter', ok: /[A-Za-z]/.test(password) },
    { label: 'A number', ok: /[0-9]/.test(password) },
    { label: 'A symbol (recommended)', ok: /[^A-Za-z0-9]/.test(password) },
  ]
  const score = checks.filter((check) => check.ok).length
  const colors = ['bg-white/15', 'bg-red-500', 'bg-amber-500', 'bg-lime-500', 'bg-emerald-500']
  return (
    <div className="mt-2">
      <div className="flex gap-1">
        {[1, 2, 3, 4].map((step) => (
          <span key={step} className={cn('h-1 flex-1 rounded-full transition', score >= step ? colors[score] : 'bg-white/15')} />
        ))}
      </div>
      <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
        {checks.map((check) => (
          <li key={check.label} className={cn('flex items-center gap-1.5 text-xs', check.ok ? 'text-emerald-300' : 'text-white/40')}>
            <Check className="size-3" />
            {check.label}
          </li>
        ))}
      </ul>
    </div>
  )
}

export const isStrongEnough = (password: string) => password.length >= 8 && /[A-Za-z]/.test(password) && /[0-9]/.test(password)
