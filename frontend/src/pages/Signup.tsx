import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Logo } from '../components/Shell'
import { AccountTypeSwitch, ErrorNote, Field } from '../components/ui'
import { api, errorText } from '../lib/api'
import { homeFor, useAuth } from '../lib/auth'
import { askForPlan, openCheckout } from '../lib/billing'
import { wantedPlan } from '../lib/plans'
import type { AccountType, BillingInfo } from '../lib/types'

/** Create an account on the free trial. Plan buttons on the website add ?plan=&billing= to go on to a paid plan. */
export default function Signup() {
  const { user, loading, signup } = useAuth()
  const [query] = useSearchParams()
  const [form, setForm] = useState({ studio_name: '', email: '', phone: '', password: '', website: '' })
  const [type, setType] = useState<AccountType>('studio')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const studio = type === 'studio'
  const wanted = wantedPlan(query)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })

  if (loading) return null
  if (user) return wanted && user.role === 'photographer' && !user.must_change_password ? <ChoosePlan wanted={wanted} email={user.email} /> : <Navigate to={homeFor(user)} replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await signup({ ...form, account_type: type, email: form.email.trim(), phone: studio ? form.phone : '' })
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <div className="auth">
      <form className="card stack" onSubmit={submit}>
        <Logo />
        <div className="stack-sm">
          <h1>Create your free account</h1>
          <p className="muted">
            {wanted
              ? `You start on the free trial. Next, you can get ${wanted.name} at ${wanted.price}.`
              : 'One event with 1,000 photos or 10 GB, whichever comes first. No card needed.'}
          </p>
        </div>
        <ErrorNote error={error} />
        <AccountTypeSwitch value={type} onChange={setType} />
        <Field label={studio ? 'Studio name' : 'Your name'} hint={studio ? 'Guests see this on your gallery' : 'You can choose whether guests see it'} htmlFor="studio">
          <input id="studio" className="input" autoComplete={studio ? 'organization' : 'name'} required maxLength={120} value={form.studio_name} onChange={set('studio_name')} />
        </Field>
        <Field label="Email" htmlFor="email">
          <input id="email" className="input" type="email" autoComplete="email" required value={form.email} onChange={set('email')} />
        </Field>
        {studio && (
          <Field label="Phone (optional)" hint="Shown on your gallery so guests can reach you" htmlFor="phone">
            <input id="phone" className="input" type="tel" autoComplete="tel" maxLength={40} value={form.phone} onChange={set('phone')} />
          </Field>
        )}
        <Field label="Password" hint="At least 8 characters" htmlFor="password">
          <input id="password" className="input" type="password" autoComplete="new-password" required minLength={8} maxLength={72} value={form.password} onChange={set('password')} />
        </Field>
        <input className="hp" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={form.website} onChange={set('website')} />
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Creating your account…' : 'Create free account'}
        </button>
        <p className="subtle">
          By creating an account you agree to the <a href="https://clickque.app/terms/">terms</a> and{' '}
          <a href="https://clickque.app/privacy/">privacy policy</a>.
        </p>
        <p className="muted">
          Already have an account? <Link to={{ pathname: '/login', search: wanted ? `?${query}` : '' }}>Sign in</Link>
        </p>
      </form>
    </div>
  )
}

function ChoosePlan({ wanted, email }: { wanted: NonNullable<ReturnType<typeof wantedPlan>>; email: string }) {
  const navigate = useNavigate()
  const [info, setInfo] = useState<BillingInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  useEffect(() => {
    api<BillingInfo>('/api/me/billing').then(setInfo).catch((e) => setError(errorText(e)))
  }, [])

  async function go() {
    setBusy(true)
    setError(null)
    try {
      if (info?.online) return await openCheckout(wanted.plan, wanted.billing) // leaves this page, so stay busy
      await askForPlan(wanted.plan, wanted.billing)
      setSent(true)
    } catch (err) {
      setError(errorText(err))
    }
    setBusy(false)
  }

  const online = info?.online
  return (
    <div className="auth">
      <div className="card stack" aria-live="polite">
        <Logo />
        <div className="stack-sm">
          <h1>{sent ? 'Request sent' : online ? `Pay for ${wanted.name}` : `Ask for ${wanted.name}`}</h1>
          <p className="muted">
            {sent
              ? `We will write to ${email} to arrange payment for ${wanted.name}, ${wanted.price}. You can keep using your account until then.`
              : online
                ? `${wanted.price}. You pay on the next page. It is one payment and does not renew by itself.`
                : `${wanted.price}. Send us a request and we write to ${email} to arrange payment. Nothing is charged now.`}
          </p>
        </div>
        {online && info.test_mode && <div className="alert alert-warning">Payments are in test mode. Use a test card; no money is taken.</div>}
        <ErrorNote error={error} />
        {!sent && (
          <button className="btn btn-primary btn-block" disabled={busy || !info} onClick={go}>
            {online ? (busy ? 'Opening payment…' : 'Continue to payment') : busy ? 'Sending…' : 'Send request'}
          </button>
        )}
        <button className={`btn btn-block ${sent ? 'btn-primary' : 'btn-ghost'}`} onClick={() => navigate('/dashboard', { replace: true })}>
          {sent ? 'Go to my events' : 'Not now, go to my events'}
        </button>
      </div>
    </div>
  )
}
