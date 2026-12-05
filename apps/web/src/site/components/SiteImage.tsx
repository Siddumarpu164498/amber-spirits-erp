import { useState, type ReactNode } from 'react'
import { cn } from '@/lib/format'

export function SiteImage({
  src,
  alt,
  className,
  fallback,
}: {
  src?: string | null
  alt: string
  className?: string
  fallback?: ReactNode
}) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return (
      <div
        className={cn(
          'flex items-center justify-center bg-gradient-to-br from-wine-900 via-wine-800 to-wine-950 text-gold-300/80',
          className,
        )}
        aria-hidden={fallback ? undefined : true}
        role={fallback ? 'img' : undefined}
        aria-label={fallback ? alt : undefined}
      >
        {fallback ?? null}
      </div>
    )
  }
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}
