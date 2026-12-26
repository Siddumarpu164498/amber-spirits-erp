import { loadSavedWorkbook, saveWorkbook, type PackingWorkbookPayload } from './packing-workbook.api'

export type LoadedPackingWorkbook = {
  sheets: unknown[]
  savedAt?: string
  sourceFilename?: string
  loadedFromKey: string
}

/** Canonical DB key first, then legacy `-empty` and Com1/Com2 keys. */
export function packingWorkbookLoadKeys(storageKey: string, legacyStorageKeys: string[] = []): string[] {
  const keys = [storageKey, `${storageKey}-empty`]
  for (const leg of legacyStorageKeys) {
    keys.push(leg, `${leg}-empty`)
  }
  return [...new Set(keys)]
}

export async function loadPackingWorkbookFromServer(
  storageKey: string,
  legacyStorageKeys: string[] = [],
): Promise<LoadedPackingWorkbook | null> {
  for (const key of packingWorkbookLoadKeys(storageKey, legacyStorageKeys)) {
    const row = await loadSavedWorkbook(key)
    if (row?.sheets?.length) {
      return {
        sheets: row.sheets,
        savedAt: row.savedAt,
        sourceFilename: row.sourceFilename,
        loadedFromKey: key,
      }
    }
  }
  return null
}

export async function persistPackingWorkbook(
  storageKey: string,
  payload: PackingWorkbookPayload,
): Promise<{ savedAt: string }> {
  const result = await saveWorkbook(storageKey, payload)
  return { savedAt: result.savedAt }
}