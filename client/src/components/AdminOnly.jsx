import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';

/** Spares fans a page they cannot use. The server checks the role on every call regardless. */
export function AdminOnly({ children }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  if (user?.role === 'admin') return children;
  return (
    <main id="main" className="page narrow">
      <div className="empty">
        <h1>For match operators</h1>
        <p>{user ? 'Your account cannot score matches.' : 'Log in with the operator account to score matches.'}</p>
        {user ? <Link className="button" to="/">All matches</Link> : <Link className="button" to="/login" state={{ from: pathname }}>Log in</Link>}
      </div>
    </main>
  );
}
