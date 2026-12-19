import { Inbox, Mail, Phone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Empty, ErrorNote, Skeleton, useToast } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import type { Enquiry } from '../../lib/types'

export default function Enquiries() {
  const [list, setList] = useState<Enquiry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showHandled, setShowHandled] = useState(false)
  const toast = useToast()

  useEffect(() => {
    api<Enquiry[]>('/api/admin/enquiries').then(setList).catch((e) => setError(errorText(e)))
  }, [])

  async function toggle(e: Enquiry) {
    try {
      const updated = await api<Enquiry>(`/api/admin/enquiries/${e.id}`, { method: 'PATCH', body: { value: !e.is_handled } })
      setList((l) => l?.map((x) => (x.id === e.id ? updated : x)) ?? null)
    } catch (err) {
      toast(errorText(err))
    }
  }

  const visible = list?.filter((e) => showHandled || !e.is_handled)
  const handledCount = list?.filter((e) => e.is_handled).length ?? 0

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Enquiries</h1>
          <p className="muted">Photographers asking for a paid plan. After they pay, set their plan on the Photographers page.</p>
        </div>
        {handledCount > 0 && (
          <button className="btn" onClick={() => setShowHandled(!showHandled)}>
            {showHandled ? 'Hide handled' : `Show handled (${handledCount})`}
          </button>
        )}
      </div>
      <ErrorNote error={error} />
      <div className="card card-flush">
        {visible === undefined ? (
          <div className="stack" style={{ padding: 20 }}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} height={64} />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <Empty icon={<Inbox size={22} />} title={list?.length ? 'All caught up' : 'No enquiries yet'}>
            Plan requests from photographers appear here.
          </Empty>
        ) : (
          visible.map((e) => <EnquiryRow key={e.id} e={e} onToggle={() => toggle(e)} />)
        )}
      </div>
    </>
  )
}

function EnquiryRow({ e, onToggle }: { e: Enquiry; onToggle: () => void }) {
  return (
    <div className="list-item stack-sm" style={{ opacity: e.is_handled ? 0.6 : 1 }}>
      <div className="spread">
        <div>
          <h3>{e.name}</h3>
          {e.studio && <div className="subtle">{e.studio}</div>}
        </div>
        <span className="subtle">{formatDateTime(e.created_at)}</span>
      </div>
      {e.message && <p style={{ whiteSpace: 'pre-wrap', maxWidth: 680 }}>{e.message}</p>}
      <div className="spread">
        <div className="row">
          <a className="btn btn-sm" href={`mailto:${e.email}`}>
            <Mail size={16} /> {e.email}
          </a>
          {e.phone && (
            <a className="btn btn-sm" href={`tel:${e.phone}`}>
              <Phone size={16} /> {e.phone}
            </a>
          )}
        </div>
        <button className="btn btn-sm btn-ghost" onClick={onToggle}>
          {e.is_handled ? 'Mark as open' : 'Mark as handled'}
        </button>
      </div>
    </div>
  )
}
