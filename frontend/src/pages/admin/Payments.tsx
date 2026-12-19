import { CreditCard, RefreshCw, Webhook } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Empty, ErrorNote, Skeleton } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import { formatDateTime, formatMoney, plural } from '../../lib/format'
import { PLAN_NAMES, type Billing } from '../../lib/plans'
import type { AdminPayment, AdminPayments, WebhookStatus } from '../../lib/types'

const PERIOD: Record<Billing, string> = { once: '', monthly: ', 1 month', yearly: ', 1 year' }
const CHECKOUT_HOURS = 24 // a Dodo checkout page stops working after this

const WEBHOOK: Record<WebhookStatus, { label: string; badge: string }> = {
  processed: { label: 'Processed', badge: 'badge badge-success' },
  ignored: { label: 'Not used', badge: 'badge' },
  failed: { label: 'Failed', badge: 'badge badge-danger' },
  refused: { label: 'Refused', badge: 'badge badge-danger' },
}

function paymentState(p: AdminPayment, now: number) {
  if (p.status === 'paid') return { label: 'Paid', badge: 'badge badge-success', text: '' }
  if (p.status === 'refunded') return { label: 'Refunded', badge: 'badge', text: '' }
  if (p.status === 'failed') return { label: 'Failed', badge: 'badge badge-danger', text: p.error ?? '' }
  const open = now - new Date(p.created_at).getTime() < CHECKOUT_HOURS * 3600_000
  return open
    ? { label: 'Attempted', badge: 'badge badge-warning', text: 'Opened the payment page, not paid yet' }
    : { label: 'Not completed', badge: 'badge', text: 'Opened the payment page and left' }
}

export default function Payments() {
  const [data, setData] = useState<AdminPayments | null>(null)
  const [loadedAt, setLoadedAt] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api<AdminPayments>('/api/admin/payments')
      .then((d) => {
        setData(d)
        setLoadedAt(Date.now())
        setError(null)
      })
      .catch((e) => setError(errorText(e)))
  }, [])
  useEffect(load, [load])

  const loading = (
    <div className="stack" style={{ padding: 20 }}>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} height={44} />
      ))}
    </div>
  )

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Payments</h1>
          <p className="muted">Everyone who tried to buy a plan, and what Dodo told us about it.</p>
        </div>
        <button className="btn" onClick={load}>
          <RefreshCw size={18} /> Refresh
        </button>
      </div>
      <ErrorNote error={error} />
      {data && !data.webhook_ready && (
        <div className="alert alert-warning plan-note">The webhook is not set up: DODO_PAYMENTS_WEBHOOK_KEY is missing on the server, so calls from Dodo are refused.</div>
      )}

      <div className="card card-flush" style={{ marginBottom: 32 }}>
        {!data ? (
          loading
        ) : data.payments.length === 0 ? (
          <Empty icon={<CreditCard size={22} />} title="No payments yet">
            An attempt shows up here as soon as someone opens the payment page.
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Photographer</th>
                  <th>Plan</th>
                  <th>Payment</th>
                  <th>Webhook</th>
                  <th>Started</th>
                </tr>
              </thead>
              <tbody>
                {data.payments.map((p) => {
                  const state = paymentState(p, loadedAt)
                  const hook = p.webhook_status && WEBHOOK[p.webhook_status]
                  return (
                    <tr key={p.id}>
                      <td>
                        <div style={{ fontWeight: 560 }}>{p.studio_name ?? p.photographer_email}</div>
                        <div className="subtle">{p.photographer_email}</div>
                      </td>
                      <td>
                        {PLAN_NAMES[p.plan]}
                        {PERIOD[p.billing]}
                        <div className="subtle tabular">
                          {formatMoney(p.amount, p.currency)} {p.environment === 'test_mode' && <span className="badge badge-warning">Test</span>}
                        </div>
                      </td>
                      <td>
                        <span className={state.badge}>{state.label}</span>
                        {state.text && <div className="subtle">{state.text}</div>}
                        {p.dodo_payment_id && <div className="subtle">{p.dodo_payment_id}</div>}
                      </td>
                      <td>
                        {hook ? (
                          <>
                            <span className={hook.badge}>{hook.label}</span>
                            <div className="subtle">{p.webhook_kind}</div>
                          </>
                        ) : (
                          <span className="subtle">{p.status === 'paid' ? 'None received. Confirmed when they came back to the app.' : 'None received'}</span>
                        )}
                      </td>
                      <td className="subtle" style={{ whiteSpace: 'nowrap' }}>
                        {formatDateTime(p.created_at)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="stack-sm">
        <h2>Webhook calls</h2>
        <p className="muted">What Dodo sent us. After a failed call Dodo tries again, up to 8 times in all.</p>
        <div className="card card-flush">
          {!data ? (
            loading
          ) : data.webhooks.length === 0 ? (
            <Empty icon={<Webhook size={22} />} title="No webhook calls yet">
              If a payment went through and nothing shows here, check the endpoint in Dodo under Developer, Webhooks.
            </Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Result</th>
                    <th>Photographer</th>
                    <th>Calls</th>
                    <th>Last call</th>
                  </tr>
                </thead>
                <tbody>
                  {data.webhooks.map((w) => {
                    const payment = data.payments.find((p) => p.id === w.payment_id)
                    return (
                      <tr key={w.id}>
                        <td>{w.kind}</td>
                        <td>
                          <span className={WEBHOOK[w.status].badge}>{WEBHOOK[w.status].label}</span>
                          {w.error && <div className="subtle">{w.error}</div>}
                        </td>
                        <td>{payment ? payment.photographer_email : <span className="subtle">Not linked to a payment</span>}</td>
                        <td className="tabular">{plural(w.attempts, 'call')}</td>
                        <td className="subtle" style={{ whiteSpace: 'nowrap' }}>
                          {formatDateTime(w.last_at)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
