import type { ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import Shell from './components/Shell'
import { ToastProvider } from './components/ui'
import { AuthProvider, homeFor, useAuth } from './lib/auth'
import type { Role } from './lib/types'
import AdminAdmins from './pages/admin/Admins'
import AdminEnquiries from './pages/admin/Enquiries'
import AdminPayments from './pages/admin/Payments'
import AdminPhotographers from './pages/admin/Photographers'
import AdminProcessing from './pages/admin/Processing'
import AdminUploads from './pages/admin/Uploads'
import ChangePassword from './pages/ChangePassword'
import Bookings from './pages/dashboard/Bookings'
import Branding from './pages/dashboard/Branding'
import BucketDetail from './pages/dashboard/BucketDetail'
import Buckets from './pages/dashboard/Buckets'
import DesignEditor from './pages/dashboard/DesignEditor'
import PaymentResult from './pages/dashboard/PaymentResult'
import Plan from './pages/dashboard/Plan'
import { PREVIEW_PATH } from './lib/design'
import DesignPreview from './pages/guest/DesignPreview'
import GuestPage from './pages/guest/GuestPage'
import Login from './pages/Login'
import Signup from './pages/Signup'

function Gate({ role, children }: { role?: Role; children: ReactNode }) {
  const { user, loading } = useAuth()
  if (loading) return null
  if (!user) return <Navigate to="/login" replace />
  if (role && user.must_change_password) return <Navigate to="/change-password" replace />
  if (role && user.role !== role) return <Navigate to={homeFor(user)} replace />
  return <>{children}</>
}

function Home() {
  const { user, loading } = useAuth()
  if (loading) return null
  return <Navigate to={user ? homeFor(user) : '/login'} replace />
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/change-password" element={<Gate><ChangePassword /></Gate>} />
            <Route path="/e/:slug" element={<GuestPage />} />
            <Route path={PREVIEW_PATH} element={<DesignPreview />} />
            <Route path="/dashboard/buckets/:id/design" element={<Gate role="photographer"><DesignEditor /></Gate>} />
            <Route element={<Gate role="admin"><Shell variant="admin" /></Gate>}>
              <Route path="/admin" element={<AdminPhotographers />} />
              <Route path="/admin/uploads" element={<AdminUploads />} />
              <Route path="/admin/processing" element={<AdminProcessing />} />
              <Route path="/admin/payments" element={<AdminPayments />} />
              <Route path="/admin/enquiries" element={<AdminEnquiries />} />
              <Route path="/admin/admins" element={<AdminAdmins />} />
            </Route>
            <Route element={<Gate role="photographer"><Shell variant="photographer" /></Gate>}>
              <Route path="/dashboard" element={<Buckets />} />
              <Route path="/dashboard/buckets/:id" element={<BucketDetail />} />
              <Route path="/dashboard/bookings" element={<Bookings />} />
              <Route path="/dashboard/branding" element={<Branding />} />
              <Route path="/dashboard/plan" element={<Plan />} />
              <Route path="/dashboard/plan/payments/:id" element={<PaymentResult />} />
            </Route>
            <Route path="*" element={<Home />} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  )
}
