import { UploadCloud } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Empty, ErrorNote, Skeleton } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import { formatBytes, formatDateTime, formatDuration, plural } from '../../lib/format'
import type { UploadSession } from '../../lib/types'

/** A browser that never reported back this long after starting was closed or lost its connection. */
const ABANDONED_AFTER_MS = 6 * 60 * 60 * 1000

function state(u: UploadSession): { label: string; tone: '' | 'success' | 'warning' | 'danger' } {
  if (!u.upload_finished_at) {
    return Date.now() - new Date(u.started_at).getTime() > ABANDONED_AFTER_MS
      ? { label: 'Never finished', tone: 'danger' }
      : { label: 'Uploading', tone: '' }
  }
  if (u.error) return { label: 'Error', tone: 'danger' }
  if (!u.processing_finished_at) return { label: 'Processing', tone: '' }
  if (u.cancelled) return { label: 'Stopped', tone: 'warning' }
  if (u.upload_failed_count || u.processing_failed_count) return { label: 'Done with failures', tone: 'warning' }
  return { label: 'Done', tone: 'success' }
}

export default function Uploads() {
  const [list, setList] = useState<UploadSession[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api<UploadSession[]>('/api/admin/uploads').then(setList).catch((e) => setError(errorText(e)))
  }, [])

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Uploads</h1>
          <p className="muted">Every upload photographers started, how many photos arrived and how long they took.</p>
        </div>
      </div>
      <ErrorNote error={error} />
      <div className="card card-flush">
        {list === null ? (
          <div className="stack" style={{ padding: 20 }}>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} height={44} />
            ))}
          </div>
        ) : list.length === 0 ? (
          <Empty icon={<UploadCloud size={22} />} title="No uploads yet">
            Uploads appear here as soon as a photographer starts one.
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Photographer</th>
                  <th>Tried</th>
                  <th>Uploaded</th>
                  <th>Processed</th>
                  <th>Upload time</th>
                  <th>Total time</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {list.map((u) => {
                  const st = state(u)
                  const notSent = u.upload_finished_at ? u.files_total - u.uploaded_count - u.upload_failed_count : 0
                  return (
                    <tr key={u.id}>
                      <td className="subtle" style={{ whiteSpace: 'nowrap' }}>
                        {formatDateTime(u.started_at)}
                      </td>
                      <td>
                        <div style={{ fontWeight: 560 }}>{u.studio_name ?? u.photographer_email}</div>
                        <div className="subtle">{u.bucket_name}{u.bucket_id === null && ' (deleted)'}</div>
                      </td>
                      <td className="tabular" style={{ whiteSpace: 'nowrap' }}>
                        {plural(u.files_total, 'photo')}
                        <div className="subtle">{formatBytes(u.bytes_total)}</div>
                        {u.skipped_count > 0 && <div className="subtle">{u.skipped_count.toLocaleString()} skipped</div>}
                      </td>
                      <td className="tabular" style={{ whiteSpace: 'nowrap' }}>
                        {u.upload_finished_at ? `${u.uploaded_count.toLocaleString()} ok` : '…'}
                        {u.upload_failed_count > 0 && <div className="danger-text">{u.upload_failed_count.toLocaleString()} failed</div>}
                        {notSent > 0 && <div className="subtle">{notSent.toLocaleString()} not sent</div>}
                      </td>
                      <td className="tabular" style={{ whiteSpace: 'nowrap' }}>
                        {u.processed_count.toLocaleString()} ok
                        {u.processing_failed_count > 0 && (
                          <div className="danger-text">{u.processing_failed_count.toLocaleString()} failed</div>
                        )}
                      </td>
                      <td className="tabular" style={{ whiteSpace: 'nowrap' }}>{formatDuration(u.upload_seconds) || '…'}</td>
                      <td className="tabular" style={{ whiteSpace: 'nowrap' }}>{formatDuration(u.total_seconds) || '…'}</td>
                      <td>
                        <span className={`badge${st.tone ? ` badge-${st.tone}` : ''}`} title={u.error ?? undefined}>
                          {st.label}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
