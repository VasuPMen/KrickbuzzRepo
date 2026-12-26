import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';

/** Spares fans a page they cannot use. The server checks the role on every call regardless. */
export function AdminOnly({ children }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  if (user?.role === 'admin') return children;
  if (user) return <Navigate to="/" replace />;
  return (
    <main id="main" className="page narrow">
      <div className="empty">
        <h1>For match operators</h1>
        <p>Log in with the operator account to score matches.</p>
        <Link className="button" to="/login" state={{ from: pathname }}>Log in</Link>
      </div>
    </main>
  );
}
