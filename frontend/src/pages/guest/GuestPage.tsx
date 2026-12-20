import { Aperture, ChevronLeft, ChevronRight, Download, RefreshCw, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { ErrorNote, Field, Modal } from '../../components/ui'
import { api, ApiError, errorText } from '../../lib/api'
import { plural } from '../../lib/format'
import type { GuestEvent, GuestMatch, GuestPhotoLinks } from '../../lib/types'
import { canBook, GuestFooter, GuestFrame, GuestHeader, GuestHero, GuestSections, StudioCard } from './GuestHome'

/** How many photos download at once; the rest wait their turn so the first ones show fast. */
const PARALLEL_LOADS = 3
/** After this long, tell the guest the match is still running. */
const SLOW_MS = 5_000
/** Give up and offer a retry instead of leaving the guest on placeholders forever. */
const MATCH_TIMEOUT_MS = 60_000

/** Matches per page. Must equal FIRST_PAGE in backend/app/routers/guest.py, which signs the first page's thumbnails. */
const PAGE = 60

type Kind = 'thumb' | 'web' | 'download'
type FullLinks = { web: string; download: string }

/** Signs storage links for photos the match returned; the server checks each photo's token. */
async function fetchLinks(slug: string, ms: GuestMatch[], kinds: Kind[]) {
  const r = await api<{ photos: GuestPhotoLinks[] }>(`/api/g/${slug}/links`, {
    auth: false,
    body: { photos: ms.map((m) => ({ id: m.id, token: m.token })), kinds },
  })
  return r.photos
}

type Phase = { kind: 'idle' } | { kind: 'matching'; preview: string; slow: boolean } | { kind: 'results'; matches: GuestMatch[]; processing: number; preview: string }

export default function GuestPage() {
  const { slug = '' } = useParams()
  const [event, setEvent] = useState<GuestEvent | null>(null)
  const [gone, setGone] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [error, setError] = useState<string | null>(null)
  const [booking, setBooking] = useState(false)
  const [viewer, setViewer] = useState<number | null>(null)
  const [shown, setShown] = useState(PAGE)
  const [moreBusy, setMoreBusy] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [full, setFull] = useState<Map<number, FullLinks>>(() => new Map())
  const fullAsked = useRef<Set<number>>(new Set())
  const cameraInput = useRef<HTMLInputElement>(null)
  const galleryInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    api<GuestEvent>(`/api/g/${slug}`, { auth: false })
      .then((e) => {
        setEvent(e)
        document.title = [e.name, e.branding.studio_name].filter(Boolean).join(' · ')
      })
      .catch((e) => setGone(e instanceof ApiError ? e.message : errorText(e)))
  }, [slug])

  /** Full-size and download links are signed only when a guest opens a photo (plus the next one, to warm it). */
  const needFull = useCallback(
    (ms: GuestMatch[]) => {
      const todo = ms.filter((m) => !fullAsked.current.has(m.id))
      if (!todo.length) return
      todo.forEach((m) => fullAsked.current.add(m.id))
      fetchLinks(slug, todo, ['web', 'download'])
        .then((ls) =>
          setFull((prev) => {
            const nextMap = new Map(prev)
            for (const l of ls) if (l.web_url && l.download_url) nextMap.set(l.id, { web: l.web_url, download: l.download_url })
            return nextMap
          }),
        )
        .catch(() => todo.forEach((m) => fullAsked.current.delete(m.id))) // let the next open retry
    },
    [slug],
  )

  async function findPhotos(file: File) {
    setError(null)
    const preview = URL.createObjectURL(file)
    setPhase({ kind: 'matching', preview, slow: false })
    window.scrollTo({ top: 0 })
    const abort = new AbortController()
    const slowTimer = window.setTimeout(() => setPhase((ph) => (ph.kind === 'matching' ? { ...ph, slow: true } : ph)), SLOW_MS)
    const giveUp = window.setTimeout(() => abort.abort(), MATCH_TIMEOUT_MS)
    try {
      const fd = new FormData()
      fd.append('selfie', await shrink(file), 'selfie.jpg')
      const r = await api<{ matches: GuestMatch[]; still_processing: number }>(`/api/g/${slug}/match`, { form: fd, auth: false, signal: abort.signal })
      setShown(PAGE)
      setMoreError(null)
      setFull(new Map())
      fullAsked.current = new Set()
      setPhase({ kind: 'results', matches: r.matches, processing: r.still_processing, preview })
    } catch (e) {
      setError(abort.signal.aborted ? 'Finding your photos took too long. Check your connection and try again.' : errorText(e))
      setPhase({ kind: 'idle' })
    } finally {
      window.clearTimeout(slowTimer)
      window.clearTimeout(giveUp)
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
  const bookable = event !== null && canBook(event)
  const matches = phase.kind === 'results' ? phase.matches : []
  const visible = matches.slice(0, shown)

  async function showMore() {
    if (phase.kind !== 'results') return
    const next = phase.matches.slice(shown, shown + PAGE)
    setMoreBusy(true)
    setMoreError(null)
    try {
      const got = new Map((await fetchLinks(slug, next, ['thumb'])).map((l) => [l.id, l.thumb_url]))
      const asked = new Set(next.map((m) => m.id))
      // A photo missing from the reply was deleted since the match: drop it so its empty tile cannot hold up the grid.
      setPhase((ph) =>
        ph.kind === 'results'
          ? { ...ph, matches: ph.matches.flatMap((m) => (!asked.has(m.id) ? [m] : got.get(m.id) ? [{ ...m, thumb_url: got.get(m.id)! }] : [])) }
          : ph,
      )
      setShown((n) => n + PAGE)
    } catch (e) {
      setMoreError(errorText(e))
    } finally {
      setMoreBusy(false)
    }
  }


  return (
    <GuestFrame event={event}>
      <input ref={cameraInput} type="file" accept="image/*" capture="user" hidden onChange={(e) => (e.target.files?.[0] && findPhotos(e.target.files[0]), (e.target.value = ''))} />
      <input ref={galleryInput} type="file" accept="image/*" hidden onChange={(e) => (e.target.files?.[0] && findPhotos(e.target.files[0]), (e.target.value = ''))} />
      <GuestHeader event={event} onBook={() => setBooking(true)} showName={phase.kind !== 'idle'} />
      {phase.kind === 'idle' && (
        <GuestHero event={event} error={error} onSelfie={() => cameraInput.current?.click()} onUpload={() => galleryInput.current?.click()} />
      )}

      <main className="guest-wrap guest-main">
        {phase.kind !== 'idle' && (
          <section className="stack">
            <div className="guest-result-head">
              <img className="guest-selfie" src={phase.preview} alt="Your selfie" />
              <div style={{ flex: 1, minWidth: 0 }}>
                {phase.kind === 'matching' ? (
                  <>
                    <h2>Looking for you…</h2>
                    <p className="muted" aria-live="polite">
                      {phase.slow
                        ? 'Still looking. Large galleries can take a little longer.'
                        : `Checking ${event ? plural(event.photo_count, 'photo') : 'the photos'}`}
                    </p>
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
            {phase.kind === 'results' && (
              <p className="subtle">Face matching can miss a photo or show one you are not in. If some are missing, try another selfie or ask {b?.studio_name || 'the person who shared this link'}.</p>
            )}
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
              matches.length > 0 && (
                <>
                  <ProgressiveGrid matches={visible} onOpen={setViewer} />
                  {shown < matches.length && (
                    <div className="guest-more">
                      <ErrorNote error={moreError} />
                      <button className="btn" onClick={showMore} disabled={moreBusy}>
                        {moreBusy ? 'Loading…' : `Show ${Math.min(PAGE, matches.length - shown)} more`}
                      </button>
                      <p className="subtle tabular">
                        Showing {visible.length} of {matches.length}
                      </p>
                    </div>
                  )}
                </>
              )
            )}
          </section>
        )}

        {event && phase.kind === 'idle' && <GuestSections event={event} />}
        {b && bookable && <StudioCard b={b} onBook={() => setBooking(true)} />}
      </main>

      <GuestFooter event={event} onBook={() => setBooking(true)} />

      {viewer !== null && <Viewer matches={visible} full={full} needFull={needFull} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
      {booking && b && <BookingForm slug={slug} studio={b.studio_name} onClose={() => setBooking(false)} />}
    </GuestFrame>
  )
}

/** Shows every slot at once, then downloads photos a few at a time from the top so each appears as soon as it is ready. */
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
          {i < allowed && m.thumb_url && (
            <img
              src={m.thumb_url}
              alt=""
              className={loaded.has(m.id) ? 'in' : ''}
              onLoad={() => onDone(m.id)}
              onError={() => onDone(m.id)}
              loading="lazy"
              decoding="async"
            />
          )}
        </button>
      ))}
    </div>
  )
}

function Viewer({
  matches,
  full,
  needFull,
  index,
  onIndex,
  onClose,
}: {
  matches: GuestMatch[]
  full: Map<number, FullLinks>
  needFull: (ms: GuestMatch[]) => void
  index: number
  onIndex: (i: number) => void
  onClose: () => void
}) {
  const m = matches[index]
  const links = full.get(m.id)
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

  // Sign this photo and the next one, then warm the cache for the next.
  useEffect(() => {
    needFull(matches.slice(index, index + 2))
  }, [index, matches, needFull])
  const nextWeb = matches[index + 1] && full.get(matches[index + 1].id)?.web
  useEffect(() => {
    if (nextWeb) new Image().src = nextWeb
  }, [nextWeb])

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
          {links ? (
            <a className="btn btn-primary btn-sm" href={links.download} download>
              <Download size={16} /> Download
            </a>
          ) : (
            <button className="btn btn-primary btn-sm" disabled>
              <Download size={16} /> Download
            </button>
          )}
          <button className="viewer-btn" onClick={onClose} aria-label="Close">
            <X size={22} />
          </button>
        </div>
      </div>
      <div className="viewer-stage" onClick={(e) => e.target === e.currentTarget && onClose()}>
        {links ? (
          <img key={m.id} src={links.web} alt="" style={m.thumb_url ? { backgroundImage: `url(${m.thumb_url})` } : undefined} />
        ) : (
          m.thumb_url && <img key={`t${m.id}`} src={m.thumb_url} alt="" />
        )}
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
