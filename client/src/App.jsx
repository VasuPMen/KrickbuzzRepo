import { Link, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Icon } from './components/Icon.jsx';
import { useAuth } from './lib/auth.jsx';
import { backFrom } from './lib/back.js';
import { useNewVersion } from './lib/update.js';
import { AuthPage } from './pages/AuthPage.jsx';
import { HomePage } from './pages/HomePage.jsx';
import { MatchFormPage } from './pages/MatchFormPage.jsx';
import { MatchPage } from './pages/MatchPage.jsx';
import { NotFoundPage } from './pages/NotFoundPage.jsx';
import { OperatePage } from './pages/OperatePage.jsx';

export function App() {
  const stale = useNewVersion(useLocation().pathname);
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <Header />
      {stale && (
        <p className="new-version" role="status">
          Krikbuzz Live has been updated. <button type="button" className="link" onClick={() => window.location.reload()}>Refresh</button>
        </p>
      )}
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/match/:id" element={<MatchPage />} />
        <Route path="/operate/new" element={<MatchFormPage key="new" />} />
        <Route path="/operate/:id" element={<OperatePage />} />
        <Route path="/operate/:id/edit" element={<MatchFormPage key="edit" />} />
        <Route path="/login" element={<AuthPage key="login" mode="login" />} />
        <Route path="/signup" element={<AuthPage key="signup" mode="signup" />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </>
  );
}

function Header() {
  const { user, logout } = useAuth();
  const { pathname, state } = useLocation();
  const navigate = useNavigate();
  const back = backFrom(pathname, state);
  const from = pathname.startsWith('/match') ? pathname : '/';
  const leave = () => {
    if (pathname.startsWith('/operate')) navigate('/'); // nothing to see there once logged out
    logout();
  };
  return (
    <header className="top">
      {back && <Link to={back} className="back"><Icon name="back" /><span>Back</span></Link>}
      <Link to="/" className="brand" aria-label="Krikbuzz Live, all matches">
        <img src="/icon.svg" alt="" width="26" height="26" />
        Krikbuzz <span>Live</span>
      </Link>
      <nav aria-label="Account">
        {user ? (
          <>
            <span className="who"><i aria-hidden="true">{[...user.name.trim()][0]?.toUpperCase()}</i><span>{user.name}</span>{user.role === 'admin' && <b className="tag">admin</b>}</span>
            <button type="button" className="logout" onClick={leave}><Icon name="logout" /><span>Log out</span></button>
          </>
        ) : (
          <Link to="/login" state={{ from }} className="button small">Log in</Link>
        )}
      </nav>
    </header>
  );
}
