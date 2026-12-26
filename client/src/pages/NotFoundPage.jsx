import { Link } from 'react-router-dom';
import { useTitle } from '../lib/hooks.js';

export function NotFoundPage() {
  useTitle('Page not found | Krikbuzz Live');
  return (
    <main id="main" className="page narrow">
      <div className="empty">
        <h1>Page not found</h1>
        <p>That link doesn't lead anywhere.</p>
        <Link className="button" to="/">All matches</Link>
      </div>
    </main>
  );
}
