import { CalendarCheck, CreditCard, Cpu, Images, Inbox, KeyRound, LogOut, Palette, ShieldCheck, UploadCloud, UserRound, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../lib/auth'

type NavItem = { to: string; label: string; icon: ReactNode; end?: boolean }

const ADMIN_NAV: NavItem[] = [
  { to: '/admin', label: 'Photographers', icon: <Users size={18} />, end: true },
  { to: '/admin/uploads', label: 'Uploads', icon: <UploadCloud size={18} /> },
  { to: '/admin/processing', label: 'Processing', icon: <Cpu size={18} /> },
  { to: '/admin/payments', label: 'Payments', icon: <CreditCard size={18} /> },
  { to: '/admin/enquiries', label: 'Enquiries', icon: <Inbox size={18} /> },
  { to: '/admin/admins', label: 'Admins', icon: <ShieldCheck size={18} /> },
]

const PHOTOGRAPHER_NAV: NavItem[] = [
  { to: '/dashboard', label: 'Buckets', icon: <Images size={18} />, end: true },
  { to: '/dashboard/bookings', label: 'Bookings', icon: <CalendarCheck size={18} /> },
  { to: '/dashboard/branding', label: 'Branding', icon: <Palette size={18} /> },
  { to: '/dashboard/plan', label: 'Plan', icon: <CreditCard size={18} /> },
]

/** An individual has nobody to take bookings from and no brand, only a name. */
const INDIVIDUAL_NAV: NavItem[] = PHOTOGRAPHER_NAV.filter((i) => i.to !== '/dashboard/bookings').map((i) =>
  i.to === '/dashboard/branding' ? { ...i, label: 'Profile', icon: <UserRound size={18} /> } : i,
)

/** The ClickQue mark: a camera with a check in the lens. Colors follow the theme tokens. */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 200 200" aria-hidden="true">
      <rect className="mark-tile" x="8" y="8" width="184" height="184" rx="52" />
      <rect className="mark-shoe" x="124" y="26" width="40" height="16" rx="8" />
      <circle className="mark-ring" cx="100" cy="108" r="56" fill="none" strokeWidth="14" />
      <path className="mark-check" d="M74 108 l18 18 l35 -37" fill="none" strokeWidth="15" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function Logo() {
  return (
    <span className="brand">
      <Mark />
      ClickQue
    </span>
  )
}

export default function Shell({ variant }: { variant: 'admin' | 'photographer' }) {
  const { user, logout } = useAuth()
  const items = variant === 'admin' ? ADMIN_NAV : user?.account_type === 'individual' ? INDIVIDUAL_NAV : PHOTOGRAPHER_NAV
  const links = items.map((i) => (
    <NavLink key={i.to} to={i.to} end={i.end}>
      {i.icon}
      {i.label}
    </NavLink>
  ))
  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Logo />
          {variant === 'admin' && <span className="badge">Admin</span>}
          <nav className="nav" aria-label="Main">
            {links}
          </nav>
          <div className="topbar-end">
            <span className="subtle hide-mobile">{user?.email}</span>
            <Link className="icon-btn" to="/change-password" aria-label="Change password" title="Change password">
              <KeyRound size={18} />
            </Link>
            <button className="icon-btn" onClick={logout} aria-label="Sign out" title="Sign out">
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>
      <main className="page">
        <Outlet />
      </main>
      <nav className="mobile-nav" aria-label="Main">
        {links}
      </nav>
    </div>
  )
}
