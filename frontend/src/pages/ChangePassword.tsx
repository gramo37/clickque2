import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Logo } from '../components/Shell'
import { ErrorNote, Field, useToast } from '../components/ui'
import { api, errorText } from '../lib/api'
import { homeFor, useAuth } from '../lib/auth'
import type { User } from '../lib/types'

export default function ChangePassword() {
  const { user, setUser, logout } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const forced = user?.must_change_password

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (next.length < 8) return setError('Use at least 8 characters')
    if (next !== confirm) return setError('The new passwords do not match')
    setBusy(true)
    setError(null)
    try {
      const u = await api<User>('/api/auth/change-password', { body: { current_password: current, new_password: next } })
      setUser(u)
      toast('Password changed')
      navigate(homeFor(u), { replace: true })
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
          <h1>{forced ? 'Set your password' : 'Change password'}</h1>
          <p className="muted">
            {forced ? 'You signed in with a temporary password. Choose your own to continue.' : `For ${user?.email}`}
          </p>
        </div>
        <ErrorNote error={error} />
        <Field label={forced ? 'Temporary password' : 'Current password'} htmlFor="cur">
          <input id="cur" className="input" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New password" hint="At least 8 characters" htmlFor="new">
          <input id="new" className="input" type="password" autoComplete="new-password" required maxLength={72} value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="Confirm new password" htmlFor="confirm">
          <input id="confirm" className="input" type="password" autoComplete="new-password" required maxLength={72} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Saving…' : 'Save password'}
        </button>
        {forced || !user ? (
          <button type="button" className="btn btn-ghost btn-block" onClick={logout}>
            Sign out
          </button>
        ) : (
          <Link className="btn btn-ghost btn-block" to={homeFor(user)}>
            Cancel
          </Link>
        )}
      </form>
    </div>
  )
}
