import { KeyRound, Pencil, Plus, Users } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { AccountTypeSwitch, copyText, Empty, ErrorNote, Field, Modal, Skeleton, useToast } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import { formatBytes, formatDate, plural } from '../../lib/format'
import { PLAN_LIMITS, PLAN_NAMES, UNLIMITED_BUCKETS, type PlanKey } from '../../lib/plans'
import type { AccountType, AdminStats, Photographer } from '../../lib/types'

type Created = { photographer: Photographer; temp_password: string }

export default function Photographers() {
  const [list, setList] = useState<Photographer[] | null>(null)
  const [stats, setStats] = useState<AdminStats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Photographer | null>(null)
  const [secret, setSecret] = useState<Created | null>(null)
  const toast = useToast()

  const load = useCallback(() => {
    api<Photographer[]>('/api/admin/photographers').then(setList).catch((e) => setError(errorText(e)))
    api<AdminStats>('/api/admin/stats').then(setStats).catch(() => {})
  }, [])
  useEffect(load, [load])

  async function resetPassword(p: Photographer) {
    try {
      setSecret(await api<Created>(`/api/admin/photographers/${p.id}/reset-password`, { method: 'POST' }))
      load()
    } catch (e) {
      toast(errorText(e))
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Photographers</h1>
          <p className="muted">Add photographers and set what each account can do.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          <Plus size={18} /> Add photographer
        </button>
      </div>

      <div className="stats">
        {(
          [
            ['Photographers', stats ? `${stats.active_photographers} / ${stats.photographers}` : null, 'active / total'],
            ['Buckets', stats?.buckets, null],
            ['Photos', stats?.photos, null],
            ['Open enquiries', stats?.open_enquiries, null],
          ] as const
        ).map(([label, value, hint]) => (
          <div className="card stat" key={label}>
            <div className="value">{value == null ? <Skeleton height={30} width={60} /> : value.toLocaleString()}</div>
            <div className="label">
              {label}
              {hint && <span className="subtle"> · {hint}</span>}
            </div>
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
          <Empty icon={<Users size={22} />} title="No photographers yet">
            Add the first one to send them a temporary password.
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Status</th>
                  <th>Usage</th>
                  <th>Plan and limits</th>
                  <th>Added</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div style={{ fontWeight: 560 }}>{p.studio_name}</div>
                      {p.account_type === 'individual' && <span className="badge">Individual</span>}
                      <div className="subtle">{p.email}</div>
                      {p.phone && <div className="subtle">{p.phone}</div>}
                    </td>
                    <td>
                      {!p.is_active ? (
                        <span className="badge badge-danger">Disabled</span>
                      ) : p.must_change_password ? (
                        <span className="badge badge-warning">Invite pending</span>
                      ) : (
                        <span className="badge badge-success">Active</span>
                      )}
                    </td>
                    <td className="tabular">
                      {plural(p.bucket_count, 'bucket')}
                      <div className="subtle">{plural(p.photo_count, 'photo')}</div>
                      <div className="subtle">{p.storage_used_bytes ? formatBytes(p.storage_used_bytes) : '0 GB'}</div>
                    </td>
                    <td className="tabular subtle" style={{ whiteSpace: 'nowrap' }}>
                      <span className={p.plan === 'free' ? 'badge badge-warning' : 'badge'}>{PLAN_NAMES[p.plan]}</span>
                      <br />
                      {p.plan_ends_at && (
                        <>
                          {new Date(p.plan_ends_at) <= new Date() ? 'Ended' : 'Ends'} {formatDate(p.plan_ends_at)}
                          <br />
                        </>
                      )}
                      {p.max_buckets >= UNLIMITED_BUCKETS ? 'Unlimited buckets' : plural(p.max_buckets, 'bucket')}
                      <br />
                      {p.max_photos_per_bucket.toLocaleString()} photos each
                      <br />
                      {p.max_storage_gb === null ? 'No storage limit' : `${p.max_storage_gb} GB storage`}
                      <br />
                      Links last {p.link_expiry_days} days
                    </td>
                    <td className="subtle" style={{ whiteSpace: 'nowrap' }}>
                      {formatDate(p.created_at)}
                    </td>
                    <td>
                      <div className="row" style={{ flexWrap: 'nowrap', justifyContent: 'flex-end' }}>
                        <button className="icon-btn" title="Edit" aria-label={`Edit ${p.studio_name}`} onClick={() => setEditing(p)}>
                          <Pencil size={18} />
                        </button>
                        <button className="icon-btn" title="Reset password" aria-label={`Reset password for ${p.studio_name}`} onClick={() => resetPassword(p)}>
                          <KeyRound size={18} />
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

      {creating && (
        <PhotographerForm
          onClose={() => setCreating(false)}
          onSaved={(res) => {
            setCreating(false)
            if ('temp_password' in res) setSecret(res)
            load()
          }}
        />
      )}
      {editing && (
        <PhotographerForm
          existing={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            toast('Changes saved')
            load()
          }}
        />
      )}
      {secret && (
        <Modal title="Share these sign-in details" description="The password is shown only once. They will be asked to change it when they sign in." onClose={() => setSecret(null)}>
          <div className="stack">
            <Field label="Sign-in page">
              <div className="secret" style={{ fontSize: 14 }}>{window.location.origin}/login</div>
            </Field>
            <Field label="Email">
              <div className="secret" style={{ fontSize: 14 }}>{secret.photographer.email}</div>
            </Field>
            <Field label="Temporary password">
              <div className="secret">{secret.temp_password}</div>
            </Field>
          </div>
          <div className="modal-actions">
            <button
              className="btn"
              onClick={async () => {
                const ok = await copyText(
                  `Your ClickQue account is ready.\nSign in: ${window.location.origin}/login\nEmail: ${secret.photographer.email}\nTemporary password: ${secret.temp_password}`,
                )
                toast(ok ? 'Copied to clipboard' : 'Could not copy. Select the text instead.')
              }}
            >
              Copy message
            </button>
            <button className="btn btn-primary" onClick={() => setSecret(null)}>
              Done
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

/** A timestamp as the local yyyy-mm-dd a date input takes. */
function localDay(iso: string | null | undefined) {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

function PhotographerForm({
  existing,
  onClose,
  onSaved,
}: {
  existing?: Photographer
  onClose: () => void
  onSaved: (res: Created | Photographer) => void
}) {
  const [form, setForm] = useState({
    email: existing?.email ?? '',
    account_type: existing?.account_type ?? ('studio' as AccountType),
    studio_name: existing?.studio_name ?? '',
    contact_name: existing?.contact_name ?? '',
    phone: existing?.phone ?? '',
    max_buckets: String(existing?.max_buckets ?? 5),
    max_photos_per_bucket: String(existing?.max_photos_per_bucket ?? 5000),
    link_expiry_days: String(existing?.link_expiry_days ?? 30),
    max_storage_gb: String(existing?.max_storage_gb ?? ''),
    plan: existing?.plan ?? ('custom' as PlanKey),
    plan_ends_on: localDay(existing?.plan_ends_at),
    is_active: existing?.is_active ?? true,
  })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })

  // Picking a plan fills in its limits; they can still be changed before saving.
  function pickPlan(plan: PlanKey) {
    const l = PLAN_LIMITS[plan]
    setForm({
      ...form,
      plan,
      plan_ends_on: plan === existing?.plan ? localDay(existing.plan_ends_at) : '',
      ...(l && {
        max_buckets: String(l.max_buckets),
        max_photos_per_bucket: String(l.max_photos_per_bucket),
        max_storage_gb: String(l.max_storage_gb),
        link_expiry_days: String(l.link_expiry_days),
      }),
    })
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const body = {
      account_type: form.account_type,
      studio_name: form.studio_name.trim(),
      contact_name: form.contact_name.trim() || null,
      phone: form.phone.trim() || null,
      max_buckets: Number(form.max_buckets),
      max_photos_per_bucket: Number(form.max_photos_per_bucket),
      link_expiry_days: Number(form.link_expiry_days),
      plan: form.plan,
      max_storage_gb: form.max_storage_gb ? Number(form.max_storage_gb) : null,
    }
    // Sent only when changed, so saving other fields keeps the exact time a payment set.
    const changed = form.plan_ends_on !== localDay(existing?.plan_ends_at) || form.plan !== existing?.plan
    const endDate = changed ? { plan_ends_at: form.plan_ends_on ? new Date(`${form.plan_ends_on}T23:59:59`).toISOString() : null } : {}
    try {
      const res = existing
        ? await api<Photographer>(`/api/admin/photographers/${existing.id}`, { method: 'PATCH', body: { ...body, ...endDate, is_active: form.is_active } })
        : await api<Created>('/api/admin/photographers', { body: { ...body, email: form.email.trim() } })
      onSaved(res)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <Modal title={existing ? `Edit ${existing.studio_name}` : 'Add photographer'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <ErrorNote error={error} />
        {!existing && (
          <Field label="Email" hint="They sign in with this email" htmlFor="pe">
            <input id="pe" className="input" type="email" required value={form.email} onChange={set('email')} />
          </Field>
        )}
        <AccountTypeSwitch value={form.account_type} onChange={(account_type) => setForm({ ...form, account_type })} />
        <Field label={form.account_type === 'studio' ? 'Studio name' : 'Name'} htmlFor="ps">
          <input id="ps" className="input" required value={form.studio_name} onChange={set('studio_name')} />
        </Field>
        <div className="grid-2">
          <Field label="Contact name" htmlFor="pc">
            <input id="pc" className="input" value={form.contact_name} onChange={set('contact_name')} />
          </Field>
          <Field label="Phone" htmlFor="pp">
            <input id="pp" className="input" type="tel" value={form.phone} onChange={set('phone')} />
          </Field>
        </div>
        <h3 style={{ marginTop: 8 }}>Plan and limits</h3>
        <Field label="Plan" hint="Choosing a plan fills in the limits below" htmlFor="pl">
          <select id="pl" className="select" value={form.plan} onChange={(e) => pickPlan(e.target.value as PlanKey)}>
            {Object.entries(PLAN_NAMES).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid-2">
          <Field label="Max buckets" htmlFor="mb">
            <input id="mb" className="input" type="number" min={0} required value={form.max_buckets} onChange={set('max_buckets')} />
          </Field>
          <Field label="Max photos per bucket" htmlFor="mp">
            <input id="mp" className="input" type="number" min={1} required value={form.max_photos_per_bucket} onChange={set('max_photos_per_bucket')} />
          </Field>
          <Field label="Storage (GB)" hint="Leave empty for no limit" htmlFor="ms">
            <input id="ms" className="input" type="number" min={1} value={form.max_storage_gb} onChange={set('max_storage_gb')} />
          </Field>
          <Field label="Guest link expiry (days)" hint="Counted from when each bucket is created" htmlFor="le">
            <input id="le" className="input" type="number" min={1} required value={form.link_expiry_days} onChange={set('link_expiry_days')} />
          </Field>
        </div>
        {existing && (
          <Field label="Plan ends on" hint="Leave empty for no end date. An online payment sets this by itself." htmlFor="pd">
            <input id="pd" className="input" type="date" value={form.plan_ends_on} onChange={set('plan_ends_on')} />
          </Field>
        )}
        {existing && (
          <label className="row" style={{ minHeight: 44, cursor: 'pointer' }}>
            <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} style={{ width: 18, height: 18 }} />
            <span>
              Account active
              <span className="subtle" style={{ display: 'block' }}>
                Turning this off blocks sign-in and takes their guest links offline.
              </span>
            </span>
          </label>
        )}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : existing ? 'Save changes' : 'Add photographer'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
