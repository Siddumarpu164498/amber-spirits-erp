import { api, get, getPage, send } from '@/lib/api'
import type {
  Employee,
  EmployeeActivity,
  EmployeeInput,
  EmployeeOption,
  EmployeeStatus,
  EmployeeSummary,
  LinkableUser,
} from '@/types/people'

export interface EmployeeListParams {
  page?: number
  pageSize?: number
  search?: string
  status?: EmployeeStatus
  designation?: string
  branch_id?: string
}

export interface EmployeeListResult {
  data: Employee[]
  pagination: { page: number; pageSize: number; total: number }
  summary: EmployeeSummary
  designations: string[]
}

export const employeeService = {
  list: async (params: EmployeeListParams = {}): Promise<EmployeeListResult> => {
    const response = await api.get<EmployeeListResult>('/employees', { params })
    return response.data
  },

  options: (params: { branch_id?: string } = {}) => get<EmployeeOption[]>('/employees/options', params),

  linkableUsers: (branchId: string) => get<LinkableUser[]>('/employees/linkable-users', { branch_id: branchId }),

  get: (id: string) => get<Employee>(`/employees/${id}`),

  activity: (id: string, params: Record<string, string | undefined> = {}) =>
    get<EmployeeActivity>(`/employees/${id}/activity`, params),

  create: (body: EmployeeInput) => send<Employee>('post', '/employees', body),

  update: (id: string, body: EmployeeInput) => send<Employee>('put', `/employees/${id}`, body),

  setStatus: (id: string, body: { status: EmployeeStatus; date_of_leaving?: string | null; reason?: string | null }) =>
    send<Employee>('patch', `/employees/${id}/status`, body),

  remove: (id: string) => send<{ id: string }>('delete', `/employees/${id}`),

  /** Full filtered set for export (large page size). */
  exportRows: async (params: Omit<EmployeeListParams, 'page' | 'pageSize'>) => {
    const result = await getPage<Employee>('/employees', { ...params, page: 1, pageSize: 5000 })
    return result.data
  },
}
