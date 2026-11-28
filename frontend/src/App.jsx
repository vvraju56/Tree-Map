import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Landing from './pages/Landing';
import ProtectedRoute from './components/ProtectedRoute';
import AdminGuard from './components/AdminGuard';
import PageSkeleton from './components/Skeleton';
import useAuthStore from './store/authStore';

const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Trees = lazy(() => import('./pages/Trees'));
const TreeEditor = lazy(() => import('./pages/TreeEditor'));
const Connect = lazy(() => import('./pages/Connect'));
const Admin = lazy(() => import('./pages/Admin'));
const Settings = lazy(() => import('./pages/Settings'));
const PublicTree = lazy(() => import('./pages/PublicTree'));
const InviteAccept = lazy(() => import('./pages/InviteAccept'));

function RouteFallback() {
  return (
    <div className="min-h-screen px-4 sm:px-8 py-10 relative">
      <div className="max-w-[1400px] mx-auto relative z-10">
        <PageSkeleton cards={4} />
      </div>
    </div>
  );
}

export default function App() {
  const initAuth = useAuthStore((s) => s.initAuth);

  useEffect(() => { initAuth(); }, [initAuth]);

  return (
    <BrowserRouter>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/public/:slug" element={<PublicTree />} />
          <Route path="/shared/:slug" element={<PublicTree />} />
          <Route path="/public/preview/:slug" element={<PublicTree preview />} />
          <Route path="/invite/:token" element={<InviteAccept />} />
          <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
          <Route path="/trees" element={<ProtectedRoute><Trees /></ProtectedRoute>} />
          <Route path="/trees/:id" element={<ProtectedRoute><TreeEditor /></ProtectedRoute>} />
          <Route path="/connect" element={<ProtectedRoute><Connect /></ProtectedRoute>} />
          <Route path="/admin" element={<ProtectedRoute><AdminGuard><Admin /></AdminGuard></ProtectedRoute>} />
          <Route path="/settings" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
