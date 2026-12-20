/** What the app shows about each plan. The server holds the limits it enforces (backend/app/plans.py). */
export type PlanKey = 'free' | 'event' | 'solo' | 'studio' | 'custom'
export type PaidPlan = 'event' | 'solo' | 'studio'
export type Billing = 'once' | 'monthly' | 'yearly'

export const PLAN_NAMES: Record<PlanKey, string> = {
  free: 'Free trial',
  event: 'Single event',
  solo: 'Solo',
  studio: 'Studio',
  custom: 'Custom',
}

export const PLAN_PRICES: Record<PaidPlan, Partial<Record<Billing, string>>> = {
  event: { once: '₹499 per event' },
  solo: { monthly: '₹599 per month', yearly: '₹4,999 per year' },
  studio: { monthly: '₹1,199 per month', yearly: '₹9,999 per year' },
}

/** Limits the admin form fills in when a plan is picked. */
export const PLAN_LIMITS: Partial<Record<PlanKey, { max_buckets: number; max_photos_per_bucket: number; max_storage_gb: number; link_expiry_days: number }>> = {
  free: { max_buckets: 1, max_photos_per_bucket: 1000, max_storage_gb: 10, link_expiry_days: 30 },
  event: { max_buckets: 1, max_photos_per_bucket: 50000, max_storage_gb: 50, link_expiry_days: 60 },
  solo: { max_buckets: 10000, max_photos_per_bucket: 50000, max_storage_gb: 100, link_expiry_days: 365 },
  studio: { max_buckets: 10000, max_photos_per_bucket: 50000, max_storage_gb: 300, link_expiry_days: 365 },
}

/** The admin form's largest bucket limit stands for "unlimited". */
export const UNLIMITED_BUCKETS = 10000

/** The plan a website link asks for, e.g. /signup?plan=solo&billing=yearly. Null if it is not one we sell. */
export function wantedPlan(query: URLSearchParams) {
  const plan = query.get('plan') ?? ''
  const billing = (query.get('billing') ?? '') as Billing
  if (!Object.hasOwn(PLAN_PRICES, plan)) return null
  const key = plan as PaidPlan
  const price = PLAN_PRICES[key][billing]
  return price ? { plan: key, billing, price, name: PLAN_NAMES[key] } : null
}
