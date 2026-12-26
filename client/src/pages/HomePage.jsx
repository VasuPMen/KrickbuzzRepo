import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useTitle } from '../lib/hooks.js';

const STATUS = { live: 'Live', upcoming: 'Upcoming', completed: 'Finished', paused: 'Paused' };

export function HomePage() {
  useTitle('Matches | Krikbuzz Live');
  const [matches, setMatches] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => api('/matches')
    .then((res) => { setMatches(res.matches); setError(null); })
    .catch((err) => setError(err.message)), []);

  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <main id="main" className="page narrow home">
      <h1>Matches</h1>
      {!matches && !error && <div className="skeleton lines" role="status" aria-label="Loading matches" />}
      {error && (
        <p className="banner" role="alert">
          {error} <button type="button" className="link" onClick={load}>Try again</button>
          {!matches && <> or open the <Link to="/match/demo">last scorecard you saw</Link>.</>}
        </p>
      )}
      {matches?.length === 0 && <div className="empty"><h2>No matches today</h2><p>Check back soon.</p></div>}
      <ul>{matches?.map((m) => <li key={m.id}><MatchCard match={m} /></li>)}</ul>
    </main>
  );
}

function MatchCard({ match: m }) {
  const scoreFor = (teamId) => m.innings.find((i) => i.battingTeam === teamId);
  let line = m.venue;
  if (m.result) line = m.result;
  else if (m.score?.target) line = `${m.teams.find((t) => t.id === m.score.battingTeam).name} need ${m.score.runsNeeded} from ${m.score.ballsLeft} balls`;
  return (
    <Link to={`/match/${m.id}`} className={`match-card ${m.status}`}>
      <span className="state">{STATUS[m.status]}{m.status === 'live' && m.viewers > 0 && ` · ${m.viewers.toLocaleString('en-IN')} watching`}</span>
      {m.teams.map((t) => {
        const s = scoreFor(t.id);
        return (
          <span key={t.id} className={`team ${m.score?.battingTeam === t.id && m.status === 'live' ? 'batting' : ''}`}>
            <span>{t.name}</span>
            {s ? <b>{s.runs}/{s.wickets} <small>({s.overs})</small></b> : <small>{m.innings.length ? 'Yet to bat' : ''}</small>}
          </span>
        );
      })}
      <span className="line">{line}</span>
    </Link>
  );
}
