import { get, getPage, send } from '@/lib/api'
import type { ManagedUser, Permission, Role, RoleWithPermissions, SessionInfo, UserInput } from '@/types'

export interface UserFilters {
  page?: number
  pageSize?: number
  search?: string
  role?: string
  status?: 'active' | 'inactive'
  branch_id?: string
}

export const userService = {
  list: (filters: UserFilters) => getPage<ManagedUser>('/users', filters),
  create: (body: UserInput) => send<ManagedUser>('post', '/users', body),
  update: (id: string, body: UserInput) => send<ManagedUser>('put', `/users/${id}`, body),
  setStatus: (id: string, is_active: boolean) => send<ManagedUser>('patch', `/users/${id}/status`, { is_active }),
  unlock: (id: string) => send<ManagedUser>('post', `/users/${id}/unlock`),
  resetPassword: (id: string, new_password: string) =>
    send<{ message: string }>('post', `/users/${id}/reset-password`, { new_password }),
  sessions: (id: string) => get<SessionInfo[]>(`/users/${id}/sessions`),
  revokeSessions: (id: string) => send<{ revoked: number }>('post', `/users/${id}/revoke-sessions`),
  permissions: (id: string) =>
    get<{ role_permissions: string[]; overrides: { code: string; granted: boolean }[]; effective: string[] }>(
      `/users/${id}/permissions`,
    ),
  setPermissions: (id: string, overrides: { code: string; granted: boolean }[]) =>
    send<{ message: string }>('put', `/users/${id}/permissions`, { overrides }),
}

export const roleService = {
  list: () => get<RoleWithPermissions[]>('/roles'),
  assignable: () => get<Role[]>('/roles/assignable'),
  permissions: () => get<Permission[]>('/roles/permissions'),
  setPermissions: (id: string, permissions: string[]) =>
    send<{ message: string }>('put', `/roles/${id}/permissions`, { permissions }),
}
