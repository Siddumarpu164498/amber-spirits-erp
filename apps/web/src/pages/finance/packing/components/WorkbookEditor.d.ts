import type { ComponentType } from 'react'

export type WorkbookEditorProps = {
  title: string
  subtitle: string
  sourceUrl: string
  sourceUrls?: string[]
  exportName: string
  storageKey: string
  legacyStorageKeys?: string[]
  onDirtyChange?: (dirty: boolean) => void
  tone?: string
}

declare const WorkbookEditor: ComponentType<WorkbookEditorProps>
export default WorkbookEditor