import { Link } from 'react-router-dom'
import { formatDate } from '@/lib/format'
import { useSite } from '../useSiteData'
import { HealthWarning } from './HealthWarning'

function InstagramIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  )
}

function FacebookIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M14 9h3V6h-3c-1.7 0-3 1.3-3 3v2H9v3h2v7h3v-7h3l1-3h-4V9c0-.6.4-1 1-1z" />
    </svg>
  )
}

export function SiteFooter() {
  const { link, branding, siteName, compliance } = useSite()
  const licence = compliance?.licence

  return (
    <footer className="mt-auto border-t border-wine-900/10 bg-wine-950 text-wine-100">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-3">
        <div>
          <p className="font-display text-2xl text-gold-300">{siteName}</p>
          {branding.tagline && <p className="mt-2 text-sm text-wine-200/80">{branding.tagline}</p>}
          {branding.footer_text && (
            <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-wine-200/70">{branding.footer_text}</p>
          )}
          <div className="mt-4 flex gap-3">
            {branding.instagram_url && (
              <a
                href={branding.instagram_url}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-full border border-wine-700 p-2 text-gold-300 transition hover:bg-wine-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-400"
                aria-label="Instagram"
              >
                <InstagramIcon className="h-4 w-4" />
              </a>
            )}
            {branding.facebook_url && (
              <a
                href={branding.facebook_url}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-full border border-wine-700 p-2 text-gold-300 transition hover:bg-wine-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-400"
                aria-label="Facebook"
              >
                <FacebookIcon className="h-4 w-4" />
              </a>
            )}
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold-400">Explore</p>
          <ul className="mt-4 space-y-2 text-sm">
            {[
              ['Catalogue', '/products'],
              ['Our branches', '/branches'],
              ['About us', '/about'],
              ['Contact', '/contact'],
              ['Store information', '/store-info'],
            ].map(([label, path]) => (
              <li key={path}>
                <Link to={link(path)} className="text-wine-100/85 hover:text-gold-300">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold-400">Legal</p>
          <ul className="mt-4 space-y-2 text-sm">
            {[
              ['Terms & conditions', '/terms'],
              ['Privacy policy', '/privacy'],
              ['Legal information', '/legal'],
            ].map(([label, path]) => (
              <li key={path}>
                <Link to={link(path)} className="text-wine-100/85 hover:text-gold-300">
                  {label}
                </Link>
              </li>
            ))}
          </ul>
          {(licence?.holder || licence?.number) && (
            <div className="mt-6 space-y-1 text-xs leading-relaxed text-wine-200/70">
              {licence.holder && <p>Licence holder: {licence.holder}</p>}
              {licence.number && <p>Licence no.: {licence.number}</p>}
              {licence.type && <p>Type: {licence.type}</p>}
              {licence.state && <p>State: {licence.state}</p>}
              {licence.valid_until && <p>Valid until: {formatDate(licence.valid_until)}</p>}
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-wine-800/80 px-4 py-5 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <HealthWarning text={compliance?.health_warning} className="max-w-3xl text-wine-200/60" />
          <p className="shrink-0 text-xs text-wine-200/50">Products available in store only.</p>
        </div>
      </div>
    </footer>
  )
}
