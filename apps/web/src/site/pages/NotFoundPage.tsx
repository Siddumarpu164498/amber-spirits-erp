import { Link } from 'react-router-dom'
import { useDocumentMeta, useSite } from '../useSiteData'

export function NotFoundPage() {
  const { link } = useSite()
  useDocumentMeta('Page not found')

  return (
    <div className="mx-auto flex max-w-lg flex-col items-center px-4 py-24 text-center">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold-600">404</p>
      <h1 className="mt-3 font-display text-4xl text-wine-950">Page not found</h1>
      <p className="mt-3 text-sm text-zinc-600">The page you requested is not available.</p>
      <Link
        to={link('/')}
        className="mt-8 rounded-full bg-wine-900 px-6 py-3 text-sm font-medium text-white hover:bg-wine-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-700"
      >
        Back to home
      </Link>
    </div>
  )
}
