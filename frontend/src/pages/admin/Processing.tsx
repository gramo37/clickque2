import { CheckCircle2, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Empty, ErrorNote, Modal, Skeleton, useToast } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import { formatDateTime, plural } from '../../lib/format'
import type { RequeueResult, UnprocessedBucket } from '../../lib/types'

type Target = { bucket: UnprocessedBucket | null; count: number }

export default function Processing() {
  const [list, setList] = useState<UnprocessedBucket[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<Target | null>(null)
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  const load = useCallback(() => {
    api<UnprocessedBucket[]>('/api/admin/processing')
      .then((rows) => {
        setList(rows)
        setError(null)
      })
      .catch((e) => setError(errorText(e)))
  }, [])
  useEffect(load, [load])

  const sum = (k: keyof Pick<UnprocessedBucket, 'uploading' | 'pending' | 'processing' | 'failed' | 'queueable'>) =>
    (list ?? []).reduce((n, b) => n + b[k], 0)
  const total = sum('uploading') + sum('pending') + sum('processing') + sum('failed')

  async function run(target: Target) {
    setBusy(true)
    try {
      const res = await api<RequeueResult>('/api/admin/processing/requeue', {
        body: { bucket_id: target.bucket?.bucket_id ?? null },
      })
      const extra = res.missing_file ? `, ${plural(res.missing_file, 'photo')} never uploaded` : ''
      toast(`Queued ${plural(res.queued, 'photo')}${extra}`)
      setConfirm(null)
      load()
    } catch (e) {
      toast(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Processing</h1>
          <p className="muted">Photos that are not ready yet. Queue them again after an outage or a failed run.</p>
        </div>
        <div className="row">
          <button className="btn" onClick={load} aria-label="Refresh">
            <RefreshCw size={18} /> Refresh
          </button>
          <button
            className="btn btn-primary"
            disabled={!list || sum('queueable') === 0}
            onClick={() => setConfirm({ bucket: null, count: sum('queueable') })}
          >
            Queue all photos
          </button>
        </div>
      </div>

      <div className="stats">
        {(
          [
            ['Not ready', list ? total : null],
            ['Can be queued', list ? sum('queueable') : null],
            ['Failed', list ? sum('failed') : null],
            ['Not uploaded yet', list ? sum('uploading') : null],
          ] as const
        ).map(([label, value]) => (
          <div className="card stat" key={label}>
            <div className="value">{value == null ? <Skeleton height={30} width={60} /> : value.toLocaleString()}</div>
            <div className="label">{label}</div>
          </div>
        ))}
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
          <Empty icon={<CheckCircle2 size={22} />} title="Every photo is processed">
            Photos show up here while they wait for processing, or when processing fails.
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Waiting</th>
                  <th>Processing</th>
                  <th>Failed</th>
                  <th>Not uploaded</th>
                  <th>Oldest</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {list.map((b) => (
                  <tr key={b.bucket_id}>
                    <td>
                      <div style={{ fontWeight: 560 }}>{b.bucket_name}</div>
                      <div className="subtle">{b.studio_name ?? b.photographer_email}</div>
                    </td>
                    <td className="tabular">{b.pending.toLocaleString()}</td>
                    <td className="tabular">{b.processing.toLocaleString()}</td>
                    <td className={`tabular${b.failed ? ' danger-text' : ''}`}>{b.failed.toLocaleString()}</td>
                    <td className="tabular subtle">{b.uploading.toLocaleString()}</td>
                    <td className="subtle" style={{ whiteSpace: 'nowrap' }}>
                      {formatDateTime(b.oldest_at)}
                    </td>
                    <td>
                      <div className="row" style={{ flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
                        <button
                          className="btn"
                          disabled={b.queueable === 0}
                          title={b.queueable === 0 ? 'Everything here was touched in the last 15 minutes' : undefined}
                          onClick={() => setConfirm({ bucket: b, count: b.queueable })}
                        >
                          Queue {b.queueable.toLocaleString()}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {confirm && (
        <Modal
          title={confirm.bucket ? `Queue photos in ${confirm.bucket.bucket_name}?` : 'Queue all unprocessed photos?'}
          description="Photos uploaded or processed in the last 15 minutes are left alone. Photos whose file never reached storage are skipped."
          onClose={() => !busy && setConfirm(null)}
        >
          <p>
            Up to {plural(confirm.count, 'photo')} will be sent to the processing queue. Each one runs the face engine
            again.
          </p>
          <div className="modal-actions">
            <button className="btn btn-ghost" disabled={busy} onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy} onClick={() => run(confirm)}>
              {busy ? 'Queuing…' : 'Queue photos'}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
