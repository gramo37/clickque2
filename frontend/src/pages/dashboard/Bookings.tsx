import { CalendarCheck, Mail, MessageCircle, Phone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Empty, ErrorNote, Skeleton, useToast } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import { formatDate, formatDateTime } from '../../lib/format'
import type { Booking } from '../../lib/types'

const waLink = (phone: string) => `https://wa.me/${phone.replace(/[^\d]/g, '')}`

export default function Bookings() {
  const [list, setList] = useState<Booking[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const toast = useToast()

  useEffect(() => {
    api<Booking[]>('/api/me/bookings').then(setList).catch((e) => setError(errorText(e)))
  }, [])

  async function toggle(b: Booking) {
    try {
      const u = await api<Booking>(`/api/me/bookings/${b.id}`, { method: 'PATCH', body: { value: !b.is_contacted } })
      setList((l) => l?.map((x) => (x.id === b.id ? { ...u, bucket_name: b.bucket_name } : x)) ?? null)
    } catch (e) {
      toast(errorText(e))
    }
  }

  const open = list?.filter((b) => !b.is_contacted).length ?? 0

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Bookings</h1>
          <p className="muted">
            Guests who asked to book you from a gallery page.
            {list && list.length > 0 && <span className="subtle"> {open} waiting for a reply.</span>}
          </p>
        </div>
      </div>
      <ErrorNote error={error} />
      <div className="card card-flush">
        {list === null ? (
          <div className="stack" style={{ padding: 20 }}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} height={72} />
            ))}
          </div>
        ) : list.length === 0 ? (
          <Empty icon={<CalendarCheck size={22} />} title="No bookings yet">
            When a guest taps Book on your gallery page, their request lands here.
          </Empty>
        ) : (
          list.map((b) => (
            <div className="list-item stack-sm" key={b.id} style={{ opacity: b.is_contacted ? 0.6 : 1 }}>
              <div className="spread">
                <div>
                  <h3>{b.name}</h3>
                  <div className="subtle">
                    {[b.event_type, b.event_date && `on ${formatDate(b.event_date)}`, b.bucket_name && `from ${b.bucket_name}`].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <span className="subtle">{formatDateTime(b.created_at)}</span>
              </div>
              {b.message && <p style={{ whiteSpace: 'pre-wrap', maxWidth: 680 }}>{b.message}</p>}
              <div className="spread">
                <div className="row">
                  {b.phone && (
                    <>
                      <a className="btn btn-sm" href={`tel:${b.phone}`}>
                        <Phone size={16} /> {b.phone}
                      </a>
                      <a className="btn btn-sm" href={waLink(b.phone)} target="_blank" rel="noreferrer">
                        <MessageCircle size={16} /> WhatsApp
                      </a>
                    </>
                  )}
                  {b.email && (
                    <a className="btn btn-sm" href={`mailto:${b.email}`}>
                      <Mail size={16} /> {b.email}
                    </a>
                  )}
                </div>
                <button className="btn btn-sm btn-ghost" onClick={() => toggle(b)}>
                  {b.is_contacted ? 'Mark as not contacted' : 'Mark as contacted'}
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </>
  )
}
