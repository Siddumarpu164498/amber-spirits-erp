import WorkbookEditor from './WorkbookEditor'
import type { PackingMonthOption } from '../lib/packing-months'

type Props = {
  config: PackingMonthOption
  onDirtyChange?: (dirty: boolean) => void
}

export function PackingMonthWorkbook({ config, onDirtyChange }: Props) {
  return (
    <WorkbookEditor
      key={config.storageKey}
      title={config.title}
      subtitle={config.subtitle}
      sourceUrl={config.sourceUrls[0]}
      sourceUrls={config.sourceUrls}
      exportName={`${config.periodCode.toLowerCase()}-updated.xlsx`}
      storageKey={config.storageKey}
      legacyStorageKeys={config.legacyStorageKeys}
      onDirtyChange={onDirtyChange}
      tone="teal"
    />
  )
}