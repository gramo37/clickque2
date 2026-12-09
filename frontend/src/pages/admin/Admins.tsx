import { Plus, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { copyText, Empty, ErrorNote, Field, Modal, Skeleton, useToast } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { formatDate } from '../../lib/format'
import type { AdminAccount } from '../../lib/types'

type Created = { admin: AdminAccount; temp_password: string }

export default function Admins() {
  const [list, setList] = useState<AdminAccount[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [secret, setSecret] = useState<Created | null>(null)
  const { user } = useAuth()
  const toast = useToast()

  const load = useCallback(() => {
    api<AdminAccount[]>('/api/admin/admins').then(setList).catch((e) => setError(errorText(e)))
  }, [])
  useEffect(load, [load])

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Admins</h1>
          <p className="muted">People who can manage photographers, uploads and processing.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          <Plus size={18} /> Add admin
        </button>
      </div>

      <ErrorNote error={error} />

      <div className="card card-flush">
        {list === null ? (
          <div className="stack" style={{ padding: 20 }}>
            {[0, 1].map((i) => (
              <Skeleton key={i} height={44} />
            ))}
          </div>
        ) : list.length === 0 ? (
          <Empty icon={<ShieldCheck size={22} />} title="No admins" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Status</th>
                  <th>Added</th>
                </tr>
              </thead>
              <tbody>
                {list.map((a) => (
                  <tr key={a.id}>
                    <td style={{ fontWeight: 560 }}>
                      {a.email}
                      {a.id === user?.id && <span className="subtle"> (you)</span>}
                    </td>
                    <td>
                      {!a.is_active ? (
                        <span className="badge badge-danger">Disabled</span>
                      ) : a.must_change_password ? (
                        <span className="badge badge-warning">Invite pending</span>
                      ) : (
                        <span className="badge badge-success">Active</span>
                      )}
                    </td>
                    <td className="subtle" style={{ whiteSpace: 'nowrap' }}>
                      {formatDate(a.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {creating && (
        <AdminForm
          onClose={() => setCreating(false)}
          onSaved={(res) => {
            setCreating(false)
            setSecret(res)
            load()
          }}
        />
      )}
      {secret && (
        <Modal
          title="Share these sign-in details"
          description="The password is shown only once. They will be asked to change it when they sign in."
          onClose={() => setSecret(null)}
        >
          <div className="stack">
            <Field label="Sign-in page">
              <div className="secret" style={{ fontSize: 14 }}>{window.location.origin}/login</div>
            </Field>
            <Field label="Email">
              <div className="secret" style={{ fontSize: 14 }}>{secret.admin.email}</div>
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
                  `Your ClickQue admin account is ready.\nSign in: ${window.location.origin}/login\nEmail: ${secret.admin.email}\nTemporary password: ${secret.temp_password}`,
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

function AdminForm({ onClose, onSaved }: { onClose: () => void; onSaved: (res: Created) => void }) {
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      onSaved(await api<Created>('/api/admin/admins', { body: { email: email.trim() } }))
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Add admin"
      description="Admins can see every photographer and upload. They get a temporary password to change on first sign-in."
      onClose={onClose}
    >
      <form className="stack" onSubmit={submit}>
        <ErrorNote error={error} />
        <Field label="Email" hint="They sign in with this email" htmlFor="ae">
          <input id="ae" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Adding…' : 'Add admin'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
