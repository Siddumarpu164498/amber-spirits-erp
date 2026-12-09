import { cn } from '@/lib/format'

export const APP_NAME = import.meta.env.VITE_APP_NAME ?? 'Amber Spirits'
export const APP_TAGLINE = 'Pvt. Ltd.'
export const BRAND_LOGO_SRC = '/branding/amber-spirits-crest.png?v=5'

export function Logo({ collapsed, light, className }: { collapsed?: boolean; light?: boolean; className?: string }) {
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white shadow-lg shadow-wine-900/25 ring-1 ring-wine-900/15">
        <img src={BRAND_LOGO_SRC} alt={APP_NAME} className="size-full object-contain p-0.5" />
      </span>
      {!collapsed && (
        <div className="min-w-0 leading-tight">
          <p className={cn('font-display text-base font-bold tracking-tight sm:text-lg', light ? 'text-white' : 'text-zinc-900 dark:text-white')}>
            {APP_NAME}
          </p>
          <p className={cn('text-[11px] font-medium tracking-[0.14em] uppercase', light ? 'text-gold-200/80' : 'text-wine-600 dark:text-gold-300/80')}>
            {APP_TAGLINE}
          </p>
        </div>
      )}
    </div>
  )
}
