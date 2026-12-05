import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Mail, MapPin, Phone } from 'lucide-react'
import { ApiError } from '@/lib/api'
import { fetchBranches, submitEnquiry } from '../api'
import { PlainText } from '../components/PlainText'
import type { Branch, ContactContent } from '../types'
import { useDocumentMeta, useSite } from '../useSiteData'

export function ContactPage() {
  const { contact, siteName, preview, getPreviewContent, link } = useSite()
  const content: ContactContent | null = preview ? getPreviewContent<ContactContent>('contact') ?? contact : contact

  const [branches, setBranches] = useState<Branch[]>([])
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [branchId, setBranchId] = useState('')
  const [honeypot, setHoneypot] = useState('')
  const [fields, setFields] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [success, setSuccess] = useState(false)

  useDocumentMeta(content?.title || 'Contact us', content?.intro || `Get in touch with ${siteName}`)

  useEffect(() => {
    fetchBranches()
      .then(setBranches)
      .catch(() => setBranches([]))
  }, [])

  const formEnabled = content?.enquiry_form_enabled !== false

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setFields({})
    setFormError(null)
    setSubmitting(true)
    try {
      await submitEnquiry({
        name: name.trim(),
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
        subject: subject.trim() || undefined,
        message: message.trim(),
        branch_id: branchId || undefined,
        website: honeypot,
      })
      setSuccess(true)
      setName('')
      setEmail('')
      setPhone('')
      setSubject('')
      setMessage('')
      setBranchId('')
    } catch (err) {
      if (err instanceof ApiError) {
        if (Object.keys(err.fields).length) setFields(err.fields)
        setFormError(err.message)
      } else {
        setFormError(err instanceof Error ? err.message : 'Unable to send enquiry')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <div className="max-w-2xl">
        <h1 className="font-display text-4xl text-wine-950">{content?.title || 'Contact us'}</h1>
        <PlainText text={content?.intro} className="mt-4 space-y-3 text-base leading-relaxed text-zinc-600" />
      </div>

      <div className="mt-10 grid gap-10 lg:grid-cols-2">
        <section className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-6">
          <h2 className="font-display text-2xl text-wine-950">Reach us</h2>
          {content?.phone && (
            <p className="flex gap-3 text-sm text-zinc-700">
              <Phone className="mt-0.5 h-4 w-4 shrink-0 text-wine-700" aria-hidden />
              <a href={`tel:${content.phone}`} className="hover:underline">
                {content.phone}
              </a>
            </p>
          )}
          {content?.email && (
            <p className="flex gap-3 text-sm text-zinc-700">
              <Mail className="mt-0.5 h-4 w-4 shrink-0 text-wine-700" aria-hidden />
              <a href={`mailto:${content.email}`} className="hover:underline">
                {content.email}
              </a>
            </p>
          )}
          {content?.address && (
            <p className="flex gap-3 text-sm text-zinc-700">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-wine-700" aria-hidden />
              <span className="whitespace-pre-wrap">{content.address}</span>
            </p>
          )}
          {content?.map_url && (
            <a
              href={content.map_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex rounded-full border border-zinc-300 px-4 py-2 text-sm font-medium text-wine-900 hover:bg-wine-50"
            >
              View map
            </a>
          )}
          <p className="pt-2 text-sm text-zinc-500">
            Prefer a specific store?{' '}
            <Link to={link('/branches')} className="font-medium text-wine-800 hover:underline">
              See our branches
            </Link>
          </p>
        </section>

        <section>
          {!formEnabled ? (
            <div className="rounded-2xl border border-dashed border-zinc-300 bg-white/70 px-6 py-12 text-center">
              <h2 className="font-display text-2xl text-wine-950">Enquiry form closed</h2>
              <p className="mt-2 text-sm text-zinc-600">Please contact us by phone or email instead.</p>
            </div>
          ) : success ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 px-6 py-12 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-700" aria-hidden />
              <h2 className="mt-4 font-display text-2xl text-wine-950">Message received</h2>
              <p className="mt-2 text-sm text-zinc-600">Thank you. Our team will get back to you shortly.</p>
              <button
                type="button"
                className="mt-6 text-sm font-medium text-wine-800 hover:underline"
                onClick={() => setSuccess(false)}
              >
                Send another message
              </button>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="relative space-y-4 rounded-2xl border border-zinc-200 bg-white p-6" noValidate>
              <h2 className="font-display text-2xl text-wine-950">Send an enquiry</h2>

              {/* Honeypot — must stay empty */}
              <div className="absolute -left-[9999px] opacity-0" aria-hidden>
                <label>
                  Website
                  <input tabIndex={-1} autoComplete="off" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} />
                </label>
              </div>

              <Field label="Name" error={fields.name}>
                <input className={`field ${fields.name ? 'field-error' : ''}`} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
              </Field>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Email" error={fields.email}>
                  <input
                    type="email"
                    className={`field ${fields.email ? 'field-error' : ''}`}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </Field>
                <Field label="Phone" error={fields.phone}>
                  <input
                    type="tel"
                    className={`field ${fields.phone ? 'field-error' : ''}`}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </Field>
              </div>
              <p className="text-xs text-zinc-500">Provide an email or phone number so we can reply.</p>

              <Field label="Subject" error={fields.subject}>
                <input className={`field ${fields.subject ? 'field-error' : ''}`} value={subject} onChange={(e) => setSubject(e.target.value)} />
              </Field>

              {!!branches.length && (
                <Field label="Branch (optional)" error={fields.branch_id}>
                  <select
                    className={`field ${fields.branch_id ? 'field-error' : ''}`}
                    value={branchId}
                    onChange={(e) => setBranchId(e.target.value)}
                  >
                    <option value="">Any branch</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                        {b.city ? ` · ${b.city}` : ''}
                      </option>
                    ))}
                  </select>
                </Field>
              )}

              <Field label="Message" error={fields.message}>
                <textarea
                  className={`field min-h-32 ${fields.message ? 'field-error' : ''}`}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  required
                  minLength={10}
                />
              </Field>

              {formError && (
                <p className="text-sm text-red-700" role="alert">
                  {formError}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="rounded-full bg-wine-900 px-6 py-3 text-sm font-semibold text-white transition hover:bg-wine-800 disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine-700"
              >
                {submitting ? 'Sending…' : 'Send message'}
              </button>
            </form>
          )}
        </section>
      </div>
    </div>
  )
}

function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {error && (
        <span className="mt-1 block text-xs text-red-600" role="alert">
          {error}
        </span>
      )}
    </label>
  )
}
