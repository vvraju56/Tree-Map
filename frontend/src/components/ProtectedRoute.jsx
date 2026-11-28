import { Navigate, useLocation } from 'react-router-dom';
import useAuthStore from '../store/authStore';

export default function ProtectedRoute({ children }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const token = useAuthStore((s) => s.token);
  const loading = useAuthStore((s) => s.loading);
  const location = useLocation();

  if (!isAuthenticated || !token) {
    if (loading) {
      return (
        <div className="min-h-screen flex items-center justify-center" role="status" aria-label="Checking your session">
          <div className="w-9 h-9 rounded-full border-2 border-[rgba(59,130,246,.2)] border-t-[#3b82f6] animate-spin" />
        </div>
      );
    }
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }

  return children;
}
