import { ImagePlus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AccountTypeSwitch, ErrorNote, Field, Skeleton, useToast } from '../../components/ui'
import { api, errorText } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import type { AccountType, Profile } from '../../lib/types'

type Form = Pick<Profile, 'studio_name' | 'contact_name' | 'tagline' | 'phone' | 'public_email' | 'website' | 'instagram' | 'brand_color'>
const KEYS: (keyof Form)[] = ['studio_name', 'contact_name', 'tagline', 'phone', 'public_email', 'website', 'instagram', 'brand_color']

export default function Branding() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [form, setForm] = useState<Record<keyof Form, string> | null>(null)
  const [type, setType] = useState<AccountType>('studio')
  const { user, setUser } = useAuth()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [logoBusy, setLogoBusy] = useState(false)
  const logoInput = useRef<HTMLInputElement>(null)
  const toast = useToast()
  const studio = type === 'studio'

  const apply = (p: Profile) => {
    setProfile(p)
    setType(p.account_type)
    setForm(Object.fromEntries(KEYS.map((k) => [k, (p[k] as string | null) ?? ''])) as Record<keyof Form, string>)
  }

  useEffect(() => {
    api<Profile>('/api/me/profile').then(apply).catch((e) => setError(errorText(e)))
  }, [])

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    setBusy(true)
    setError(null)
    try {
      const body = { ...Object.fromEntries(KEYS.map((k) => [k, form[k].trim() || null])), account_type: type }
      apply(await api<Profile>('/api/me/profile', { method: 'PATCH', body }))
      if (user) setUser({ ...user, account_type: type }) // the menu depends on it
      toast(studio ? 'Branding saved' : 'Profile saved')
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  async function uploadLogo(file: File) {
    setLogoBusy(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      apply(await api<Profile>('/api/me/profile/logo', { form: fd }))
    } catch (err) {
      toast(errorText(err))
    } finally {
      setLogoBusy(false)
    }
  }

  if (!form || !profile) {
    return (
      <div className="stack">
        <Skeleton height={30} width={200} />
        <Skeleton height={320} />
        <ErrorNote error={error} />
      </div>
    )
  }

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{studio ? 'Branding' : 'Profile'}</h1>
          <p className="muted">{studio ? 'How your studio appears on every guest gallery page.' : 'Your name is the only detail guests can see. You choose that for each event, in its page design.'}</p>
        </div>
      </div>
      <form className="stack" onSubmit={save} style={{ maxWidth: 680 }}>
        <ErrorNote error={error} />
        <div className="card stack">
          <h2>Account type</h2>
          <AccountTypeSwitch value={type} onChange={setType} />
          {!studio && (
            <Field label="Your name" htmlFor="sn">
              <input id="sn" className="input" required maxLength={120} autoComplete="name" value={form.studio_name} onChange={set('studio_name')} />
            </Field>
          )}
        </div>

        {studio && (
          <div className="card stack">
            <h2>Logo and color</h2>
            <div className="row" style={{ gap: 16 }}>
              <div className="logo-preview">{profile.logo_url ? <img src={profile.logo_url} alt="Studio logo" /> : <ImagePlus size={24} />}</div>
              <div className="stack-sm">
                <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => (e.target.files?.[0] && uploadLogo(e.target.files[0]), (e.target.value = ''))} />
                <div className="row">
                  <button type="button" className="btn btn-sm" onClick={() => logoInput.current?.click()} disabled={logoBusy}>
                    {logoBusy ? 'Uploading…' : profile.logo_url ? 'Replace logo' : 'Upload logo'}
                  </button>
                  {profile.logo_url && (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={async () => apply(await api<Profile>('/api/me/profile/logo', { method: 'DELETE' }))}>
                      <Trash2 size={16} /> Remove
                    </button>
                  )}
                </div>
                <span className="subtle">PNG with a transparent background works best. Under 2 MB.</span>
              </div>
            </div>
            <Field label="Brand color" hint="Used for buttons on your guest pages" htmlFor="bc">
              <div className="row">
                <input id="bc" type="color" className="color-input" value={form.brand_color} onChange={set('brand_color')} />
                <input className="input" style={{ maxWidth: 140 }} value={form.brand_color} onChange={set('brand_color')} pattern="#[0-9a-fA-F]{6}" aria-label="Brand color hex" />
              </div>
            </Field>
          </div>
        )}

        {studio && (
          <div className="card stack">
            <h2>Studio details</h2>
            <Field label="Studio name" htmlFor="sn">
              <input id="sn" className="input" required value={form.studio_name} onChange={set('studio_name')} />
            </Field>
            <Field label="Tagline" hint="One short line under your name, e.g. Wedding and portrait photography, Pune" htmlFor="tg">
              <input id="tg" className="input" maxLength={200} value={form.tagline} onChange={set('tagline')} />
            </Field>
            <div className="grid-2">
              <Field label="Your name" htmlFor="cn">
                <input id="cn" className="input" value={form.contact_name} onChange={set('contact_name')} />
              </Field>
              <Field label="Phone" htmlFor="ph">
                <input id="ph" className="input" type="tel" value={form.phone} onChange={set('phone')} />
              </Field>
              <Field label="Public email" htmlFor="pe">
                <input id="pe" className="input" type="email" value={form.public_email} onChange={set('public_email')} />
              </Field>
              <Field label="Instagram handle" htmlFor="ig">
                <input id="ig" className="input" placeholder="yourstudio" value={form.instagram} onChange={set('instagram')} />
              </Field>
            </div>
            <Field label="Website" htmlFor="ws">
              <input id="ws" className="input" type="url" placeholder="https://" value={form.website} onChange={set('website')} />
            </Field>
          </div>
        )}

        <div className="row">
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : studio ? 'Save branding' : 'Save profile'}
          </button>
        </div>
      </form>
    </>
  )
}
