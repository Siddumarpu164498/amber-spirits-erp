import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fields: Record<string, string>
  /** Extra data from the server, e.g. `{ portal }` for WRONG_PORTAL. */
  readonly details: unknown

  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}, details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.fields = fields
    this.details = details
  }
}

/**
 * A sleeping or redeploying server answers slowly or not at all for up to a minute.
 * Read-only requests are retried with growing pauses instead of failing straight away.
 */
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000]
type RetryConfig = InternalAxiosRequestConfig & { __retry?: number }

export const AUTH_EXPIRED_EVENT = 'wsm:auth-expired'
export const PASSWORD_CHANGE_EVENT = 'wsm:password-change-required'

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '/api',
  withCredentials: true,
  timeout: 30_000,
  headers: { 'X-Requested-With': 'XMLHttpRequest' },
})

interface ErrorBody {
  error?: { code?: string; message?: string; details?: unknown }
}

function apiUnreachableError() {
  if (!import.meta.env.DEV) {
    return new ApiError(0, 'NETWORK_ERROR', 'The server is not responding. It may be starting up — please wait a moment and try again.')
  }
  return new ApiError(
    0,
    'NETWORK_ERROR',
    'The API is not running on port 4000. Stop dev, then run npm run dev (or npm run dev:restart). If the API logs “PGlite failed to initialize”, run npm run db:reset once, then npm run dev again.',
  )
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<ErrorBody>) => {
    if (!error.response || error.response.status === 502 || error.response.status === 503) {
      const config = error.config as RetryConfig | undefined
      const attempt = config?.__retry ?? 0
      const safeToRetry = config && (config.method ?? 'get').toLowerCase() === 'get'
      if (safeToRetry && attempt < RETRY_DELAYS_MS.length) {
        config.__retry = attempt + 1
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]))
        return api.request(config)
      }
      if (!error.response) {
        return Promise.reject(apiUnreachableError())
      }
      if (error.response.status === 502 || error.response.status === 503) {
        return Promise.reject(apiUnreachableError())
      }
    }
    const { status, data } = error.response!
    const code = data?.error?.code ?? 'ERROR'
    const message = data?.error?.message ?? 'Request failed'
    const details = data?.error?.details
    const fields =
      code === 'VALIDATION_ERROR' && details && typeof details === 'object'
        ? (details as Record<string, string>)
        : {}

    const url = error.config?.url ?? ''
    if (status === 401 && !url.startsWith('/auth/login') && !url.startsWith('/auth/me')) {
      window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT))
    }
    if (status === 403 && code === 'PASSWORD_CHANGE_REQUIRED') {
      window.dispatchEvent(new Event(PASSWORD_CHANGE_EVENT))
    }
    return Promise.reject(new ApiError(status, code, message, fields, details))
  },
)

export const errorMessage = (error: unknown) => {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error) return error.message
  return 'Something went wrong'
}

/** Unwraps the `{ data }` envelope used by every API response. */
export async function get<T>(url: string, params?: object): Promise<T> {
  const response = await api.get<{ data: T }>(url, { params })
  return response.data.data
}

export async function send<T>(method: 'post' | 'put' | 'patch' | 'delete', url: string, body?: unknown): Promise<T> {
  const response = await api.request<{ data: T }>({ method, url, data: body })
  return response.data.data
}

/** Multipart upload; `fields` are sent alongside the file. */
export async function sendForm<T>(url: string, fileField: string, file: Blob, fields: Record<string, string | undefined> = {}) {
  const form = new FormData()
  form.append(fileField, file)
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) form.append(key, value)
  const response = await api.post<{ data: T }>(url, form, { timeout: 120_000 })
  return response.data.data
}

/** Downloads a binary API response (e.g. an Excel template) and saves it with `filename`. */
export async function download(url: string, filename: string, params?: object) {
  const response = await api.get<Blob>(url, { params, responseType: 'blob', timeout: 120_000 })
  const href = URL.createObjectURL(response.data)
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(href), 1000)
}

export async function getPage<T>(url: string, params?: object) {
  const response = await api.get<{ data: T[]; pagination: { page: number; pageSize: number; total: number } }>(url, {
    params,
  })
  return response.data
}
