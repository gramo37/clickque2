import { AtSign, Camera, Globe, ImageUp, Mail, Phone } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { Mark } from '../../components/Shell'
import { ErrorNote, Skeleton } from '../../components/ui'
import { DEFAULT_MESSAGE, type Crop, type Section } from '../../lib/design'
import { contrastOn, formatDate, plural } from '../../lib/format'
import type { GuestEvent } from '../../lib/types'
import './guest.css'
import './templates.css'

/** Whether guests can book: only a studio that has not hidden it. */
export const canBook = (e: GuestEvent) => e.branding.account_type === 'studio' && e.design.show_owner

/** The page shell in the event's template and color. The design editor's preview uses it too. */
export function GuestFrame({ event, children }: { event: GuestEvent | null; children: ReactNode }) {
  return (
    <div className="guest" data-template={event?.design.template ?? 'classic'} style={event ? accentStyle(event) : undefined}>
      {children}
    </div>
  )
}

function accentStyle({ design, branding }: GuestEvent) {
  // Classic wears the studio's brand color; the other templates bring their own unless one was picked.
  const c = design.accent ?? (design.template === 'classic' && branding.account_type === 'studio' ? branding.brand_color : null)
  if (!c) return undefined
  return {
    '--accent': c,
    '--accent-hover': `color-mix(in srgb, ${c} 88%, var(--text))`,
    '--accent-soft': `color-mix(in srgb, ${c} 14%, var(--surface))`,
    '--focus': c,
    '--on-accent': contrastOn(c) === 'dark' ? 'var(--ink-on-light)' : 'var(--ink-on-dark)',
  } as CSSProperties
}

export function GuestHeader({ event, onBook, showName }: { event: GuestEvent | null; onBook: () => void; showName: boolean }) {
  const b = event?.branding
  if (b?.account_type === 'individual') {
    // No studio to show. Once the hero is gone, the event's name says where the guest is.
    return showName ? (
      <header className="guest-header">
        <div className="guest-wrap guest-header-inner">
          <div className="guest-studio-name">{event!.design.heading || event!.name}</div>
        </div>
      </header>
    ) : null
  }
  return (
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
        {event && canBook(event) && (
          <button className="btn btn-primary hide-mobile" onClick={onBook}>
            Book {b!.studio_name}
          </button>
        )}
      </div>
    </header>
  )
}

/** Phones can have their own photo, and always have their own crop. If one photo was deleted, the other fills in. */
function Cover({ event }: { event: GuestEvent }) {
  const desktop = event.cover_url ?? event.phone_cover_url
  const phone = event.phone_cover_url ?? event.cover_url
  if (!desktop || !phone) return null
  const vars = (name: string, c: Crop) => ({ [`--${name}-x`]: `${c.x}%`, [`--${name}-y`]: `${c.y}%`, [`--${name}-zoom`]: c.zoom })
  return (
    <div className="guest-cover" data-edit="cover" style={{ ...vars('desktop', event.design.cover_crop), ...vars('phone', event.design.phone_cover_crop) } as CSSProperties}>
      <picture>
        <source media="(min-width: 720px)" srcSet={desktop} />
        <img className="cropped" src={phone} alt="" />
      </picture>
    </div>
  )
}

/** The first thing a guest sees. data-edit marks what the design editor opens when it is clicked in the preview. */
export function GuestHero({
  event,
  error,
  onSelfie,
  onUpload,
}: {
  event: GuestEvent | null
  error: string | null
  onSelfie: () => void
  onUpload: () => void
}) {
  const d = event?.design
  const eyebrow =
    event && d && [d.show_date && event.event_date && formatDate(event.event_date), d.show_count && plural(event.photo_count, 'photo')].filter(Boolean).join(' · ')
  return (
    <section className="guest-band" data-cover={event?.cover_url || event?.phone_cover_url ? '' : undefined}>
      <div className="guest-hero">
        {event && <Cover event={event} />}
        <div className="guest-hero-text">
          {event && d ? (
            <>
              {eyebrow && <p className="guest-eyebrow">{eyebrow}</p>}
              <h1 data-edit="heading">{d.heading || event.name}</h1>
              <p className="guest-lede" data-edit="message">
                {d.message || DEFAULT_MESSAGE}
              </p>
            </>
          ) : (
            <div className="stack-sm" style={{ alignItems: 'center' }}>
              <Skeleton height={14} width={160} />
              <Skeleton height={34} width={280} />
            </div>
          )}
          <ErrorNote error={error} />
          <div className="guest-actions">
            <button className="btn btn-primary guest-big" onClick={onSelfie} disabled={!event}>
              <Camera size={20} /> Take a selfie
            </button>
            <button className="btn guest-big" onClick={onUpload} disabled={!event}>
              <ImageUp size={20} /> Upload a photo
            </button>
          </div>
          <p className="guest-privacy">
            Your selfie is only used to find your photos, by matching faces. It is not saved.{' '}
            <a href="https://clickque.app/privacy/" target="_blank" rel="noreferrer">
              Privacy policy
            </a>
          </p>
          {event?.branding.account_type === 'individual' && event.design.show_owner && event.branding.studio_name && (
            <p className="guest-privacy" data-edit="owner">
              Shared by {event.branding.studio_name}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}

export function GuestSections({ event }: { event: GuestEvent }) {
  return event.design.sections.map((s) => <GuestSection key={s.id} s={s} urls={event.photo_urls} />)
}

function GuestSection({ s, urls }: { s: Section; urls: Record<number, string> }) {
  const photos = s.kind === 'photos' ? s.photo_ids.filter((id) => urls[id]) : []
  const rows = s.kind === 'details' ? s.rows.filter((r) => r.label || r.text) : []
  const hasBody = s.kind === 'note' ? s.text !== '' : photos.length + rows.length > 0
  if (!hasBody) return null // a heading with nothing under it helps nobody
  return (
    <section className={`guest-section guest-section-${s.kind}`} data-edit={`section:${s.id}`}>
      {s.title && <h2>{s.title}</h2>}
      {s.kind === 'note' && <p>{s.text}</p>}
      {rows.length > 0 && (
        <dl>
          {rows.map((r, i) => (
            <div key={i}>
              <dt>{r.label}</dt>
              <dd>{r.text}</dd>
            </div>
          ))}
        </dl>
      )}
      {photos.length > 0 && (
        <div className="guest-strip" data-count={photos.length}>
          {photos.map((id) => (
            <img key={id} src={urls[id]} alt="" loading="lazy" />
          ))}
        </div>
      )}
    </section>
  )
}

/** The footer, and on phones the Book button that stays on screen. */
export function GuestFooter({ event, onBook }: { event: GuestEvent | null; onBook: () => void }) {
  const book = event !== null && canBook(event)
  return (
    <>
      <footer className={`guest-footer${book ? ' guest-footer-cta' : ''}`}>
        <a href="https://clickque.app" target="_blank" rel="noreferrer">
          <Mark size={16} /> Powered by ClickQue
        </a>
        <a href="https://clickque.app/privacy/" target="_blank" rel="noreferrer">
          Privacy
        </a>
        <a href="https://clickque.app/terms/" target="_blank" rel="noreferrer">
          Terms
        </a>
      </footer>
      {book && (
        <div className="guest-mobile-cta" data-edit="owner">
          <button className="btn btn-primary btn-block" onClick={onBook}>
            Book {event.branding.studio_name}
          </button>
        </div>
      )}
    </>
  )
}

export function StudioCard({ b, onBook }: { b: GuestEvent['branding']; onBook: () => void }) {
  const ig = b.instagram?.replace(/^@/, '')
  return (
    <section className="card guest-studio-card" data-edit="owner">
      <div className="stack-sm">
        <h2>Planning an event?</h2>
        <p className="muted">{b.studio_name} took these photos. Book them for your wedding, engagement or celebration.</p>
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
