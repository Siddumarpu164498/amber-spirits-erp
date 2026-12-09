import { Outlet } from 'react-router-dom'
import { AgeGate } from './AgeGate'
import { DryDayBanner } from './components/DryDayBanner'
import { PreviewRibbon } from './components/PreviewRibbon'
import { SiteFooter } from './components/SiteFooter'
import { SiteHeader } from './components/SiteHeader'
import { useSite } from './useSiteData'

export function SiteLayout() {
  const { loading, error, reload, ageState, ageExempt, preview, compliance } = useSite()
  const verified = ageState === 'verified'
  const showGate = !ageExempt && ageState !== 'verified'
  const showContent = verified || ageExempt

  if (loading && !compliance) {
    return (
      <div data-accent="amber" className="flex min-h-dvh items-center justify-center bg-[#fafaf9]">
        <div className="h-10 w-10 animate-pulse rounded-full bg-wine-200" aria-label="Loading" />
      </div>
    )
  }

  if (error && !compliance) {
    return (
      <div data-accent="amber" className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-[#fafaf9] px-4 text-center">
        <h1 className="font-display text-2xl text-wine-950">Unable to load</h1>
        <p className="max-w-md text-sm text-zinc-600">{error}</p>
        <button
          type="button"
          onClick={reload}
          className="rounded-full bg-wine-800 px-5 py-2.5 text-sm font-medium text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-700"
        >
          Try again
        </button>
      </div>
    )
  }

  return (
    <div data-accent="amber" className="flex min-h-dvh flex-col bg-[#fafaf9] text-zinc-800">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[110] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:shadow focus:outline focus:outline-2 focus:outline-wine-700"
      >
        Skip to content
      </a>
      <PreviewRibbon />
      {showGate && <AgeGate />}
      {showContent && (
        <div className={preview ? 'pt-8' : undefined}>
          <DryDayBanner />
          <SiteHeader />
          <main id="main-content" className="flex-1">
            <Outlet />
          </main>
          <SiteFooter />
        </div>
      )}
    </div>
  )
}
