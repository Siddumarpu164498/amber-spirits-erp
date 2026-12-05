import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { ApiError } from '@/lib/api'
import { fetchAgeStatus, fetchPreview, fetchSite } from './api'
import { LEGAL_PATHS, SITE_BASE, sitePath } from './base'
import type {
  AboutContent,
  Announcement,
  BrandingContent,
  ComplianceInfo,
  ContactContent,
  HomeContent,
  LegalPageContent,
  PageKey,
  PreviewPayload,
  SitePayload,
  StoreInfoContent,
} from './types'
import { displayName } from './utils'

export type AgeGateState = 'checking' | 'needed' | 'verified' | 'underage'

interface SiteContextValue {
  loading: boolean
  error: string | null
  reload: () => void
  branding: BrandingContent
  siteName: string
  home: HomeContent | null
  contact: ContactContent | null
  publishedPages: Set<string>
  compliance: ComplianceInfo | null
  announcements: Announcement[]
  timezone: string
  version: number | null
  preview: boolean
  previewPages: Partial<Record<PageKey, unknown>>
  ageState: AgeGateState
  setAgeVerified: () => void
  setUnderage: () => void
  requireAgeGate: () => void
  ageExempt: boolean
  link: (path?: string) => string
  getPreviewContent: <T>(key: PageKey) => T | null
}

const SiteContext = createContext<SiteContextValue | null>(null)

const defaultCompliance = (partial?: ComplianceInfo | null): ComplianceInfo | null => partial ?? null

function mergeSite(site: SitePayload, preview: PreviewPayload | null): {
  branding: BrandingContent
  home: HomeContent | null
  contact: ContactContent | null
  announcements: Announcement[]
  publishedPages: string[]
  previewPages: Partial<Record<PageKey, unknown>>
} {
  if (!preview) {
    return {
      branding: site.branding ?? {},
      home: site.home,
      contact: site.contact,
      announcements: site.announcements ?? [],
      publishedPages: site.published_pages ?? [],
      previewPages: {},
    }
  }
  return {
    branding: preview.branding ?? site.branding ?? {},
    home: preview.home ?? null,
    contact: preview.contact ?? null,
    announcements: preview.announcements ?? [],
    publishedPages: Object.keys(preview.pages ?? {}),
    previewPages: preview.pages ?? {},
  }
}

export function SiteProvider({ children }: { children: ReactNode }) {
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const wantsPreview = searchParams.get('preview') === '1'

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [site, setSite] = useState<SitePayload | null>(null)
  const [previewData, setPreviewData] = useState<PreviewPayload | null>(null)
  const [ageState, setAgeState] = useState<AgeGateState>('checking')
  const [tick, setTick] = useState(0)

  const pathSegment = location.pathname.replace(new RegExp(`^${SITE_BASE}/?`), '').split('/')[0] || ''
  const ageExempt = LEGAL_PATHS.has(pathSegment)

  const reload = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const [siteData, preview] = await Promise.all([
          fetchSite(),
          wantsPreview ? fetchPreview() : Promise.resolve(null),
        ])
        if (cancelled) return
        setSite(siteData)
        setPreviewData(wantsPreview ? preview : null)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load the website')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [tick, wantsPreview])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const { verified } = await fetchAgeStatus()
        if (!cancelled) setAgeState(verified ? 'verified' : 'needed')
      } catch {
        if (!cancelled) setAgeState('needed')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [tick])

  useEffect(() => {
    const source = new EventSource('/api/public/events')
    const onChange = () => reload()
    source.addEventListener('change', onChange)
    return () => {
      source.removeEventListener('change', onChange)
      source.close()
    }
  }, [reload])

  const merged = useMemo(() => {
    if (!site) {
      return {
        branding: {} as BrandingContent,
        home: null as HomeContent | null,
        contact: null as ContactContent | null,
        announcements: [] as Announcement[],
        publishedPages: [] as string[],
        previewPages: {} as Partial<Record<PageKey, unknown>>,
      }
    }
    return mergeSite(site, previewData)
  }, [site, previewData])

  const preview = Boolean(wantsPreview && previewData)

  const publishedPages = useMemo(() => new Set(merged.publishedPages), [merged.publishedPages])

  const link = useCallback((path = '/') => sitePath(path, preview || wantsPreview), [preview, wantsPreview])

  const getPreviewContent = useCallback(
    <T,>(key: PageKey): T | null => {
      if (!preview) return null
      const value = merged.previewPages[key]
      return (value as T) ?? null
    },
    [merged.previewPages, preview],
  )

  const setAgeVerified = useCallback(() => setAgeState('verified'), [])
  const setUnderage = useCallback(() => setAgeState('underage'), [])
  const requireAgeGate = useCallback(() => setAgeState((s) => (s === 'underage' ? s : 'needed')), [])

  const value = useMemo<SiteContextValue>(
    () => ({
      loading,
      error,
      reload,
      branding: merged.branding,
      siteName: displayName(merged.branding),
      home: merged.home,
      contact: merged.contact,
      publishedPages,
      compliance: defaultCompliance(site?.compliance),
      announcements: merged.announcements,
      timezone: site?.timezone ?? 'Asia/Kolkata',
      version: site?.version ?? null,
      preview,
      previewPages: merged.previewPages,
      ageState,
      setAgeVerified,
      setUnderage,
      requireAgeGate,
      ageExempt,
      link,
      getPreviewContent,
    }),
    [
      loading,
      error,
      reload,
      merged.branding,
      merged.home,
      merged.contact,
      merged.announcements,
      merged.previewPages,
      publishedPages,
      site?.compliance,
      site?.timezone,
      site?.version,
      preview,
      ageState,
      setAgeVerified,
      setUnderage,
      requireAgeGate,
      ageExempt,
      link,
      getPreviewContent,
    ],
  )

  return createElement(SiteContext.Provider, { value }, children)
}

export function useSite() {
  const ctx = useContext(SiteContext)
  if (!ctx) throw new Error('useSite must be used within SiteProvider')
  return ctx
}

export function useDocumentMeta(title: string, description?: string) {
  const { siteName } = useSite()
  useEffect(() => {
    const full = title ? `${title} · ${siteName}` : siteName
    document.title = full
    let meta = document.querySelector('meta[name="description"]')
    if (!meta) {
      meta = document.createElement('meta')
      meta.setAttribute('name', 'description')
      document.head.appendChild(meta)
    }
    if (description) meta.setAttribute('content', description)
  }, [title, description, siteName])
}

export function isAgeBlocked(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403 && error.code === 'AGE_VERIFICATION_REQUIRED'
}

export function isCatalogueDisabled(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403 && error.code === 'CATALOGUE_DISABLED'
}

export function isUnderage(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403 && error.code === 'UNDERAGE'
}

export type { AboutContent, LegalPageContent, StoreInfoContent, ContactContent, HomeContent }
