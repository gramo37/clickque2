import { api } from './api'
import type { Billing, PlanKey } from './plans'

/** Open Dodo's payment page for a plan. The browser leaves the app when this works. */
export async function openCheckout(plan: PlanKey, billing: Billing) {
  const { checkout_url } = await api<{ checkout_url: string }>('/api/me/billing/checkout', { body: { plan, billing } })
  window.location.assign(checkout_url)
}

/** Without online payment: tell the admin, who arranges payment by hand. */
export const askForPlan = (plan: PlanKey, billing: Billing) => api('/api/me/plan-request', { body: { plan, billing } })
