import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { Logo } from '../components/Shell'
import { ErrorNote, Field } from '../components/ui'
import { errorText } from '../lib/api'
import { homeFor, useAuth } from '../lib/auth'
import type { User } from '../lib/types'
import { wantedPlan } from '../lib/plans'

export default function Login() {
  const { user, login } = useAuth()
  const navigate = useNavigate()
  const [query] = useSearchParams()
  // A plan picked on the website comes along, so an existing customer can ask for it after signing in.
  const search = wantedPlan(query) ? `?${query}` : ''
  const next = (u: User) => (search && u.role === 'photographer' && !u.must_change_password ? `/signup${search}` : homeFor(u))
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (user) return <Navigate to={next(user)} replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const u = await login(email.trim(), password)
      navigate(next(u), { replace: true })
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth">
      <form className="card stack" onSubmit={submit}>
        <Logo />
        <div className="stack-sm">
          <h1>Sign in</h1>
          <p className="muted">Open your events, photos and bookings.</p>
        </div>
        <ErrorNote error={error} />
        <Field label="Email" htmlFor="email">
          <input id="email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="password">
          <input id="password" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="subtle">
          By signing in you agree to the <a href="https://clickque.app/terms/">terms</a> and{' '}
          <a href="https://clickque.app/privacy/">privacy policy</a>.
        </p>
        <p className="muted">
          New to ClickQue? <Link to={{ pathname: '/signup', search }}>Create a free account</Link>
        </p>
      </form>
    </div>
  )
}
