import type { Design } from './design'
import type { Billing, PlanKey } from './plans'

export type Role = 'admin' | 'photographer'

/** studio: a business guests can book. individual: someone sharing their own event. */
export type AccountType = 'studio' | 'individual'

export interface User {
  id: number
  email: string
  role: Role
  must_change_password: boolean
  /** Null: an admin. */
  account_type: AccountType | null
}

export interface Profile {
  account_type: AccountType
  /** An individual's own name. */
  studio_name: string
  contact_name: string | null
  tagline: string | null
  phone: string | null
  public_email: string | null
  website: string | null
  instagram: string | null
  brand_color: string
  logo_url: string | null
  max_buckets: number
  max_photos_per_bucket: number
  link_expiry_days: number
  plan: PlanKey
  plan_ends_at: string | null
  max_storage_gb: number | null
  trial_used: boolean
  storage_used_bytes: number
}

export interface Payment {
  id: number
  plan: PlanKey
  billing: Billing
  environment: 'test_mode' | 'live_mode'
  status: 'pending' | 'paid' | 'failed' | 'refunded'
  amount: number | null
  currency: string | null
  paid_at: string | null
}

export interface AdminPayment extends Payment {
  studio_name: string | null
  photographer_email: string
  error: string | null
  dodo_payment_id: string | null
  created_at: string
  /** The latest webhook call about this payment. Null: there was none. */
  webhook_status: WebhookStatus | null
  webhook_kind: string | null
}

export type WebhookStatus = 'processed' | 'ignored' | 'failed' | 'refused'

export interface WebhookCall {
  id: number
  kind: string
  payment_id: number | null
  status: WebhookStatus
  error: string | null
  attempts: number
  received_at: string
  last_at: string
}

export interface AdminPayments {
  payments: AdminPayment[]
  webhooks: WebhookCall[]
  webhook_ready: boolean
}

export interface BillingInfo {
  /** False: no online payment, so photographers send a plan request instead. */
  online: boolean
  test_mode: boolean
  payments: Payment[]
}

export interface Photographer {
  id: number
  email: string
  is_active: boolean
  must_change_password: boolean
  created_at: string
  account_type: AccountType
  studio_name: string
  contact_name: string | null
  phone: string | null
  max_buckets: number
  max_photos_per_bucket: number
  link_expiry_days: number
  plan: PlanKey
  plan_ends_at: string | null
  max_storage_gb: number | null
  bucket_count: number
  photo_count: number
  storage_used_bytes: number
}

export interface Enquiry {
  id: number
  name: string
  email: string
  phone: string | null
  studio: string | null
  message: string | null
  is_handled: boolean
  created_at: string
}

export interface AdminStats {
  photographers: number
  active_photographers: number
  buckets: number
  photos: number
  open_enquiries: number
}

export interface Bucket {
  id: number
  name: string
  event_date: string | null
  slug: string
  share_url: string
  created_at: string
  /** Null until the first upload, which starts the link's days. */
  expires_at: string | null
  link_days: number
  is_expired: boolean
  /** When its photos will be deleted because the plan ended. Null: not planned. */
  deletes_at: string | null
  photos_deleted_at: string | null
  photo_count: number
  ready_count: number
  pending_count: number
  failed_count: number
  cover_url: string | null
}

export interface PhotoItem {
  id: number
  filename: string
  status: 'pending' | 'processing' | 'ready' | 'failed'
  face_count: number
  thumb_url: string | null
  error: string | null
}

export interface Booking {
  id: number
  name: string
  email: string | null
  phone: string | null
  event_type: string | null
  event_date: string | null
  message: string | null
  is_contacted: boolean
  created_at: string
  bucket_name: string | null
}

export interface GuestBranding {
  account_type: AccountType
  studio_name: string
  tagline: string | null
  phone: string | null
  public_email: string | null
  website: string | null
  instagram: string | null
  brand_color: string
  logo_url: string | null
}

export interface GuestEvent {
  name: string
  event_date: string | null
  photo_count: number
  branding: GuestBranding
  design: Design
  cover_url: string | null
  /** Null: phones show cover_url. */
  phone_cover_url: string | null
  /** Thumbnails of the photos the design shows to everyone. */
  photo_urls: Record<number, string>
}

export interface GuestMatch {
  id: number
  /** Lets /links sign this photo's other sizes; proves the match returned it. */
  token: string
  /** Signed for the first page only; later pages come from /links. */
  thumb_url: string | null
  width: number | null
  height: number | null
  similarity: number
}

export interface GuestPhotoLinks {
  id: number
  thumb_url: string | null
  web_url: string | null
  download_url: string | null
}

export interface UploadSession {
  id: number
  photographer_id: number
  studio_name: string | null
  photographer_email: string | null
  bucket_id: number | null
  bucket_name: string
  files_total: number
  skipped_count: number
  bytes_total: number
  uploaded_count: number
  upload_failed_count: number
  cancelled: boolean
  error: string | null
  processed_count: number
  processing_failed_count: number
  started_at: string
  upload_finished_at: string | null
  processing_finished_at: string | null
  upload_seconds: number | null
  total_seconds: number | null
}

export interface AdminAccount {
  id: number
  email: string
  is_active: boolean
  must_change_password: boolean
  created_at: string
}

export interface UnprocessedBucket {
  bucket_id: number
  bucket_name: string
  studio_name: string | null
  photographer_email: string
  uploading: number
  pending: number
  processing: number
  failed: number
  queueable: number
  oldest_at: string
}

export interface RequeueResult {
  considered: number
  queued: number
  missing_file: number
}
