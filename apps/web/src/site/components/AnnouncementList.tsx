import { Link } from 'react-router-dom'
import { Megaphone, Tag } from 'lucide-react'
import { SITE_BASE } from '../base'
import type { Announcement } from '../types'
import { useSite } from '../useSiteData'
import { resolveCmsLink } from '../utils'
import { SiteImage } from './SiteImage'

export function AnnouncementCard({ item }: { item: Announcement }) {
  const { link } = useSite()
  const href = resolveCmsLink(item.link_url, SITE_BASE)
  const internal = href?.startsWith(SITE_BASE)
  const Icon = item.kind === 'offer' ? Tag : Megaphone

  const body = (
    <article className="motion-safe:animate-slide-up overflow-hidden rounded-2xl border border-zinc-200/80 bg-white">
      {item.image_url && (
        <SiteImage src={item.image_url} alt="" className="aspect-[21/9] w-full object-cover" />
      )}
      <div className="p-5">
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-wine-700">
          <Icon className="h-3.5 w-3.5" aria-hidden />
          {item.kind === 'offer' ? 'Offer' : item.kind === 'banner' ? 'Notice' : 'Announcement'}
          {item.branch_name ? ` · ${item.branch_name}` : ''}
        </div>
        <h3 className="font-display text-xl text-wine-950">{item.title}</h3>
        {item.body && <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-zinc-600">{item.body}</p>}
      </div>
    </article>
  )

  if (!href) return body
  if (internal) {
    const relative = href.replace(SITE_BASE, '') || '/'
    return (
      <Link to={link(relative.split('?')[0] || '/')} className="block transition hover:opacity-95">
        {body}
      </Link>
    )
  }
  return (
    <a href={href} className="block transition hover:opacity-95" rel="noopener noreferrer" target="_blank">
      {body}
    </a>
  )
}

export function HomeBanners({ items }: { items: Announcement[] }) {
  const banners = items.filter((a) => a.kind === 'banner')
  if (!banners.length) return null
  return (
    <div className="space-y-3">
      {banners.map((item) => (
        <AnnouncementCard key={item.id} item={item} />
      ))}
    </div>
  )
}
