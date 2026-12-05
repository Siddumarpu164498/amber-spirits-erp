import { api, get, getPage, send } from '@/lib/api'
import type {
  AttendanceRecord,
  AttendanceStatus,
  DailyAttendance,
  LeaveInput,
  LeaveRecord,
  LeaveStatus,
  MonthlyAttendance,
  Shift,
  ShiftInput,
} from '@/types/people'

export const attendanceService = {
  daily: (params: { date?: string; branch_id?: string } = {}) => get<DailyAttendance>('/attendance/daily', params),

  checkIn: (body: { employee_id: string; time?: string; notes?: string | null }) =>
    send<{ id: string; check_in: string }>('post', '/attendance/check-in', body),

  checkOut: (body: { employee_id: string; time?: string; notes?: string | null }) =>
    send<{ id: string; check_out: string }>('post', '/attendance/check-out', body),

  mark: (body: {
    date: string
    entries: {
      employee_id: string
      status: AttendanceStatus
      check_in?: string | null
      check_out?: string | null
      notes?: string | null
    }[]
  }) => send<{ saved: number }>('put', '/attendance/mark', body),

  records: (params: Record<string, string | number | undefined> = {}) => getPage<AttendanceRecord>('/attendance/records', params),

  monthly: (params: { month?: string; branch_id?: string } = {}) => get<MonthlyAttendance>('/attendance/monthly', params),

  leaves: async (params: Record<string, string | number | undefined> = {}) => {
    const response = await api.get<{
      data: LeaveRecord[]
      pagination: { page: number; pageSize: number; total: number }
      counts: { status: LeaveStatus; count: number }[]
    }>('/attendance/leaves', { params })
    return response.data
  },

  requestLeave: (body: LeaveInput) => send<{ id: string }>('post', '/attendance/leaves', body),

  leaveDecision: (id: string, body: { decision: 'approve' | 'reject' | 'cancel'; note?: string | null }) =>
    send<{ id: string }>('post', `/attendance/leaves/${id}/decision`, body),

  shifts: (params: { branch_id?: string } = {}) => get<Shift[]>('/attendance/shifts', params),

  createShift: (body: ShiftInput) => send<{ id: string }>('post', '/attendance/shifts', body),

  updateShift: (id: string, body: ShiftInput) => send<{ id: string }>('put', `/attendance/shifts/${id}`, body),

  removeShift: (id: string) => send<{ id: string }>('delete', `/attendance/shifts/${id}`),
}
