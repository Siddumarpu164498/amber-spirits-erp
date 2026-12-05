import { useMemo, useState, type FormEvent } from 'react'
import { BRAND_LOGO_SRC } from '@/components/layout/Logo'
import { ApiError } from '@/lib/api'
import { submitAgeVerification } from './api'
import { useSite, isUnderage } from './useSiteData'

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

function daysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate()
}

export function AgeGate() {
  const { compliance, siteName, setAgeVerified, setUnderage, link, ageState } = useSite()
  const minimumAge = compliance?.minimum_age ?? 21
  const now = new Date()
  const currentYear = now.getFullYear()

  const years = useMemo(() => {
    const list: number[] = []
    for (let y = currentYear; y >= currentYear - 120; y -= 1) list.push(y)
    return list
  }, [currentYear])

  const [day, setDay] = useState('')
  const [month, setMonth] = useState('')
  const [year, setYear] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldError, setFieldError] = useState<string | null>(null)

  const maxDay = day && month && year ? daysInMonth(Number(year), Number(month)) : 31

  if (ageState === 'checking') {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-wine-950" aria-label="Checking age verification">
        <div className="h-10 w-10 animate-pulse rounded-full bg-wine-700" />
      </div>
    )
  }

  if (ageState === 'underage') {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-wine-950 px-4 text-center text-wine-50">
        <div className="motion-safe:animate-fade-in max-w-md space-y-6">
          <img src={BRAND_LOGO_SRC} alt="" className="mx-auto h-16 w-16 rounded-2xl bg-white object-contain p-1 shadow-lg" />
          <h1 className="font-display text-3xl tracking-tight">Access restricted</h1>
          <p className="text-wine-100/90 leading-relaxed">
            You must be at least {minimumAge} years old to enter this website. Thank you for your honesty.
          </p>
          <a
            href="https://www.google.com"
            className="inline-flex rounded-full bg-wine-800 px-6 py-3 text-sm font-medium text-wine-50 ring-1 ring-gold-400/40 transition hover:bg-wine-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-400"
          >
            Leave this site
          </a>
        </div>
      </div>
    )
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setFieldError(null)
    if (!day || !month || !year) {
      setFieldError('Enter your date of birth')
      return
    }
    const d = Number(day)
    const m = Number(month)
    const y = Number(year)
    if (d < 1 || d > daysInMonth(y, m)) {
      setFieldError('Enter a valid date of birth')
      return
    }
    if (!confirm) {
      setError('Please confirm the declaration')
      return
    }
    const birth_date = `${y.toString().padStart(4, '0')}-${m.toString().padStart(2, '0')}-${d.toString().padStart(2, '0')}`
    setSubmitting(true)
    try {
      await submitAgeVerification(birth_date, true)
      setAgeVerified()
    } catch (err) {
      if (isUnderage(err)) {
        setUnderage()
        return
      }
      if (err instanceof ApiError && err.fields.birth_date) {
        setFieldError(err.fields.birth_date)
      } else if (err instanceof ApiError && err.fields.confirm) {
        setError(err.fields.confirm)
      } else {
        setError(err instanceof Error ? err.message : 'Unable to verify age')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-gradient-to-br from-wine-950 via-wine-900 to-wine-950 px-4 py-10"
      role="dialog"
      aria-modal="true"
      aria-labelledby="age-gate-title"
    >
      <div className="pointer-events-none absolute inset-0 opacity-30 [background-image:radial-gradient(circle_at_20%_20%,rgba(201,154,53,0.25),transparent_40%),radial-gradient(circle_at_80%_80%,rgba(190,80,110,0.35),transparent_45%)]" />
      <div className="motion-safe:animate-scale-in relative w-full max-w-lg rounded-3xl border border-gold-400/25 bg-wine-950/80 p-5 shadow-2xl backdrop-blur-md sm:p-8">
        <div className="mb-6 text-center">
          <img src={BRAND_LOGO_SRC} alt="" className="mx-auto mb-4 h-16 w-16 rounded-2xl bg-white object-contain p-1 shadow-lg" />
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold-300">{siteName}</p>
          <h1 id="age-gate-title" className="mt-2 font-display text-2xl text-wine-50 sm:text-3xl">
            Age verification
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-wine-100/80">
            You must be {minimumAge} or older to view this website. Please enter your date of birth.
          </p>
        </div>

        <form onSubmit={onSubmit} className="space-y-5" noValidate>
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-wine-100">Date of birth</legend>
            <div className="grid grid-cols-3 gap-3">
              <label className="block text-xs text-wine-200/80">
                Day
                <select
                  className="mt-1 w-full rounded-xl border border-wine-700 bg-wine-900/80 px-3 py-2.5 text-sm text-wine-50 focus:border-gold-400 focus:outline-none focus:ring-2 focus:ring-gold-400/30"
                  value={day}
                  onChange={(e) => setDay(e.target.value)}
                  required
                  aria-invalid={Boolean(fieldError)}
                >
                  <option value="">—</option>
                  {Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-wine-200/80">
                Month
                <select
                  className="mt-1 w-full rounded-xl border border-wine-700 bg-wine-900/80 px-3 py-2.5 text-sm text-wine-50 focus:border-gold-400 focus:outline-none focus:ring-2 focus:ring-gold-400/30"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                  required
                >
                  <option value="">—</option>
                  {MONTHS.map((label, i) => (
                    <option key={label} value={i + 1}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-wine-200/80">
                Year
                <select
                  className="mt-1 w-full rounded-xl border border-wine-700 bg-wine-900/80 px-3 py-2.5 text-sm text-wine-50 focus:border-gold-400 focus:outline-none focus:ring-2 focus:ring-gold-400/30"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  required
                >
                  <option value="">—</option>
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {fieldError && (
              <p className="mt-2 text-sm text-red-300" role="alert">
                {fieldError}
              </p>
            )}
          </fieldset>

          <label className="flex gap-3 text-sm leading-relaxed text-wine-100/90">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 shrink-0 rounded border-wine-600 text-gold-500 focus:ring-gold-400/40"
              checked={confirm}
              onChange={(e) => setConfirm(e.target.checked)}
            />
            <span>
              I confirm I am of legal drinking age in my state and agree to the{' '}
              <a href={link('/terms')} className="underline decoration-gold-400/60 underline-offset-2 hover:text-gold-300">
                Terms
              </a>
              .
            </span>
          </label>

          {error && (
            <p className="text-sm text-red-300" role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-full bg-gold-500 px-6 py-3 text-sm font-semibold text-wine-950 transition hover:bg-gold-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-300 disabled:opacity-60"
          >
            {submitting ? 'Verifying…' : 'Enter'}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-wine-200/60">
          {compliance?.health_warning ??
            'Consumption of alcohol is injurious to health. Please drink responsibly.'}
        </p>
      </div>
    </div>
  )
}
