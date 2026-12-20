import { ArrowDown, ArrowLeft, ArrowUp, Check, Crop as CropIcon, ImagePlus, Images, ListPlus, Monitor, Plus, Smartphone, Trash2, Type } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Empty, ErrorNote, Field, Modal, Skeleton, useToast } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import {
  COVER_RATIO,
  DEFAULT_MESSAGE,
  MAX_ROWS,
  MAX_SECTIONS,
  MAX_STRIP_PHOTOS,
  MSG_EDIT,
  MSG_EVENT,
  MSG_READY,
  newSection,
  NO_CROP,
  PREVIEW_PATH,
  TEMPLATES,
  type Crop,
  type Design,
  type Device,
  type EditTarget,
  type Section,
} from '../../lib/design'
import type { GuestEvent, PhotoItem } from '../../lib/types'
import { CropDialog, cropStyle } from './CropDialog'
import './design.css'

/** Empty text means "use the default", which is stored as null. */
const clean = (d: Design): Design => ({ ...d, heading: d.heading?.trim() || null, message: d.message?.trim() || null })
const DESKTOP_WIDTH = 1280
const PHONE_WIDTH = 390

type Picking = { for: 'cover'; device: Device } | { for: 'section'; id: string }

/** Choose a template for one event's guest page and change its text, color and photos, with a live preview. */
export default function DesignEditor() {
  const bucketId = Number(useParams().id)
  const back = `/dashboard/buckets/${bucketId}`
  const navigate = useNavigate()
  const toast = useToast()
  const [event, setEvent] = useState<GuestEvent | null>(null)
  const [design, setDesign] = useState<Design | null>(null)
  const [saved, setSaved] = useState('')
  const [covers, setCovers] = useState<Record<number, string>>({}) // by photo id
  const [thumbs, setThumbs] = useState<Record<number, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState<Picking | null>(null)
  const [cropping, setCropping] = useState<{ device: Device; photo?: number } | null>(null) // photo: just picked, not in the design until the crop is applied
  const [leaving, setLeaving] = useState(false)
  const [pane, setPane] = useState<'edit' | 'preview'>('edit') // phones show one at a time
  const [device, setDevice] = useState<Device>('phone')
  const [show, setShow] = useState<EditTarget | null>(null)

  useEffect(() => {
    api<GuestEvent>(`/api/me/buckets/${bucketId}/design`)
      .then((e) => {
        setEvent(e)
        setDesign(e.design)
        setSaved(JSON.stringify(clean(e.design)))
        setCovers(Object.fromEntries([[e.design.cover_photo_id, e.cover_url], [e.design.phone_cover_photo_id, e.phone_cover_url]].filter(([id, url]) => id && url)))
        setThumbs(e.photo_urls)
      })
      .catch((e) => setError(errorText(e)))
  }, [bucketId])

  const dirty = design !== null && JSON.stringify(clean(design)) !== saved
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const openField = useCallback((target: EditTarget) => {
    setPane('edit')
    // After the panel is on screen: on phones it was hidden until now.
    requestAnimationFrame(() => {
      const el = document.getElementById(`edit-${target}`)
      el?.scrollIntoView({ block: 'center' })
      el?.focus({ preventScroll: true })
    })
  }, [])

  const closeCrop = useCallback(() => setCropping(null), [])

  if (!event || !design) {
    return (
      <div className="page stack">
        <Link to={back} className="back-link">
          <ArrowLeft size={16} /> Event
        </Link>
        {error ? <ErrorNote error={error} /> : <Skeleton height={480} />}
      </div>
    )
  }

  const studio = event.branding.account_type === 'studio'
  const change = (patch: Partial<Design>) => setDesign((d) => d && { ...d, ...patch })
  const changeSection = (id: string, patch: object) =>
    setDesign((d) => d && { ...d, sections: d.sections.map((s) => (s.id === id ? ({ ...s, ...patch } as Section) : s)) })
  const move = (i: number, by: number) => {
    const sections = [...design.sections]
    ;[sections[i], sections[i + by]] = [sections[i + by], sections[i]]
    change({ sections })
  }
  const add = (kind: Section['kind']) => {
    const s = newSection(kind)
    change({ sections: [...design.sections, s] })
    setShow(`section:${s.id}`)
    if (kind === 'photos') setPicking({ for: 'section', id: s.id })
  }

  async function save() {
    if (!design) return
    const body = clean(design)
    setBusy(true)
    setError(null)
    try {
      await api<GuestEvent>(`/api/me/buckets/${bucketId}/design`, { method: 'PUT', body })
      setSaved(JSON.stringify(body))
      toast('Saved. Guests see this design now.')
    } catch (e) {
      setError(errorText(e))
      setPane('edit')
    } finally {
      setBusy(false)
    }
  }

  const desktopCover = design.cover_photo_id !== null ? (covers[design.cover_photo_id] ?? null) : null
  const phoneCover = design.phone_cover_photo_id !== null ? (covers[design.phone_cover_photo_id] ?? null) : null
  const anyCover = desktopCover ?? phoneCover // as on the guest page: if one was deleted, the other fills in
  const coverFor = { desktop: anyCover, phone: phoneCover ?? desktopCover }

  function applyCrop(crop: Crop) {
    if (!cropping) return
    const { device: on, photo } = cropping
    if (on === 'phone') change({ phone_cover_crop: crop, ...(photo ? { phone_cover_photo_id: photo } : {}) })
    // A new desktop photo also shows on phones that have none of their own, so their old crop goes.
    else change({ cover_crop: crop, ...(photo ? { cover_photo_id: photo, ...(phoneCover ? {} : { phone_cover_photo_id: null, phone_cover_crop: NO_CROP }) } : {}) })
    setDevice(on)
    setShow('cover')
    setCropping(null)
  }

  async function pickCover(p: PhotoItem, on: Device) {
    setPicking(null)
    setCropping({ device: on, photo: p.id })
    if (covers[p.id]) return
    setCovers((c) => ({ ...c, [p.id]: p.thumb_url! })) // at once, then the sharp one
    try {
      const { url } = await api<{ url: string }>(`/api/me/buckets/${bucketId}/photos/${p.id}/web`)
      setCovers((c) => ({ ...c, [p.id]: url }))
    } catch {
      // The thumbnail stays in the preview; guests get the large copy.
    }
  }

  const cropSrc = cropping && (cropping.photo ? covers[cropping.photo] : coverFor[cropping.device])
  const pickingSection = picking?.for === 'section' ? design.sections.find((s) => s.id === picking.id) : undefined
  const preview: GuestEvent = { ...event, design, cover_url: desktopCover, phone_cover_url: phoneCover, photo_urls: thumbs }

  return (
    <div className="editor" data-pane={pane}>
      <header className="editor-bar">
        <Link
          to={back}
          className="icon-btn"
          aria-label="Back to the event"
          title="Back to the event"
          onClick={(e) => {
            if (!dirty) return
            e.preventDefault()
            setLeaving(true)
          }}
        >
          <ArrowLeft size={20} />
        </Link>
        <h1>{event.name}</h1>
        <div className="switch editor-panes" role="group" aria-label="Show">
          <button type="button" aria-pressed={pane === 'edit'} onClick={() => setPane('edit')}>
            Edit
          </button>
          <button type="button" aria-pressed={pane === 'preview'} onClick={() => setPane('preview')}>
            Preview
          </button>
        </div>
        <div className="switch editor-devices" role="group" aria-label="Preview size">
          <button type="button" aria-pressed={device === 'phone'} onClick={() => setDevice('phone')}>
            <Smartphone size={16} /> Phone
          </button>
          <button type="button" aria-pressed={device === 'desktop'} onClick={() => setDevice('desktop')}>
            <Monitor size={16} /> Desktop
          </button>
        </div>
        <button className="btn btn-primary" onClick={save} disabled={busy || !dirty}>
          {busy ? 'Saving…' : dirty ? 'Save' : 'Saved'}
        </button>
      </header>

      <div className="editor-panel">
        <ErrorNote error={error} />
        <section className="stack">
          <h2>Template</h2>
          <div className="tpl-grid">
            {TEMPLATES.map((t) => (
              <button key={t.key} type="button" className="tpl" aria-pressed={design.template === t.key} onClick={() => change({ template: t.key })}>
                <span className="tpl-thumb" data-template={t.key} aria-hidden>
                  <span className="tpl-band">
                    <span className="tpl-cover" />
                    <span className="tpl-title">Aa</span>
                    <span className="tpl-button" />
                  </span>
                </span>
                <span className="tpl-name">{t.name}</span>
                <span className="subtle">{t.mood}</span>
              </button>
            ))}
          </div>
          <ColorField design={design} brand={studio ? event.branding.brand_color : null} onChange={(accent) => change({ accent })} />
        </section>

        <section className="stack">
          <h2>Welcome</h2>
          <div className="field">
            <label htmlFor="edit-cover">Cover photo</label>
            {anyCover ? (
              (['desktop', 'phone'] as const).map((on) => (
                <div className="editor-cover-row" key={on}>
                  <div className="editor-cover">
                    <div style={{ aspectRatio: COVER_RATIO[design.template][on] }}>
                      <img className="cropped" src={coverFor[on]!} alt="" style={cropStyle(on === 'phone' ? design.phone_cover_crop : design.cover_crop)} />
                    </div>
                  </div>
                  <div className="stack-sm">
                    <div>
                      <strong>{on === 'desktop' ? 'Desktop' : 'Phone'}</strong>
                      {on === 'phone' && <div className="subtle">{phoneCover ? 'Its own photo' : 'Same photo as desktop'}</div>}
                    </div>
                    <div className="row">
                      <button type="button" className="btn btn-sm" aria-label={`Crop the ${on} cover`} onClick={() => setCropping({ device: on })}>
                        <CropIcon size={16} /> Crop
                      </button>
                      <button
                        type="button"
                        id={on === 'desktop' ? 'edit-cover' : undefined}
                        className="btn btn-sm"
                        aria-label={`Change the ${on} cover photo`}
                        onClick={() => setPicking({ for: 'cover', device: on })}
                      >
                        <ImagePlus size={16} /> {on === 'phone' && !phoneCover ? 'Use another' : 'Change'}
                      </button>
                    </div>
                    {on === 'phone' && phoneCover && desktopCover && (
                      <button type="button" className="btn btn-sm btn-ghost editor-start" onClick={() => change({ phone_cover_photo_id: null, phone_cover_crop: NO_CROP })}>
                        Use desktop photo
                      </button>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <button type="button" id="edit-cover" className="btn btn-sm editor-start" onClick={() => setPicking({ for: 'cover', device: 'desktop' })}>
                <ImagePlus size={16} /> Choose photo
              </button>
            )}
            {anyCover && (
              <button
                type="button"
                className="btn btn-sm btn-ghost editor-start"
                onClick={() => change({ cover_photo_id: null, cover_crop: NO_CROP, phone_cover_photo_id: null, phone_cover_crop: NO_CROP })}
              >
                Remove cover
              </button>
            )}
            <span className="hint">Everyone with the link sees it, without a selfie.</span>
          </div>
          <Field label="Heading" htmlFor="edit-heading">
            <input id="edit-heading" className="input" maxLength={160} placeholder={event.name} value={design.heading ?? ''} onChange={(e) => change({ heading: e.target.value })} />
          </Field>
          <Field label="Message" htmlFor="edit-message">
            <textarea id="edit-message" className="textarea" maxLength={300} placeholder={DEFAULT_MESSAGE} value={design.message ?? ''} onChange={(e) => change({ message: e.target.value })} />
          </Field>
          <div>
            <Toggle label="Event date" on={design.show_date} onChange={(show_date) => change({ show_date })} />
            <Toggle label="Number of photos" on={design.show_count} onChange={(show_count) => change({ show_count })} />
            <Toggle
              id="edit-owner"
              label={studio ? 'Booking buttons and contact details' : `Your name, as “Shared by ${event.branding.studio_name}”`}
              on={design.show_owner}
              onChange={(show_owner) => change({ show_owner })}
            />
          </div>
        </section>

        <section className="stack">
          <h2>Sections</h2>
          {design.sections.length === 0 && <p className="muted">Add a note, a schedule or a few photos below the welcome.</p>}
          {design.sections.map((s, i) => (
            <div className="card stack editor-section" key={s.id} onFocus={() => setShow(`section:${s.id}`)}>
              <div className="spread">
                <h3>{s.kind === 'note' ? 'Note' : s.kind === 'details' ? 'Schedule' : 'Photos'}</h3>
                <div className="row editor-section-tools">
                  <button type="button" className="icon-btn" aria-label="Move up" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                    <ArrowUp size={16} />
                  </button>
                  <button type="button" className="icon-btn" aria-label="Move down" title="Move down" disabled={i === design.sections.length - 1} onClick={() => move(i, 1)}>
                    <ArrowDown size={16} />
                  </button>
                  <button type="button" className="icon-btn" aria-label="Remove section" title="Remove section" onClick={() => change({ sections: design.sections.filter((x) => x.id !== s.id) })}>
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
              <Field label="Title" htmlFor={`edit-section:${s.id}`}>
                <input id={`edit-section:${s.id}`} className="input" maxLength={120} value={s.title} onChange={(e) => changeSection(s.id, { title: e.target.value })} />
              </Field>
              {s.kind === 'note' && (
                <Field label="Text" htmlFor={`text-${s.id}`}>
                  <textarea id={`text-${s.id}`} className="textarea" maxLength={2000} value={s.text} onChange={(e) => changeSection(s.id, { text: e.target.value })} />
                </Field>
              )}
              {s.kind === 'details' && <Rows rows={s.rows} onChange={(rows) => changeSection(s.id, { rows })} />}
              {s.kind === 'photos' && (
                <>
                  {s.photo_ids.length > 0 && (
                    <div className="editor-strip">
                      {s.photo_ids.map((id) => (thumbs[id] ? <img key={id} src={thumbs[id]} alt="" /> : null))}
                    </div>
                  )}
                  <button type="button" className="btn btn-sm" onClick={() => setPicking({ for: 'section', id: s.id })}>
                    <Images size={16} /> {s.photo_ids.length ? 'Change photos' : 'Choose photos'}
                  </button>
                </>
              )}
            </div>
          ))}
          {design.sections.length < MAX_SECTIONS && (
            <div className="row">
              <button type="button" className="btn btn-sm" onClick={() => add('note')}>
                <Type size={16} /> Add note
              </button>
              <button type="button" className="btn btn-sm" onClick={() => add('details')}>
                <ListPlus size={16} /> Add schedule
              </button>
              <button type="button" className="btn btn-sm" onClick={() => add('photos')}>
                <Images size={16} /> Add photos
              </button>
            </div>
          )}
        </section>
      </div>

      <Preview event={preview} device={device} show={show} onEdit={openField} />

      {picking && (
        <PhotoPicker
          bucketId={bucketId}
          max={picking.for === 'cover' ? 1 : MAX_STRIP_PHOTOS}
          chosen={pickingSection?.kind === 'photos' ? pickingSection.photo_ids : []}
          onClose={() => setPicking(null)}
          onPick={(photos, ids) => {
            if (picking.for === 'cover') return pickCover(photos[0], picking.device)
            setThumbs((t) => ({ ...t, ...Object.fromEntries(photos.map((p) => [p.id, p.thumb_url!])) }))
            changeSection(picking.id, { photo_ids: ids })
            setPicking(null)
          }}
        />
      )}
      {cropping && cropSrc && (
        <CropDialog
          src={cropSrc}
          template={design.template}
          device={cropping.device}
          start={cropping.photo ? NO_CROP : cropping.device === 'phone' ? design.phone_cover_crop : design.cover_crop}
          onClose={closeCrop}
          onApply={applyCrop}
        />
      )}
      {leaving && (
        <Modal title="Leave without saving?" description="Your changes to this page will be lost." onClose={() => setLeaving(false)}>
          <div className="modal-actions">
            <button className="btn btn-ghost" onClick={() => setLeaving(false)}>
              Keep editing
            </button>
            <button className="btn btn-danger" onClick={() => navigate(back)}>
              Leave
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

/** The real guest page in a frame of its own, so its phone and desktop layouts apply. */
function Preview({ event, device, show, onEdit }: { event: GuestEvent; device: Device; show: EditTarget | null; onEdit: (t: EditTarget) => void }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [size, setSize] = useState({ width: 0, height: 0 })

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow) return
      if (e.data?.type === MSG_READY) setReady(true)
      if (e.data?.type === MSG_EDIT) onEdit(e.data.target)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [onEdit])

  useEffect(() => {
    if (ready) frame.current?.contentWindow?.postMessage({ type: MSG_EVENT, event, show }, window.location.origin)
  }, [ready, event, show])

  useLayoutEffect(() => {
    const el = stage.current!
    const watch = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  // The desktop page is drawn at its real width and scaled down to fit.
  const width = device === 'desktop' ? DESKTOP_WIDTH : Math.min(PHONE_WIDTH, size.width)
  const scale = size.width ? Math.min(1, size.width / width) : 1
  return (
    <div className="editor-preview">
      <div className="editor-stage" ref={stage}>
        <div className="editor-frame" style={{ width: width * scale, height: size.height }}>
          <iframe ref={frame} src={PREVIEW_PATH} title="Guest page preview" style={{ width, height: size.height / scale, transform: `scale(${scale})` }} />
        </div>
      </div>
    </div>
  )
}

function Toggle({ id, label, on, onChange }: { id?: string; label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="editor-toggle">
      <input id={id} type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

function ColorField({ design, brand, onChange }: { design: Design; brand: string | null; onChange: (c: string | null) => void }) {
  const [own, setOwn] = useState('#000000')
  const fromBrand = design.template === 'classic' && brand !== null
  // The template's color lives in the stylesheet; its card above already wears it.
  useEffect(() => {
    const card = document.querySelector(`.tpl-thumb[data-template="${design.template}"]`)
    if (card) setOwn(getComputedStyle(card).getPropertyValue('--accent').trim())
  }, [design.template])
  const standard = fromBrand ? brand : own
  return (
    <div className="field">
      <label htmlFor="edit-color">Button color</label>
      <div className="row">
        <input id="edit-color" type="color" className="color-input" value={design.accent ?? standard} onChange={(e) => onChange(e.target.value)} />
        {design.accent ? (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(null)}>
            {fromBrand ? 'Use brand color' : 'Use template color'}
          </button>
        ) : (
          <span className="subtle">{fromBrand ? 'Your brand color' : 'The template’s own color'}</span>
        )}
      </div>
    </div>
  )
}

type Row = { label: string; text: string }

function Rows({ rows, onChange }: { rows: Row[]; onChange: (rows: Row[]) => void }) {
  const edit = (i: number, patch: Partial<Row>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  return (
    <div className="stack-sm">
      {rows.map((r, i) => (
        <div className="editor-row" key={i}>
          <input className="input" aria-label={`Row ${i + 1}: what`} placeholder="Reception" maxLength={80} value={r.label} onChange={(e) => edit(i, { label: e.target.value })} />
          <input className="input" aria-label={`Row ${i + 1}: when and where`} placeholder="7 pm, Grand Hall" maxLength={200} value={r.text} onChange={(e) => edit(i, { text: e.target.value })} />
          <button type="button" className="icon-btn" aria-label={`Remove row ${i + 1}`} title="Remove row" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      {rows.length < MAX_ROWS && (
        <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => onChange([...rows, { label: '', text: '' }])}>
          <Plus size={16} /> Add row
        </button>
      )}
    </div>
  )
}

const PICKER_PAGE = 60

/** Pick from the event's own photos. With max 1, a tap picks straight away. */
function PhotoPicker({
  bucketId,
  max,
  chosen,
  onClose,
  onPick,
}: {
  bucketId: number
  max: number
  chosen: number[]
  onClose: () => void
  onPick: (photos: PhotoItem[], ids: number[]) => void
}) {
  const [photos, setPhotos] = useState<PhotoItem[] | null>(null)
  const [total, setTotal] = useState(0)
  const [loaded, setLoaded] = useState(0)
  const [ids, setIds] = useState(chosen)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    (offset: number) =>
      api<{ items: PhotoItem[]; total: number }>(`/api/me/buckets/${bucketId}/photos?offset=${offset}&limit=${PICKER_PAGE}`)
        .then((r) => {
          setPhotos((p) => [...(offset ? (p ?? []) : []), ...r.items.filter((x) => x.status === 'ready' && x.thumb_url)])
          setLoaded(offset + r.items.length)
          setTotal(r.total)
        })
        .catch((e) => setError(errorText(e))),
    [bucketId],
  )
  useEffect(() => {
    load(0)
  }, [load])

  const pick = (p: PhotoItem) => {
    if (max === 1) onPick([p], [p.id])
    else setIds((now) => (now.includes(p.id) ? now.filter((x) => x !== p.id) : now.length < max ? [...now, p.id] : now))
  }

  return (
    <Modal
      title={max === 1 ? 'Choose a cover photo' : 'Choose photos'}
      description={max === 1 ? undefined : `Up to ${max}. Everyone with the link sees them, without a selfie.`}
      onClose={onClose}
    >
      <div className="stack">
        <ErrorNote error={error} />
        {photos === null ? (
          !error && <Skeleton height={240} />
        ) : photos.length === 0 && loaded >= total ? (
          <Empty icon={<Images size={22} />} title="No photos ready yet">
            Upload photos to this event first.
          </Empty>
        ) : (
          <div className="thumb-grid">
            {photos.map((p) => (
              <button key={p.id} type="button" className="thumb thumb-selectable" aria-label={`Choose ${p.filename}`} aria-pressed={ids.includes(p.id)} onClick={() => pick(p)}>
                <img src={p.thumb_url!} alt="" loading="lazy" />
                {max > 1 && (
                  <span className="thumb-check" aria-hidden>
                    {ids.includes(p.id) && <Check size={14} strokeWidth={3} />}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        {photos && loaded < total && (
          <button type="button" className="btn" onClick={() => load(loaded)}>
            Show more
          </button>
        )}
        {max > 1 && photos && (
          <div className="modal-actions editor-picker-actions">
            <span className="subtle tabular">
              {ids.length} of {max} chosen
            </span>
            <button type="button" className="btn btn-primary" onClick={() => onPick(photos.filter((p) => ids.includes(p.id)), ids)}>
              Use photos
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}
