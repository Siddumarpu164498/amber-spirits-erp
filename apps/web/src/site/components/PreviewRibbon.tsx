import { useSite } from '../useSiteData'

export function PreviewRibbon() {
  const { preview } = useSite()
  if (!preview) return null
  return (
    <div className="fixed inset-x-0 top-0 z-[90] bg-wine-900 px-4 py-2 text-center text-xs font-medium tracking-wide text-gold-200 shadow">
      Preview — drafts are not public
    </div>
  )
}
