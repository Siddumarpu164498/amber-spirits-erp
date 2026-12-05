import type { ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { BRAND_LOGO_SRC } from '@/components/layout/Logo'
import { useAuth } from '@/context/AuthContext'
import { ForbiddenPage } from '@/pages/system/StatusPages'

export function FullScreenLoader({ label = 'Loading your workspace…' }: { label?: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-stone-50 dark:bg-[#0e0c0f]">
      <div className="relative">
        <div className="absolute inset-0 animate-ping rounded-2xl bg-wine-500/20" />
        <img src={BRAND_LOGO_SRC} alt="" className="relative size-16 rounded-2xl bg-white object-contain p-1 shadow-xl shadow-wine-900/25 ring-1 ring-wine-900/15" />
      </div>
      <p className="text-sm text-zinc-500">{label}</p>
    </div>
  )
}

/** Requires a signed-in user; forces the password-change screen when a temporary password is in use. */
export function RequireAuth() {
  const { status, session } = useAuth()
  const location = useLocation()

  if (status === 'loading') return <FullScreenLoader />
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  if (session.user.mustChangePassword) return <Navigate to="/change-password" replace />
  return <Outlet />
}

export function GuestOnly() {
  const { status, session } = useAuth()
  if (status === 'loading') return <FullScreenLoader />
  if (session) return <Navigate to={session.user.mustChangePassword ? '/change-password' : '/'} replace />
  return <Outlet />
}

export function RequirePermission({ permission, children }: { permission: string | null; children: ReactNode }) {
  const { can } = useAuth()
  if (permission && !can(permission)) return <ForbiddenPage />
  return <>{children}</>
}
