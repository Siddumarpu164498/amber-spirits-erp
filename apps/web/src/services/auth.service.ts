import { get, getPage, send, api } from '@/lib/api'
import type { AuthSession, LoginHistoryEntry, Portal, SessionInfo } from '@/types'

export const authService = {
  portals: () => get<Portal[]>('/auth/portals'),
  policy: () => get<{ maxFailedAttempts: number; lockMinutes: number; resetLinkMinutes: number }>('/auth/policy'),
  me: () => get<AuthSession>('/auth/me'),
  login: (body: { identifier: string; password: string; portal: string }) => send<AuthSession>('post', '/auth/login', body),
  logout: () => send<{ message: string }>('post', '/auth/logout'),
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    send<{ message: string }>('post', '/auth/change-password', body),
  forgotPassword: (identifier: string) => send<{ message: string }>('post', '/auth/forgot-password', { identifier }),
  resetPassword: (body: { token: string; newPassword: string }) =>
    send<{ message: string }>('post', '/auth/reset-password', body),
  updateProfile: (body: { fullName: string; phone: string | null }) => send<AuthSession>('patch', '/auth/profile', body),
  uploadAvatar: async (file: File) => {
    const form = new FormData()
    form.append('avatar', file)
    const response = await api.post<{ data: AuthSession }>('/auth/avatar', form)
    return response.data.data
  },
  removeAvatar: () => send<AuthSession>('delete', '/auth/avatar'),
  sessions: () => get<SessionInfo[]>('/auth/sessions'),
  revokeSession: (id: string) => send<{ message: string }>('delete', `/auth/sessions/${id}`),
  revokeOtherSessions: () => send<{ revoked: number }>('post', '/auth/sessions/revoke-others'),
  loginHistory: (page = 1) => getPage<LoginHistoryEntry>('/auth/login-history', { page, pageSize: 10 }),
}
