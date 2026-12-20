import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, tokenStore } from './api'
import type { AccountType, User } from './types'

export interface SignupDetails {
  account_type: AccountType
  studio_name: string
  email: string
  phone: string
  password: string
  website: string
}

interface AuthState {
  user: User | null
  loading: boolean
  login: (email: string, password: string) => Promise<User>
  signup: (details: SignupDetails) => Promise<User>
  logout: () => void
  setUser: (u: User) => void
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(() => Boolean(tokenStore.get()))

  useEffect(() => {
    if (!tokenStore.get()) return
    api<User>('/api/auth/me')
      .then(setUser)
      .catch(() => tokenStore.clear())
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    const onLogout = () => setUser(null)
    window.addEventListener('clickque:logout', onLogout)
    return () => window.removeEventListener('clickque:logout', onLogout)
  }, [])

  const login = useCallback(async (email: string, password: string) => {
    const res = await api<{ token: string; user: User }>('/api/auth/login', {
      body: { email, password },
      auth: false,
    })
    tokenStore.set(res.token)
    setUser(res.user)
    return res.user
  }, [])

  const signup = useCallback(async (details: SignupDetails) => {
    const res = await api<{ token: string; user: User }>('/api/auth/signup', { body: details, auth: false })
    tokenStore.set(res.token)
    setUser(res.user)
    return res.user
  }, [])

  const logout = useCallback(() => {
    tokenStore.clear()
    setUser(null)
  }, [])

  return <AuthContext.Provider value={{ user, loading, login, signup, logout, setUser }}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth outside AuthProvider')
  return ctx
}

export const homeFor = (u: User) => (u.must_change_password ? '/change-password' : u.role === 'admin' ? '/admin' : '/dashboard')
