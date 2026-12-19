import { api } from '@/lib/api'

export type PackingWorkbookPayload = {
  sheets: unknown[]
  savedAt?: string
  title?: string
  sourceFilename?: string
}

export async function loadSavedWorkbook(key: string): Promise<{ sheets: unknown[]; savedAt?: string } | null> {
  try {
    const response = await api.get<{ sheets: unknown[] | null; savedAt?: string | null }>(
      `/finance/packing-workbooks/${encodeURIComponent(key)}`,
    )
    const data = response.data
    if (!data.sheets?.length) return null
    return { sheets: data.sheets, savedAt: data.savedAt ?? undefined }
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