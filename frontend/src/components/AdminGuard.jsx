import { Navigate, useLocation } from 'react-router-dom';
import useAuthStore, { isAdmin } from '../store/authStore';
import EmptyState from './EmptyState';
import { ShieldAlert } from 'lucide-react';

export default function AdminGuard({ children }) {
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const location = useLocation();

  if (!isAuthenticated) {
    return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  }
  if (!isAdmin({ user })) {
    return (
      <div className="p-6">
        <EmptyState
          icon={ShieldAlert}
          title="Admin access required"
          subtitle="This area is restricted to KinMap administrators."
          actionLabel="Back to dashboard"
          onAction={() => window.location.assign('/dashboard')}
        />
      </div>
    );
  }
  return children;
}
