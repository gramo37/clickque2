import { Clock, Images, Plus } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Empty, ErrorNote, Field, Modal, Skeleton } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import { formatBytes, formatDate, plural } from '../../lib/format'
import { PLAN_NAMES, UNLIMITED_BUCKETS } from '../../lib/plans'
import type { Bucket, Profile } from '../../lib/types'

export default function Buckets() {
  const [buckets, setBuckets] = useState<Bucket[] | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    api<Bucket[]>('/api/me/buckets').then(setBuckets).catch((e) => setError(errorText(e)))
    api<Profile>('/api/me/profile').then(setProfile).catch(() => {})
  }, [])

  const atLimit = profile && buckets ? buckets.length >= profile.max_buckets || (profile.plan === 'free' && profile.trial_used) : false
  const ended = Boolean(profile?.plan_ends_at && new Date(profile.plan_ends_at) <= new Date())

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Buckets</h1>
          <p className="muted">
            One bucket per event. Upload the photos, then share the link or QR with guests.
            {profile && buckets && profile.max_buckets < UNLIMITED_BUCKETS && profile.plan !== 'free' && (
              <span className="subtle"> {buckets.length} of {profile.max_buckets} used.</span>
            )}
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)} disabled={atLimit || ended} title={ended ? 'Your plan has ended' : atLimit ? 'Bucket limit reached' : undefined}>
          <Plus size={18} /> Create bucket
        </button>
      </div>
      <ErrorNote error={error} />
      {profile && profile.max_storage_gb !== null && <PlanCard profile={profile} photos={buckets?.reduce((n, b) => n + b.photo_count, 0) ?? 0} full={atLimit || ended} />}
      {ended && (
        <div className="alert alert-warning" style={{ marginBottom: 16 }}>
          Your plan ended on {formatDate(profile?.plan_ends_at)}. We delete your photos 30 days after a plan ends. <Link to="/dashboard/plan">Renew your plan</Link> to keep them and to add events and photos.
        </div>
      )}
      {atLimit && !ended && profile?.plan !== 'free' && (
        <div className="alert alert-warning" style={{ marginBottom: 16 }}>
          You have used all {profile?.max_buckets} buckets on your plan. Delete an old one or <Link to="/dashboard/plan">choose another plan</Link>.
        </div>
      )}

      {buckets === null ? (
        <div className="bucket-grid">
          {[0, 1, 2].map((i) => (
            <div className="card card-flush" key={i}>
              <Skeleton height={162} radius={0} />
              <div className="bucket-body stack-sm">
                <Skeleton height={18} width="60%" />
                <Skeleton height={14} width="40%" />
              </div>
            </div>
          ))}
        </div>
      ) : buckets.length === 0 ? (
        <div className="card">
          <Empty icon={<Images size={22} />} title="Create your first bucket">
            <p style={{ marginBottom: 16 }}>Add a bucket for an event, upload its photos and guests find theirs with a selfie.</p>
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              <Plus size={18} /> Create bucket
            </button>
          </Empty>
        </div>
      ) : (
        <div className="bucket-grid">
          {buckets.map((b) => (
            <Link to={`/dashboard/buckets/${b.id}`} className="card card-flush bucket-card" key={b.id}>
              <div className="bucket-cover">{b.cover_url ? <img src={b.cover_url} alt="" loading="lazy" /> : <Images size={28} />}</div>
              <div className="bucket-body stack-sm">
                <h3>{b.name}</h3>
                <div className="row subtle">
                  <span className="tabular">{plural(b.photo_count, 'photo')}</span>
                  {b.event_date && <span>· {formatDate(b.event_date)}</span>}
                </div>
                <div className="row">
                  {b.deletes_at && <span className="badge badge-danger">Photos deleted on {formatDate(b.deletes_at)}</span>}
                  {b.photos_deleted_at ? (
                    <span className="badge">Photos deleted</span>
                  ) : b.is_expired ? (
                    <span className="badge badge-danger">Link expired</span>
                  ) : (
                    <span className="badge">
                      <Clock size={12} /> {b.expires_at ? `Link live until ${formatDate(b.expires_at)}` : `Link lasts ${plural(b.link_days, 'day')} from first upload`}
                    </span>
                  )}
                  {b.pending_count > 0 && <span className="badge badge-warning">Processing {b.pending_count.toLocaleString()}</span>}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
      {creating && <CreateBucket onClose={() => setCreating(false)} />}
    </>
  )
}

function PlanCard({ profile, photos, full }: { profile: Profile; photos: number; full: boolean }) {
  const free = profile.plan === 'free'
  const limit = (profile.max_storage_gb ?? 0) * 1024 ** 3
  const share = Math.max(profile.storage_used_bytes / limit, free ? photos / profile.max_photos_per_bucket : 0)
  return (
    <div className="card plan-card">
      <div className="stack-sm">
        <h2>{PLAN_NAMES[profile.plan]}</h2>
        {free && (
          <p className="muted">
            {profile.trial_used
              ? 'You have used your free event. Choose a plan to deliver the next one.'
              : 'Deliver one event free. Choose a plan when you want to add another.'}
          </p>
        )}
        <div className="progress" aria-hidden>
          <div style={{ width: `${Math.min(share, 1) * 100}%` }} />
        </div>
        <p className="subtle tabular">
          {free && `${photos.toLocaleString()} of ${profile.max_photos_per_bucket.toLocaleString()} photos · `}
          {profile.storage_used_bytes ? formatBytes(profile.storage_used_bytes) : '0 GB'} of {profile.max_storage_gb} GB used
        </p>
      </div>
      <Link className={full ? 'btn btn-primary' : 'btn'} to="/dashboard/plan">
        See plans
      </Link>
    </div>
  )
}

function CreateBucket({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const b = await api<Bucket>('/api/me/buckets', { body: { name: name.trim(), event_date: date || null } })
      navigate(`/dashboard/buckets/${b.id}`)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <Modal title="Create bucket" description="Guests see this name on their gallery page." onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <ErrorNote error={error} />
        <Field label="Event name" htmlFor="bn">
          <input id="bn" className="input" required maxLength={160} placeholder="Asha and Rohan's wedding" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Event date" hint="Optional" htmlFor="bd">
          <input id="bd" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create bucket'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
