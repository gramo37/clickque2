import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ErrorNote } from '../../components/ui'
import { api, ApiError, errorText } from '../../lib/api'
import { PLAN_NAMES } from '../../lib/plans'
import type { Payment } from '../../lib/types'

const EVERY_MS = 2500
const TRIES = 24 // about a minute

/** Where Dodo sends people after paying. The address it adds (?status=) is not proof, so ask our server. */
export default function PaymentResult() {
  const { id } = useParams()
  const [payment, setPayment] = useState<Payment | null>(null)
  const [late, setLate] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let timer: number | undefined
    let stopped = false
    async function check(tries: number) {
      try {
        const p = await api<Payment>(`/api/me/billing/payments/${id}/check`, { method: 'POST' })
        if (stopped) return
        setPayment(p)
        if (p.status !== 'pending') return
      } catch (e) {
        if (stopped) return
        // A dropped connection or server hiccup is worth another try; a missing payment is not.
        if (e instanceof ApiError && e.status >= 400 && e.status < 500) return setError(errorText(e))
      }
      if (tries >= TRIES) return setLate(true)
      timer = window.setTimeout(() => check(tries + 1), EVERY_MS)
    }
    check(1)
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [id])

  const status = payment?.status ?? 'pending'
  const name = payment ? PLAN_NAMES[payment.plan] : 'your plan'
  const [title, text] = error
    ? ['Payment not found', 'Check your plan page to see whether it went through.']
    : status === 'paid'
      ? ['Payment received', `${name} is ready to use.`]
      : status === 'failed'
        ? ['Payment did not go through', 'Your plan has not changed. You can try again.']
        : status === 'refunded'
          ? ['Payment refunded', 'This payment was sent back to you.']
          : late
            ? ['Still confirming your payment', 'This can take a few minutes. Your plan updates by itself once the payment is confirmed, so you can leave this page.']
            : ['Confirming your payment', 'This usually takes a few seconds.']

  return (
    <div className="card stack payment-result" aria-live="polite">
      <div className="stack-sm">
        <h1>{title}</h1>
        <p className="muted">{text}</p>
      </div>
      <ErrorNote error={error} />
      <div className="row">
        {status === 'paid' ? (
          <Link className="btn btn-primary" to="/dashboard">
            Go to my events
          </Link>
        ) : (
          <Link className={status === 'failed' ? 'btn btn-primary' : 'btn'} to="/dashboard/plan">
            {status === 'failed' ? 'Choose a plan' : 'See my plan'}
          </Link>
        )}
      </div>
    </div>
  )
}
