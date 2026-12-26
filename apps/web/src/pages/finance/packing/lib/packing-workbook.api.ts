import { api } from '@/lib/api'

export type PackingWorkbookPayload = {
  sheets: unknown[]
  savedAt?: string
  title?: string
  sourceFilename?: string
}

export async function loadSavedWorkbook(key: string): Promise<{
  sheets: unknown[]
  savedAt?: string
  sourceFilename?: string
  title?: string
} | null> {
  try {
    const response = await api.get<{
      sheets: unknown[] | null
      savedAt?: string | null
      sourceFilename?: string | null
      title?: string | null
    }>(`/finance/packing-workbooks/${encodeURIComponent(key)}`)
    const data = response.data
    // Only an explicit empty answer means "nothing saved"; anything else (a proxy or error page) is a failure.
    if (!data || typeof data !== 'object' || !('sheets' in data)) throw new Error('Unexpected reply while loading the saved workbook')
    if (!data.sheets?.length) return null
    return {
      sheets: data.sheets,
      savedAt: data.savedAt ?? undefined,
      sourceFilename: data.sourceFilename ?? undefined,
      title: data.title ?? undefined,
    }
  } catch (err: unknown) {
    const status = (err as { response?: { status?: number } })?.response?.status
    if (status === 404) return null
    throw err
  }
}

export async function saveWorkbook(key: string, payload: PackingWorkbookPayload) {
  const response = await api.put<{ ok: boolean; savedAt: string; updatedAt: string }>(
    `/finance/packing-workbooks/${encodeURIComponent(key)}`,
    payload,
  )
  return response.data
}

export async function deleteSavedWorkbook(key: string) {
  await api.delete(`/finance/packing-workbooks/${encodeURIComponent(key)}`)
}