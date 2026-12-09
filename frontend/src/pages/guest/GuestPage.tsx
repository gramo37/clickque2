import { Aperture, Camera, ChevronLeft, ChevronRight, Download, AtSign, Globe, ImageUp, Mail, Phone, RefreshCw, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { Mark } from '../../components/Shell'
import { ErrorNote, Field, Modal, Skeleton } from '../../components/ui'
import { api, ApiError, errorText } from '../../lib/api'
import { contrastOn, formatDate, plural } from '../../lib/format'
import type { GuestEvent, GuestMatch } from '../../lib/types'
import './guest.css'

/** How many photos download at once; the rest wait their turn so the first ones show fast. */
const PARALLEL_LOADS = 3

type Phase = { kind: 'idle' } | { kind: 'matching'; preview: string } | { kind: 'results'; matches: GuestMatch[]; processing: number; preview: string }

export default function GuestPage() {
  const { slug = '' } = useParams()
  const [event, setEvent] = useState<GuestEvent | null>(null)
  const [gone, setGone] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [error, setError] = useState<string | null>(null)
  const [booking, setBooking] = useState(false)
  const [viewer, setViewer] = useState<number | null>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const galleryInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api<GuestEvent>(`/api/g/${slug}`, { auth: false })
      .then((e) => {
        setEvent(e)
        document.title = `${e.name} · ${e.branding.studio_name}`
      })
      .catch((e) => setGone(e instanceof ApiError ? e.message : errorText(e)))
  }, [slug])

  const brandStyle = useMemo(() => {
    if (!event) return undefined
    const c = event.branding.brand_color
    return {
      '--accent': c,
      '--accent-hover': `color-mix(in srgb, ${c} 88%, var(--text))`,
      '--accent-soft': `color-mix(in srgb, ${c} 14%, var(--surface))`,
      '--focus': c,
      '--on-accent': contrastOn(c) === 'dark' ? 'var(--ink-on-light)' : 'var(--ink-on-dark)',
    } as CSSProperties
  }, [event])

  async function findPhotos(file: File) {
    setError(null)
    const preview = URL.createObjectURL(file)
    setPhase({ kind: 'matching', preview })
    window.scrollTo({ top: 0 })
    try {
      const fd = new FormData()
      fd.append('selfie', await shrink(file), 'selfie.jpg')
      const r = await api<{ matches: GuestMatch[]; still_processing: number }>(`/api/g/${slug}/match`, { form: fd, auth: false })
      setPhase({ kind: 'results', matches: r.matches, processing: r.still_processing, preview })
    } catch (e) {
      setError(errorText(e))
      setPhase({ kind: 'idle' })
    }
  }

  if (gone) {
    return (
      <div className="guest">
        <div className="guest-gone">
          <div className="dropzone-icon">
            <Aperture size={22} />
          </div>
          <h1>Gallery unavailable</h1>
          <p className="muted">{gone}</p>
        </div>
      </div>
    )
  }

  const b = event?.branding
  const matches = phase.kind === 'results' ? phase.matches : []

  return (
    <div className="guest" style={brandStyle}>
      <header className="guest-header">
        <div className="guest-wrap guest-header-inner">
          {b ? (
            <div className="guest-studio">
              {b.logo_url ? <img className="guest-logo" src={b.logo_url} alt="" /> : <span className="guest-logo guest-logo-fallback">{b.studio_name.slice(0, 1)}</span>}
              <div>
                <div className="guest-studio-name">{b.studio_name}</div>
                {b.tagline && <div className="subtle">{b.tagline}</div>}
              </div>
            </div>
          ) : (
            <Skeleton height={40} width={200} />
          )}
          {b && (
            <button className="btn btn-primary hide-mobile" onClick={() => setBooking(true)}>
              Book {b.studio_name}
            </button>
          )}
        </div>
      </header>

      <main className="guest-wrap guest-main">
        <input ref={cameraInput} type="file" accept="image/*" capture="user" hidden onChange={(e) => (e.target.files?.[0] && findPhotos(e.target.files[0]), (e.target.value = ''))} />
        <input ref={galleryInput} type="file" accept="image/*" hidden onChange={(e) => (e.target.files?.[0] && findPhotos(e.target.files[0]), (e.target.value = ''))} />

        {phase.kind === 'idle' && (
          <section className="guest-hero">
            {event ? (
              <>
                <p className="guest-eyebrow">{[event.event_date && formatDate(event.event_date), plural(event.photo_count, 'photo')].filter(Boolean).join(' · ')}</p>
                <h1>{event.name}</h1>
                <p className="muted guest-lede">Take a selfie and we will find every photo you are in.</p>
              </>
            ) : (
              <div className="stack-sm" style={{ alignItems: 'center' }}>
                <Skeleton height={14} width={160} />
                <Skeleton height={34} width={280} />
              </div>
            )}
            <ErrorNote error={error} />
            <div className="guest-actions">
              <button className="btn btn-primary guest-big" onClick={() => cameraInput.current?.click()} disabled={!event}>
                <Camera size={20} /> Take a selfie
              </button>
              <button className="btn guest-big" onClick={() => galleryInput.current?.click()} disabled={!event}>
                <ImageUp size={20} /> Upload a photo
              </button>
            </div>
            <p className="subtle">Your selfie is only used to find your photos. It is not saved.</p>
          </section>
        )}

        {phase.kind !== 'idle' && (
          <section className="stack">
            <div className="guest-result-head">
              <img className="guest-selfie" src={phase.preview} alt="Your selfie" />
              <div style={{ flex: 1, minWidth: 0 }}>
                {phase.kind === 'matching' ? (
                  <>
                    <h2>Looking for you…</h2>
                    <p className="muted">Checking {event ? plural(event.photo_count, 'photo') : 'the photos'}</p>
                  </>
                ) : matches.length ? (
                  <>
                    <h2>We found {plural(matches.length, 'photo')} of you</h2>
                    <p className="muted">Tap a photo to view it full size or download it.</p>
                  </>
                ) : (
                  <>
                    <h2>No photos found yet</h2>
                    <p className="muted">Try a clear, front-facing selfie in good light, without sunglasses.</p>
                  </>
                )}
              </div>
              {phase.kind === 'results' && (
                <button className="btn" onClick={() => setPhase({ kind: 'idle' })}>
                  <RefreshCw size={16} /> <span className="hide-mobile">Try another selfie</span>
                </button>
              )}
            </div>
            {phase.kind === 'results' && phase.processing > 0 && (
              <div className="alert alert-warning">
                {plural(phase.processing, 'photo')} from this event {phase.processing === 1 ? 'is' : 'are'} still being prepared. Check back later for more.
              </div>
            )}
            {phase.kind === 'matching' ? (
              <div className="guest-grid">
                {Array.from({ length: 6 }, (_, i) => (
                  <div className="guest-tile skeleton" key={i} />
                ))}
              </div>
            ) : (
              matches.length > 0 && <ProgressiveGrid matches={matches} onOpen={setViewer} />
            )}
          </section>
        )}

        {b && <StudioCard b={b} onBook={() => setBooking(true)} />}
      </main>

      <footer className="guest-footer">
        <a href="https://clickque.app" target="_blank" rel="noreferrer">
          <Mark size={16} /> Powered by ClickQue
        </a>
      </footer>

      {b && (
        <div className="guest-mobile-cta">
          <button className="btn btn-primary btn-block" onClick={() => setBooking(true)}>
            Book {b.studio_name}
          </button>
        </div>
      )}

      {viewer !== null && <Viewer matches={matches} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
      {booking && b && <BookingForm slug={slug} studio={b.studio_name} onClose={() => setBooking(false)} />}
    </div>
  )
}

/** Shows every slot at once, then downloads photos a few at a time in rank order so each appears as soon as it is ready. */
function ProgressiveGrid({ matches, onOpen }: { matches: GuestMatch[]; onOpen: (i: number) => void }) {
  const [allowed, setAllowed] = useState(PARALLEL_LOADS)
  const [loaded, setLoaded] = useState<Set<number>>(() => new Set())
  const onDone = useCallback((id: number) => {
    setLoaded((s) => new Set(s).add(id))
    setAllowed((n) => n + 1)
  }, [])
  return (
    <div className="guest-grid">
      {matches.map((m, i) => (
        <button key={m.id} className="guest-tile" onClick={() => onOpen(i)} aria-label={`Open photo ${i + 1}`}>
          {i < allowed && (
            <img src={m.thumb_url} alt="" className={loaded.has(m.id) ? 'in' : ''} onLoad={() => onDone(m.id)} onError={() => onDone(m.id)} decoding="async" />
          )}
        </button>
      ))}
    </div>
  )
}

function Viewer({ matches, index, onIndex, onClose }: { matches: GuestMatch[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const m = matches[index]
  const prev = useCallback(() => index > 0 && onIndex(index - 1), [index, onIndex])
  const next = useCallback(() => index < matches.length - 1 && onIndex(index + 1), [index, matches.length, onIndex])
  const touchX = useRef<number | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft') prev()
      if (e.key === 'ArrowRight') next()
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [onClose, prev, next])

  // Warm the cache for the next photo.
  useEffect(() => {
    const n = matches[index + 1]
    if (n) new Image().src = n.web_url
  }, [index, matches])

  return (
    <div
      className="viewer"
      role="dialog"
      aria-modal="true"
      aria-label={`Photo ${index + 1} of ${matches.length}`}
      onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchX.current === null) return
        const dx = e.changedTouches[0].clientX - touchX.current
        if (dx > 50) prev()
        if (dx < -50) next()
        touchX.current = null
      }}
    >
      <div className="viewer-bar">
        <span className="tabular">
          {index + 1} / {matches.length}
        </span>
        <div className="row">
          <a className="btn btn-primary btn-sm" href={m.download_url} download>
            <Download size={16} /> Download
          </a>
          <button className="viewer-btn" onClick={onClose} aria-label="Close">
            <X size={22} />
          </button>
        </div>
      </div>
      <div className="viewer-stage" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <img key={m.id} src={m.web_url} alt="" style={{ backgroundImage: `url(${m.thumb_url})` }} />
      </div>
      {index > 0 && (
        <button className="viewer-btn viewer-prev hide-mobile" onClick={prev} aria-label="Previous photo">
          <ChevronLeft size={28} />
        </button>
      )}
      {index < matches.length - 1 && (
        <button className="viewer-btn viewer-next hide-mobile" onClick={next} aria-label="Next photo">
          <ChevronRight size={28} />
        </button>
      )}
    </div>
  )
}

function StudioCard({ b, onBook }: { b: GuestEvent['branding']; onBook: () => void }) {
  const ig = b.instagram?.replace(/^@/, '')
  return (
    <section className="card guest-studio-card">
      <div className="stack-sm">
        <h2>Planning an event?</h2>
        <p className="muted">
          {b.studio_name} took these photos. Book them for your wedding, engagement or celebration.
        </p>
      </div>
      <div className="row">
        <button className="btn btn-primary" onClick={onBook}>
          Book {b.studio_name}
        </button>
        {b.phone && (
          <a className="btn" href={`tel:${b.phone}`}>
            <Phone size={16} /> Call
          </a>
        )}
        {b.public_email && (
          <a className="btn" href={`mailto:${b.public_email}`}>
            <Mail size={16} /> Email
          </a>
        )}
        {ig && (
          <a className="btn" href={`https://instagram.com/${ig}`} target="_blank" rel="noreferrer">
            <AtSign size={16} /> {ig}
          </a>
        )}
        {b.website && (
          <a className="btn" href={b.website} target="_blank" rel="noreferrer">
            <Globe size={16} /> Website
          </a>
        )}
      </div>
    </section>
  )
}

function BookingForm({ slug, studio, onClose }: { slug: string; studio: string; onClose: () => void }) {
  const [form, setForm] = useState({ name: '', phone: '', email: '', event_type: '', event_date: '', message: '', website: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!form.phone.trim() && !form.email.trim()) return setError('Add a phone number or email so they can reach you')
    setBusy(true)
    setError(null)
    try {
      await api(`/api/g/${slug}/booking`, {
        auth: false,
        body: Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim() || null])),
      })
      setSent(true)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  if (sent) {
    return (
      <Modal title="Request sent" description={`${studio} will get in touch with you soon.`} onClose={onClose}>
        <div className="modal-actions">
          <button className="btn btn-primary" onClick={onClose}>
            Back to photos
          </button>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title={`Book ${studio}`} description="Share a few details and they will contact you." onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <ErrorNote error={error} />
        <Field label="Your name" htmlFor="bk-name">
          <input id="bk-name" className="input" required autoComplete="name" value={form.name} onChange={set('name')} />
        </Field>
        <div className="grid-2">
          <Field label="Phone" htmlFor="bk-phone">
            <input id="bk-phone" className="input" type="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} />
          </Field>
          <Field label="Email" htmlFor="bk-email">
            <input id="bk-email" className="input" type="email" autoComplete="email" value={form.email} onChange={set('email')} />
          </Field>
          <Field label="Event" htmlFor="bk-type">
            <select id="bk-type" className="select" value={form.event_type} onChange={set('event_type')}>
              <option value="">Choose one</option>
              {['Wedding', 'Engagement', 'Pre-wedding shoot', 'Birthday', 'Maternity', 'Corporate', 'Other'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="Event date" htmlFor="bk-date">
            <input id="bk-date" className="input" type="date" value={form.event_date} onChange={set('event_date')} />
          </Field>
        </div>
        <Field label="Message" hint="Optional" htmlFor="bk-msg">
          <textarea id="bk-msg" className="textarea" value={form.message} onChange={set('message')} />
        </Field>
        <input className="hp" tabIndex={-1} autoComplete="off" aria-hidden value={form.website} onChange={set('website')} />
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Sending…' : 'Send request'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

/** Phone selfies can be 5–10 MB; 1280px is plenty to find a face and uploads in a blink. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode'))), 'image/jpeg', 0.9))
  } catch {
    return file // e.g. HEIC the browser cannot decode: let the server try
  }
}
