import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, AUTH_EXPIRED_EVENT, PASSWORD_CHANGE_EVENT } from '@/lib/api'
import { authService } from '@/services/auth.service'
import type { AuthSession } from '@/types'

type Status = 'loading' | 'authenticated' | 'guest'

interface AuthContextValue {
  status: Status
  session: AuthSession | null
  login: (identifier: string, password: string, portal: string) => Promise<AuthSession>
  logout: () => Promise<void>
  refresh: () => Promise<void>
  setSession: (session: AuthSession) => void
  can: (permission: string) => boolean
  canAny: (...permissions: string[]) => boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<AuthSession | null>(null)
  const [status, setStatus] = useState<Status>('loading')

  const setSession = useCallback((next: AuthSession) => {
    setSessionState(next)
    setStatus('authenticated')
  }, [])

  const refresh = useCallback(async () => {
    try {
      setSession(await authService.me())
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setSessionState(null)
        setStatus('guest')
      } else {
        throw error
      }
    }
  }, [setSession])

  useEffect(() => {
    refresh().catch(() => setStatus('guest'))
  }, [refresh])

  useEffect(() => {
    const onExpired = () => {
      setSessionState(null)
      setStatus('guest')
    }
    const onPasswordChange = () => {
      setSessionState((current) =>
        current ? { ...current, user: { ...current.user, mustChangePassword: true } } : current,
      )
    }
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired)
    window.addEventListener(PASSWORD_CHANGE_EVENT, onPasswordChange)
    return () => {
      window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired)
      window.removeEventListener(PASSWORD_CHANGE_EVENT, onPasswordChange)
    }
  }, [])

  const login = useCallback(
    async (identifier: string, password: string, portal: string) => {
      const next = await authService.login({ identifier, password, portal })
      setSession(next)
      return next
    },
    [setSession],
  )

  const logout = useCallback(async () => {
    try {
      await authService.logout()
    } finally {
      setSessionState(null)
      setStatus('guest')
    }
  }, [])

  const value = useMemo<AuthContextValue>(() => {
    const permissions = new Set(session?.permissions ?? [])
    const can = (permission: string) => permissions.has('*') || permissions.has(permission)
    return {
      status,
      session,
      login,
      logout,
      refresh,
      setSession,
      can,
      canAny: (...list: string[]) => list.some(can),
    }
  }, [status, session, login, logout, refresh, setSession])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}

/** For components rendered only inside authenticated routes. */
export function useSession() {
  const { session } = useAuth()
  if (!session) throw new Error('useSession requires an authenticated session')
  return session
}
