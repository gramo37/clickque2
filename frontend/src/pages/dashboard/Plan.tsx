import { Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ErrorNote, Skeleton } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import { askForPlan, openCheckout } from '../../lib/billing'
import { formatDate, formatMoney, plural } from '../../lib/format'
import { PLAN_LIMITS, PLAN_NAMES, PLAN_PRICES, UNLIMITED_BUCKETS, type Billing, type PaidPlan } from '../../lib/plans'
import type { BillingInfo, Profile } from '../../lib/types'

const PAID_PLANS: PaidPlan[] = ['event', 'solo', 'studio']
const PERIOD: Record<Billing, string> = { once: 'one event', monthly: '1 month', yearly: '1 year' }

export default function Plan() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [info, setInfo] = useState<BillingInfo | null>(null)
  const [period, setPeriod] = useState<'monthly' | 'yearly'>('yearly')
  const [busy, setBusy] = useState<PaidPlan | null>(null)
  const [asked, setAsked] = useState<PaidPlan | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([api<Profile>('/api/me/profile'), api<BillingInfo>('/api/me/billing')])
      .then(([p, b]) => {
        setProfile(p)
        setInfo(b)
      })
      .catch((e) => setError(errorText(e)))
  }, [])

  async function choose(plan: PaidPlan) {
    const billing = plan === 'event' ? 'once' : period
    setBusy(plan)
    setError(null)
    try {
      if (info?.online) return await openCheckout(plan, billing) // leaves this page, so stay busy
      await askForPlan(plan, billing)
      setAsked(plan)
    } catch (e) {
      setError(errorText(e))
    }
    setBusy(null)
  }

  if (!profile || !info) {
    return (
      <>
        <div className="page-head">
          <h1>Plan</h1>
        </div>
        <ErrorNote error={error} />
        {!error && (
          <div className="plan-grid">
            {PAID_PLANS.map((p) => (
              <Skeleton key={p} height={280} radius={12} />
            ))}
          </div>
        )}
      </>
    )
  }

  const ended = profile.plan_ends_at !== null && new Date(profile.plan_ends_at) <= new Date()
  const endsOn = ended ? null : profile.plan_ends_at

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Plan</h1>
          <p className="muted">
            You are on {PLAN_NAMES[profile.plan]}
            {ended ? `, which ended on ${formatDate(profile.plan_ends_at)}` : endsOn ? ` until ${formatDate(endsOn)}` : ''}. Plans are one payment and do not renew by themselves.
          </p>
        </div>
        <div className="switch" role="group" aria-label="Show Solo and Studio prices">
          <button type="button" aria-pressed={period === 'monthly'} onClick={() => setPeriod('monthly')}>
            Monthly
          </button>
          <button type="button" aria-pressed={period === 'yearly'} onClick={() => setPeriod('yearly')}>
            Yearly
          </button>
        </div>
      </div>
      {info.test_mode && <div className="alert alert-warning plan-note">Payments are in test mode. Use a test card; no money is taken.</div>}
      {ended && <div className="alert alert-warning plan-note">We delete your photos 30 days after a plan ends. Choose a plan to keep them and to add events and photos again.</div>}
      <ErrorNote error={error} />

      <div className="plan-grid">
        {PAID_PLANS.map((plan) => {
          const billing = plan === 'event' ? 'once' : period
          const name = PLAN_NAMES[plan]
          const limits = PLAN_LIMITS[plan]!
          const current = plan === profile.plan && !ended
          // The server refuses these too (backend/app/billing.py, check_can_buy).
          const covered = plan === 'event' ? !ended && !['free', 'event'].includes(profile.plan) : current && !endsOn
          let note = ''
          if (current && endsOn) note = `Adds ${PERIOD[billing]} from ${formatDate(endsOn)}.`
          else if (covered) note = plan === 'event' ? 'Your plan already covers this.' : 'This is your plan.'
          else if (endsOn) note = `Starts today and replaces the rest of ${PLAN_NAMES[profile.plan]}.`
          else if (current) note = 'Adds one more event.'
          return (
            <section className="card plan-option" key={plan} aria-label={name}>
              <div className="spread">
                <h2>{name}</h2>
                {current && <span className="badge badge-success">Your plan</span>}
              </div>
              <p className="plan-price tabular">{PLAN_PRICES[plan][billing]}</p>
              <ul>
                <li>
                  <Check size={18} aria-hidden /> {limits.max_buckets >= UNLIMITED_BUCKETS ? 'Unlimited events' : plural(limits.max_buckets, 'event')}
                </li>
                <li>
                  <Check size={18} aria-hidden /> {limits.max_storage_gb} GB storage
                </li>
                <li>
                  <Check size={18} aria-hidden /> Galleries online for {plan === 'event' ? '60 days' : '1 year'} from the first upload
                </li>
              </ul>
              {note && <p className="subtle">{note}</p>}
              {asked === plan ? (
                <p className="alert alert-success" role="status">
                  Request sent. We will write to you to arrange payment.
                </p>
              ) : (
                <button className={`btn btn-block ${plan === 'solo' ? 'btn-primary' : ''}`} disabled={covered || busy !== null} onClick={() => choose(plan)}>
                  {busy === plan ? (info.online ? 'Opening payment…' : 'Sending…') : !info.online ? `Ask for ${name}` : current && endsOn ? `Renew ${name}` : `Buy ${name}`}
                </button>
              )}
            </section>
          )
        })}
      </div>
      <p className="muted">
        We delete photos and face signatures 30 days after a plan ends, and email you twice before we do. A single event and the free event end with their gallery link. Renew, or choose Solo or
        Studio, to keep the photos.
      </p>
      <p className="muted">
        Face matching is not perfect. It can miss some photos, or show a guest a photo they are not in. We do not refund a plan for missed photos, so test it with your own photos on the
        free trial before you buy. Read the{' '}
        <a href="https://clickque.app/refund/" target="_blank" rel="noreferrer">
          refund policy
        </a>
        .
      </p>

      {info.payments.length > 0 && (
        <section className="stack-sm">
          <h2>Payments</h2>
          <div className="card card-flush table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Plan</th>
                  <th>Amount</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {info.payments.map((p) => (
                  <tr key={p.id}>
                    <td>{formatDate(p.paid_at)}</td>
                    <td>
                      {PLAN_NAMES[p.plan]}
                      {p.billing !== 'once' && `, ${PERIOD[p.billing]}`}
                    </td>
                    <td className="tabular">{formatMoney(p.amount, p.currency)}</td>
                    <td>
                      <span className={p.status === 'paid' ? 'badge badge-success' : 'badge'}>{p.status === 'paid' ? 'Paid' : 'Refunded'}</span>{' '}
                      {p.environment === 'test_mode' && <span className="badge badge-warning">Test</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  )
}
