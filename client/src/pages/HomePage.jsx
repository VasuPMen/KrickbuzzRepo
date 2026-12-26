import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Crest } from '../components/Crest.jsx';
import { Bowled, Stadium } from '../components/Stadium.jsx';
import { api, storage } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useTitle } from '../lib/hooks.js';
import { startTime } from '../lib/when.js';

const STATUS = { live: 'Live', paused: 'Paused' }; // the group heading says the rest

const GROUPS = [['Live', ['live', 'paused']], ['Upcoming', ['upcoming']], ['Finished', ['completed']]];

export function HomePage() {
  useTitle('Krikbuzz Live');
  const { user } = useAuth();
  const operator = user?.role === 'admin';
  const last = storage.get('kb:last');
  const [matches, setMatches] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => api('/matches')
    .then((res) => { setMatches(res.matches.filter((m) => m.manual)); setError(null); })
    .catch((err) => setError(err.message)), []);

  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <main id="main" className="home">
      <div className="hero">
        <Stadium />
        <Bowled />
        <div className="hero-in">
          <h1>Matches</h1>
          {operator && <Link className="button big" to="/operate/new">Create match</Link>}
        </div>
      </div>
      <div className="page">
      {!matches && !error && <div className="skeleton lines" role="status" aria-label="Loading matches" />}
      {error && (
        <p className="banner" role="alert">
          {error} <button type="button" className="link" onClick={load}>Try again</button>
          {!matches && last && <> or open the <Link to={`/match/${last}`}>last scorecard you saw</Link>.</>}
        </p>
      )}
      {matches?.length === 0 && (
        <div className="empty">
          <h2>No live match right now</h2>
          <p>{operator ? 'Create a match and add the players. Fans will see it here straight away.' : 'Matches appear here as soon as they are set up. Check back soon.'}</p>
        </div>
      )}
      {GROUPS.map(([title, statuses]) => {
        const rows = (matches || []).filter((m) => statuses.includes(m.status));
        return rows.length > 0 && (
          <section key={title} aria-labelledby={`group-${title}`}>
            <h2 id={`group-${title}`}>{title}</h2>
            <ul className="cards">{rows.map((m) => (
              <li key={m.id}>
                <MatchCard match={m} to={operator ? `/operate/${m.id}` : `/match/${m.id}`} />
                {operator && <p className="operate-links"><Link to={`/operate/${m.id}`}>{{ completed: 'Manage match', upcoming: 'Toss and start' }[m.status] || 'Score this match'}</Link>
                  {m.status === 'upcoming' && <Link to={`/operate/${m.id}/edit`}>Edit</Link>}</p>}
              </li>
            ))}</ul>
          </section>
        );
      })}
      </div>
    </main>
  );
}

function MatchCard({ match: m, to }) {
  const scoreFor = (teamId) => m.innings.find((i) => i.battingTeam === teamId);
  let line = m.venue;
  if (m.status === 'upcoming' && m.startsAt) line = `Starts ${startTime(m.startsAt)}, ${m.venue}`;
  if (m.result) line = m.result;
  else if (m.score?.target) line = `${m.teams.find((t) => t.id === m.score.battingTeam).name} need ${m.score.runsNeeded} from ${m.score.ballsLeft} balls`;
  return (
    <Link to={to} className={`match-card ${m.status}`}>
      {STATUS[m.status] && <span className="state">{STATUS[m.status]}{m.status === 'live' && m.viewers > 0 && ` · ${m.viewers.toLocaleString('en-IN')} watching`}</span>}
      {m.teams.map((t) => {
        const s = scoreFor(t.id);
        return (
          <span key={t.id} className={`team ${m.score?.battingTeam === t.id && m.status === 'live' ? 'batting' : ''}`}>
            <Crest teams={m.teams} id={t.id} size={38} />
            <span>{t.name}</span>
            {s ? <b>{s.runs}/{s.wickets} <small>({s.overs})</small></b> : <small>{m.innings.length ? 'Yet to bat' : ''}</small>}
          </span>
        );
      })}
      <span className="line">{line}</span>
    </Link>
  );
}
