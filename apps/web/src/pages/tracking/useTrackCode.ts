import { useMemo } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'

/** Supports /track/:code, ?code=X, and Trackingo-style /customer/track_vehicle?FH8SAH */
export function useTrackCode(): string {
  const { code: paramCode } = useParams()
  const [searchParams] = useSearchParams()

  return useMemo(() => {
    if (paramCode?.trim()) return paramCode.trim().toUpperCase()

    const named = searchParams.get('code') || searchParams.get('tracking_code')
    if (named?.trim()) return named.trim().toUpperCase()

    for (const [key, value] of searchParams.entries()) {
      if (value?.trim()) return value.trim().toUpperCase()
      if (key?.trim() && /^[A-Z0-9]{4,16}$/i.test(key)) return key.trim().toUpperCase()
    }

    if (typeof window !== 'undefined') {
      const raw = window.location.search.replace(/^\?/, '').trim()
      if (raw && !raw.includes('=') && /^[A-Z0-9]{4,16}$/i.test(raw)) {
        return raw.toUpperCase()
      }
    }

    return ''
  }, [paramCode, searchParams])
}