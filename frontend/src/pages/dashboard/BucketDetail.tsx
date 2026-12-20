import { ArrowLeft, Check, Copy, Download, ExternalLink, ImagePlus, Images, LayoutTemplate, Pencil, RotateCcw, Trash2, Upload } from 'lucide-react'
import QRCode from 'qrcode'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { copyText, Empty, ErrorNote, Field, Modal, Skeleton, useToast } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import { formatBytes, formatDate, plural } from '../../lib/format'
import type { Bucket, PhotoItem, Profile } from '../../lib/types'
import { ACCEPTED, contentTypeFor, filesFromDrop, startUpload, type UploadHandle, type UploadProgress } from '../../lib/uploader'

const PAGE = 60

export default function BucketDetail() {
  const { id } = useParams()
  const bucketId = Number(id)
  const navigate = useNavigate()
  const toast = useToast()
  const [bucket, setBucket] = useState<Bucket | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [photos, setPhotos] = useState<PhotoItem[] | null>(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(() => new Set())
  const [confirmBulk, setConfirmBulk] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [uploading, setUploading] = useState(false)

  const loadBucket = useCallback(
    () =>
      api<Bucket>(`/api/me/buckets/${bucketId}`)
        .then(setBucket)
        .catch((e) => setError(errorText(e))),
    [bucketId],
  )
  const loadPhotos = useCallback(
    (count = PAGE) =>
      api<{ items: PhotoItem[]; total: number }>(`/api/me/buckets/${bucketId}/photos?limit=${count}`).then((r) => {
        // Each refresh signs fresh thumbnail links. Keep the ones already shown so the browser
        // does not download every thumbnail again while an upload is running.
        setPhotos((prev) => {
          const known = new Map(prev?.map((p) => [p.id, p.thumb_url]))
          return r.items.map((p) => (p.thumb_url && known.get(p.id) ? { ...p, thumb_url: known.get(p.id)! } : p))
        })
        setTotal(r.total)
      }),
    [bucketId],
  )

  useEffect(() => {
    loadBucket()
    loadPhotos()
    api<Profile>('/api/me/profile').then(setProfile).catch(() => {})
  }, [loadBucket, loadPhotos])

  // While photos are uploading or being processed, refresh counts and the first page of thumbnails.
  const shown = photos?.length ?? PAGE
  useEffect(() => {
    if (!bucket || (bucket.pending_count === 0 && !uploading)) return
    const t = window.setInterval(() => {
      loadBucket()
      loadPhotos(Math.max(shown, PAGE))
    }, 4000)
    return () => window.clearInterval(t)
  }, [bucket, uploading, shown, loadBucket, loadPhotos])

  async function loadMore() {
    const r = await api<{ items: PhotoItem[]; total: number }>(`/api/me/buckets/${bucketId}/photos?offset=${photos?.length ?? 0}&limit=${PAGE}`)
    setPhotos((p) => [...(p ?? []), ...r.items])
    setTotal(r.total)
  }

  async function removePhoto(p: PhotoItem) {
    try {
      await api(`/api/me/photos/${p.id}`, { method: 'DELETE' })
      setPhotos((list) => list?.filter((x) => x.id !== p.id) ?? null)
      setTotal((t) => t - 1)
      loadBucket()
    } catch (e) {
      toast(errorText(e))
    }
  }

  function toggleSelected(id: number) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function stopSelecting() {
    setSelecting(false)
    setSelected(new Set())
  }

  async function deleteSelected() {
    const ids = [...selected]
    setBulkBusy(true)
    try {
      let deleted = 0
      for (let i = 0; i < ids.length; i += 500) {
        const r = await api<{ deleted: number }>(`/api/me/buckets/${bucketId}/photos/delete`, {
          method: 'POST',
          body: { photo_ids: ids.slice(i, i + 500) },
        })
        deleted += r.deleted
      }
      toast(`${plural(deleted, 'photo')} deleted`)
      setConfirmBulk(false)
      stopSelecting()
      loadBucket()
      loadPhotos(Math.max(shown - deleted, PAGE))
    } catch (e) {
      toast(errorText(e))
    } finally {
      setBulkBusy(false)
    }
  }

  async function retryFailed() {
    try {
      await api(`/api/me/buckets/${bucketId}/retry-failed`, { method: 'POST' })
      loadBucket()
      loadPhotos(Math.max(shown, PAGE))
    } catch (e) {
      toast(errorText(e))
    }
  }

  if (error && !bucket) {
    return (
      <>
        <Link to="/dashboard" className="back-link">
          <ArrowLeft size={16} /> Buckets
        </Link>
        <ErrorNote error={error} />
      </>
    )
  }

  const trial = profile?.plan === 'free'
  const room = bucket && profile ? profile.max_photos_per_bucket - bucket.photo_count : null

  return (
    <>
      <Link to="/dashboard" className="back-link">
        <ArrowLeft size={16} /> Buckets
      </Link>
      <div className="page-head">
        <div>
          {bucket ? <h1>{bucket.name}</h1> : <Skeleton height={30} width={260} />}
          {bucket && (
            <p className="muted tabular">
              {plural(bucket.photo_count, 'photo')}
              {bucket.event_date && ` · ${formatDate(bucket.event_date)}`}
              {profile && ` · room for ${Math.max(room ?? 0, 0).toLocaleString()} more`}
            </p>
          )}
        </div>
        {bucket && (
          <div className="row">
            <Link className="btn" to={`/dashboard/buckets/${bucket.id}/design`}>
              <LayoutTemplate size={16} /> Design guest page
            </Link>
            <button className="btn" onClick={() => setEditing(true)}>
              <Pencil size={16} /> Edit
            </button>
            <button className="btn btn-danger" onClick={() => setDeleting(true)}>
              <Trash2 size={16} /> Delete
            </button>
          </div>
        )}
      </div>

      <div className="detail-layout">
        <div className="stack">
          <Uploader
            bucketId={bucketId}
            room={room}
            readyCount={bucket?.ready_count ?? null}
            pendingCount={bucket?.pending_count ?? 0}
            onRunningChange={setUploading}
            onBatchDone={() => {
              loadBucket()
              loadPhotos(Math.max(shown, PAGE))
            }}
          />

          {/* During an upload, face progress is shown in the upload card against the whole upload. */}
          {bucket && ((bucket.pending_count > 0 && !uploading) || bucket.failed_count > 0) && (
            <div className="card stack-sm">
              {bucket.pending_count > 0 && !uploading && (
                <>
                  <div className="spread">
                    <h3>Finding faces</h3>
                    <span className="subtle tabular">
                      {bucket.ready_count.toLocaleString()} of {(bucket.ready_count + bucket.pending_count).toLocaleString()} ready
                    </span>
                  </div>
                  <div className="progress" aria-hidden>
                    <div style={{ width: `${(bucket.ready_count / Math.max(1, bucket.ready_count + bucket.pending_count)) * 100}%` }} />
                  </div>
                  <p className="subtle">Guests can already find photos that are ready. This page updates on its own.</p>
                </>
              )}
              {bucket.failed_count > 0 && (
                <div className="spread">
                  <span className="badge badge-danger">{plural(bucket.failed_count, 'photo')} could not be read</span>
                  <button className="btn btn-sm" onClick={retryFailed}>
                    <RotateCcw size={16} /> Retry
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="card stack">
            <div className="spread">
              <div className="row">
                <h2>Photos</h2>
                <span className="subtle tabular">{total.toLocaleString()}</span>
              </div>
              {photos && photos.length > 0 && !selecting && (
                <button className="btn btn-sm" onClick={() => setSelecting(true)}>
                  Select
                </button>
              )}
            </div>
            {selecting && photos && (
              <div className="select-bar spread">
                <span className="tabular">{selected.size ? `${selected.size.toLocaleString()} selected` : 'Tap photos to select them'}</span>
                <div className="row">
                  {selected.size < photos.length ? (
                    <button className="btn btn-sm btn-ghost" onClick={() => setSelected(new Set(photos.map((p) => p.id)))}>
                      Select all shown
                    </button>
                  ) : (
                    <button className="btn btn-sm btn-ghost" onClick={() => setSelected(new Set())}>
                      Clear
                    </button>
                  )}
                  <button className="btn btn-sm btn-ghost" onClick={stopSelecting}>
                    Cancel
                  </button>
                  <button className="btn btn-sm btn-danger" disabled={selected.size === 0} onClick={() => setConfirmBulk(true)}>
                    <Trash2 size={16} /> Delete
                  </button>
                </div>
              </div>
            )}
            {photos === null ? (
              <div className="thumb-grid">
                {Array.from({ length: 12 }, (_, i) => (
                  <div className="thumb skeleton" key={i} />
                ))}
              </div>
            ) : photos.length === 0 ? (
              <Empty icon={<Images size={22} />} title="No photos yet">
                Upload the event photos above.
              </Empty>
            ) : (
              <>
                <div className="thumb-grid">
                  {photos.map((p) => (
                    <Thumb
                      key={p.id}
                      p={p}
                      onDelete={() => removePhoto(p)}
                      selecting={selecting}
                      selected={selected.has(p.id)}
                      onToggle={() => toggleSelected(p.id)}
                    />
                  ))}
                </div>
                {photos.length < total && (
                  <button className="btn" onClick={loadMore}>
                    Show more
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <aside className="detail-side">{bucket && <SharePanel bucket={bucket} studio={profile?.account_type === 'studio' ? profile.studio_name : undefined} />}</aside>
      </div>

      {editing && bucket && <EditBucket bucket={bucket} onClose={() => setEditing(false)} onSaved={(b) => (setBucket(b), setEditing(false))} />}
      {confirmBulk && (
        <Modal
          title={`Delete ${plural(selected.size, 'photo')}?`}
          description="Guests will no longer find these photos. This cannot be undone."
          onClose={() => !bulkBusy && setConfirmBulk(false)}
        >
          <div className="modal-actions">
            <button className="btn btn-ghost" disabled={bulkBusy} onClick={() => setConfirmBulk(false)}>
              Cancel
            </button>
            <button className="btn btn-danger" disabled={bulkBusy} onClick={deleteSelected}>
              {bulkBusy ? 'Deleting…' : `Delete ${plural(selected.size, 'photo')}`}
            </button>
          </div>
        </Modal>
      )}
      {deleting && bucket && (
        <Modal
          title="Delete this bucket?"
          description={`${bucket.name} and its ${plural(bucket.photo_count, 'photo')} will be deleted, and the guest link will stop working. This cannot be undone.${
            trial && bucket.photo_count > 0 ? ' This is your free event: after deleting it, you need a plan to add another.' : ''
          }`}
          onClose={() => setDeleting(false)}
        >
          <div className="modal-actions">
            <button className="btn btn-ghost" onClick={() => setDeleting(false)}>
              Cancel
            </button>
            <button
              className="btn btn-danger"
              onClick={async () => {
                try {
                  await api(`/api/me/buckets/${bucket.id}`, { method: 'DELETE' })
                  toast('Bucket deleted')
                  navigate('/dashboard')
                } catch (e) {
                  toast(errorText(e))
                }
              }}
            >
              Delete bucket
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

function Thumb({
  p,
  onDelete,
  selecting,
  selected,
  onToggle,
}: {
  p: PhotoItem
  onDelete: () => void
  selecting: boolean
  selected: boolean
  onToggle: () => void
}) {
  const title = p.error ?? `${p.filename} · ${plural(p.face_count, 'face')}`
  if (selecting) {
    return (
      <button type="button" className="thumb thumb-selectable" title={title} aria-pressed={selected} aria-label={`Select ${p.filename}`} onClick={onToggle}>
        {p.thumb_url ? (
          <img src={p.thumb_url} alt="" loading="lazy" />
        ) : (
          <div className="thumb-placeholder">{p.status === 'failed' ? 'Could not read' : 'Processing'}</div>
        )}
        <span className="thumb-check" aria-hidden>
          {selected && <Check size={14} strokeWidth={3} />}
        </span>
      </button>
    )
  }
  return (
    <div className="thumb" title={title}>
      {p.thumb_url ? (
        <img src={p.thumb_url} alt={p.filename} loading="lazy" />
      ) : (
        <div className="thumb-placeholder">{p.status === 'failed' ? 'Could not read' : 'Processing'}</div>
      )}
      <div className="thumb-status">
        {p.status === 'failed' ? (
          <button className="badge badge-danger" style={{ border: 0, cursor: 'pointer' }} onClick={onDelete} aria-label={`Remove ${p.filename}`}>
            Remove
          </button>
        ) : null}
      </div>
    </div>
  )
}

function Uploader({
  bucketId,
  room,
  readyCount,
  pendingCount,
  onRunningChange,
  onBatchDone,
}: {
  bucketId: number
  room: number | null
  readyCount: number | null
  pendingCount: number
  onRunningChange: (running: boolean) => void
  onBatchDone: () => void
}) {
  const [over, setOver] = useState(false)
  const [progress, setProgress] = useState<UploadProgress | null>(null)
  const [running, setRunning] = useState(false)
  const [reading, setReading] = useState(false)
  const [fileCount, setFileCount] = useState(0)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const handle = useRef<UploadHandle | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  // Photos the bucket would have ready without this upload: what was ready or still processing when it began.
  const [readyBaseline, setReadyBaseline] = useState(0)

  useEffect(() => onRunningChange(running), [running, onRunningChange])

  useEffect(() => {
    if (!running) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [running])

  useEffect(() => () => handle.current?.cancel(), [])

  async function begin(all: File[]) {
    setError(null)
    setNote(null)
    const files = all.filter((f) => contentTypeFor(f))
    const skipped = all.length - files.length
    if (!files.length) {
      setError(all.length ? 'None of those files are JPG, PNG or WebP photos.' : 'No files selected.')
      return
    }
    if (room !== null && files.length > room) {
      setError(`This bucket has room for ${room.toLocaleString()} more photos, and you selected ${files.length.toLocaleString()}.`)
      return
    }
    if (skipped) setNote(`Skipped ${plural(skipped, 'file')} that are not JPG, PNG or WebP.`)
    setReadyBaseline((readyCount ?? 0) + pendingCount)
    setFileCount(files.length)
    setRunning(true)
    let lastDone = 0
    handle.current = startUpload(bucketId, files, (p) => {
      setProgress(p)
      // Refresh the bucket after each confirmed batch of ~50.
      if (p.done - lastDone >= 50) {
        lastDone = p.done
        onBatchDone()
      }
    }, skipped)
    try {
      const final = await handle.current.promise
      setNote(
        final.failed
          ? `Uploaded ${plural(final.done, 'photo')}. ${plural(final.failed, 'photo')} failed; try those again.`
          : `Uploaded ${plural(final.done, 'photo')}.`,
      )
    } catch (e) {
      if ((e as Error).name === 'AbortError') setNote('Upload stopped. Photos that finished are saved.')
      else setError(errorText(e))
    } finally {
      setRunning(false)
      setProgress(null)
      handle.current = null
      onBatchDone()
    }
  }

  // Counts, not bytes, so both bars only move forward. Ready can never pass what has arrived.
  const total = Math.max(1, progress?.total ?? fileCount)
  const uploaded = progress?.done ?? 0
  // Until the first photo lands (session, upload links, first bytes) the counts would sit at 0, so show what is happening instead.
  // Sent data is shown in MB, not %: the first photos are under 1% of a large upload, and 0% looks frozen.
  const sent = progress ? `${formatBytes(Math.max(0, progress.bytesDone))} of ${formatBytes(progress.bytesTotal)} sent` : ''
  const startingText = reading
    ? 'Reading the folder…'
    : !progress || progress.bytesDone === 0
      ? `Preparing ${plural(fileCount, 'photo')}…`
      : `Sending the first photos · ${sent}`
  const ready = readyCount === null ? 0 : Math.max(0, Math.min(readyCount - readyBaseline, uploaded))

  return (
    <div className="stack-sm">
      <input ref={fileInput} type="file" multiple accept={ACCEPTED.join(',')} hidden onChange={(e) => (begin(Array.from(e.target.files ?? [])), (e.target.value = ''))} />
      <input
        ref={(el) => {
          folderInput.current = el
          el?.setAttribute('webkitdirectory', '')
        }}
        type="file"
        hidden
        onChange={(e) => (begin(Array.from(e.target.files ?? [])), (e.target.value = ''))}
      />
      {running || reading ? (
        <div className="card stack-sm" aria-live="polite">
          <div className="spread">
            <h3>Uploading</h3>
            {reading || uploaded === 0 ? (
              <span className="subtle tabular">{startingText}</span>
            ) : (
              <span className="subtle tabular">
                {uploaded.toLocaleString()} of {total.toLocaleString()} uploaded · {ready.toLocaleString()} ready for guests
              </span>
            )}
          </div>
          <div className="progress progress-dual" aria-hidden>
            <div className="progress-uploaded" style={{ width: `${(uploaded / total) * 100}%` }} />
            <div style={{ width: `${(ready / total) * 100}%` }} />
          </div>
          <div className="spread">
            <span className="subtle tabular">Keep this tab open until it finishes.{uploaded > 0 && ` ${sent}.`}</span>
            <button className="btn btn-sm btn-ghost" disabled={reading} onClick={() => handle.current?.cancel()}>
              Stop
            </button>
          </div>
        </div>
      ) : (
        <div
          className={`dropzone${over ? ' over' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => fileInput.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), fileInput.current?.click())}
          onDragOver={(e) => (e.preventDefault(), setOver(true))}
          onDragLeave={() => setOver(false)}
          onDrop={async (e) => {
            e.preventDefault()
            setOver(false)
            setReading(true)
            let dropped: File[] = []
            try {
              dropped = await filesFromDrop(e.dataTransfer)
            } finally {
              setReading(false)
            }
            begin(dropped)
          }}
        >
          <div className="dropzone-icon">
            <Upload size={22} />
          </div>
          <h3>Drop photos or a folder here</h3>
          <p className="muted" style={{ marginTop: 4 }}>
            JPG, PNG or WebP, up to 80 MB each.
          </p>
          <div className="row" style={{ justifyContent: 'center', marginTop: 16 }}>
            <button className="btn btn-primary" onClick={(e) => (e.stopPropagation(), fileInput.current?.click())}>
              <ImagePlus size={18} /> Choose photos
            </button>
            <button className="btn" onClick={(e) => (e.stopPropagation(), folderInput.current?.click())}>
              Choose folder
            </button>
          </div>
        </div>
      )}
      <ErrorNote error={error} />
      {note && <div className="alert alert-success">{note}</div>}
    </div>
  )
}

function SharePanel({ bucket, studio }: { bucket: Bucket; studio?: string }) {
  const toast = useToast()
  const [qr, setQr] = useState<string | null>(null)

  useEffect(() => {
    const css = getComputedStyle(document.documentElement)
    QRCode.toDataURL(bucket.share_url, {
      width: 1024,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: css.getPropertyValue('--qr-fg').trim(), light: css.getPropertyValue('--qr-bg').trim() },
    }).then(setQr)
  }, [bucket.share_url])

  const fileName = `${(studio ? `${studio}-` : '') + bucket.name}`.replace(/[^\w-]+/g, '-').toLowerCase()

  return (
    <div className="card stack">
      <div className="stack-sm">
        <h2>Share with guests</h2>
        <p className="muted">Guests open this link, take a selfie and get their photos.</p>
      </div>
      {bucket.deletes_at && (
        <div className="alert alert-warning">
          Your plan has ended, so we will delete these photos on {formatDate(bucket.deletes_at)}. <Link to="/dashboard/plan">Choose Solo or Studio</Link> before then to keep them.
        </div>
      )}
      {bucket.photos_deleted_at ? (
        <div className="alert alert-error">We deleted these photos on {formatDate(bucket.photos_deleted_at)}, because the plan ended.</div>
      ) : bucket.is_expired ? (
        <div className="alert alert-error">This link expired on {formatDate(bucket.expires_at)}. Contact ClickQue to extend it.</div>
      ) : (
        <div className="subtle">{bucket.expires_at ? `Link works until ${formatDate(bucket.expires_at)}` : `Link works for ${plural(bucket.link_days, 'day')} from your first upload`}</div>
      )}
      <div className="qr-box">{qr ? <img src={qr} alt={`QR code for ${bucket.name}`} /> : <Skeleton height={200} width={200} />}</div>
      <div className="copy-field">
        <input className="input" readOnly value={bucket.share_url} aria-label="Guest link" onFocus={(e) => e.target.select()} />
        <button
          className="btn"
          aria-label="Copy link"
          onClick={async () => toast((await copyText(bucket.share_url)) ? 'Link copied' : 'Could not copy. Select the link instead.')}
        >
          <Copy size={16} />
        </button>
      </div>
      <div className="row">
        {qr && (
          <a className="btn" href={qr} download={`${fileName}-qr.png`} style={{ flex: 1 }}>
            <Download size={16} /> Download QR
          </a>
        )}
        <a className="btn" href={bucket.share_url} target="_blank" rel="noreferrer" style={{ flex: 1 }}>
          <ExternalLink size={16} /> Open
        </a>
      </div>
    </div>
  )
}

function EditBucket({ bucket, onClose, onSaved }: { bucket: Bucket; onClose: () => void; onSaved: (b: Bucket) => void }) {
  const [name, setName] = useState(bucket.name)
  const [date, setDate] = useState(bucket.event_date ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      onSaved(await api<Bucket>(`/api/me/buckets/${bucket.id}`, { method: 'PATCH', body: { name: name.trim(), event_date: date || null } }))
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <Modal title="Edit bucket" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <ErrorNote error={error} />
        <Field label="Event name" htmlFor="en">
          <input id="en" className="input" required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Event date" htmlFor="ed">
          <input id="ed" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            Save changes
          </button>
        </div>
      </form>
    </Modal>
  )
}
