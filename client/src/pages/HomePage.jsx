import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Crest } from '../components/Crest.jsx';
import { Ground } from '../components/Ground.jsx';
import { Tabs } from '../components/Tabs.jsx';
import { api, storage } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { useTitle } from '../lib/hooks.js';
import { kitOf } from '../lib/kit.js';
import { startTime } from '../lib/when.js';

const STATUS = { live: 'Live', paused: 'Paused' }; // the section's tab says the rest

const GROUPS = [
  { id: 'live', label: 'Live', statuses: ['live', 'paused'] },
  { id: 'upcoming', label: 'Upcoming', icon: 'clock', statuses: ['upcoming'] },
  { id: 'finished', label: 'Finished', icon: 'card', statuses: ['completed'] },
];
let lastShown = null; // so Back from a match returns to the section it was opened from

export function HomePage() {
  useTitle('Krikbuzz Live');
  const { user } = useAuth();
  const operator = user?.role === 'admin';
  const last = storage.get('kb:last');
  const [matches, setMatches] = useState(null);
  const [error, setError] = useState(null);
  const [params, setParams] = useSearchParams();

  const load = useCallback(() => api('/matches')
    .then((res) => { setMatches(res.matches.filter((m) => m.manual)); setError(null); })
    .catch((err) => setError(err.message)), []);

  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5000);
    return () => clearInterval(t);
  }, [load]);

  const rowsOf = (group) => (matches || []).filter((m) => group.statuses.includes(m.status));
  const groups = GROUPS.filter((g) => rowsOf(g).length); // a section appears once it has a match
  const wanted = params.get('show') ?? lastShown;
  const shown = groups.find((g) => g.id === wanted) ?? groups[0];
  const show = (id) => { lastShown = id; setParams({ show: id }, { replace: true }); };

  return (
    <main id="main" className="home">
      <div className="hero">
        <Ground />
        <div className="hero-in">
          <h1>Matches</h1>
          {operator && <Link className="button big" to="/operate/new">Create match</Link>}
        </div>
      </div>
      <div className="page">
      {shown && <Tabs className="shows" label="Matches" tabs={groups} active={shown.id} onChange={show} />}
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
      {shown && (
        <section id={`panel-${shown.id}`} className={`group ${shown.id}`} role="tabpanel" aria-labelledby={`tab-${shown.id}`}>
          <ul className="cards">{rowsOf(shown).map((m) => (
            <li key={m.id} className={`match-card ${m.status}`} style={sides(m.teams)}>
              <MatchCard match={m} to={operator ? `/operate/${m.id}` : `/match/${m.id}`} />
              {operator && <OperatorLinks match={m} onDeleted={() => { setMatches((all) => all.filter((x) => x.id !== m.id)); load(); }} />}
            </li>
          ))}</ul>
        </section>
      )}
      </div>
    </main>
  );
}

/** What the operator can do with a match. Deleting asks first, in the card itself, so it is clear which match goes. */
function OperatorLinks({ match: m, onDeleted }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/matches/${m.id}`, { method: 'DELETE' });
      onDeleted();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  if (asking) {
    return (
      <div className="operate-links" role="group" aria-label={`Delete ${m.teams[0].name} v ${m.teams[1].name}`}>
        <p><b>Delete {m.teams[0].name} v {m.teams[1].name}?</b> Its score, predictions and chat are deleted for everyone. This can't be undone.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="button" className="button danger" disabled={busy} onClick={remove}>Yes, delete</button>
        <button type="button" className="button ghost" disabled={busy} autoFocus onClick={() => { setAsking(false); setError(null); }}>Cancel</button>
      </div>
    );
  }
  return (
    <div className="operate-links">
      {m.status !== 'completed' && <Link to={`/operate/${m.id}`}>{m.status === 'upcoming' ? 'Toss and start' : 'Score this match'}</Link>}
      {m.status === 'upcoming' && <Link to={`/operate/${m.id}/edit`}>Edit</Link>}
      <button type="button" className="delete" onClick={() => setAsking(true)}>Delete match</button>
    </div>
  );
}

/** The live card is split between the two teams' colours. */
const sides = (teams) => ({ '--first': kitOf(teams, teams[0].id)['--kit'], '--second': kitOf(teams, teams[1].id)['--kit'] });

function MatchCard({ match: m, to }) {
  const scoreFor = (teamId) => m.innings.find((i) => i.battingTeam === teamId);
  let line = m.venue;
  if (m.status === 'upcoming' && m.startsAt) line = `Starts ${startTime(m.startsAt)}, ${m.venue}`;
  if (m.result) line = m.result;
  else if (m.score?.target) line = `${m.teams.find((t) => t.id === m.score.battingTeam).name} need ${m.score.runsNeeded} from ${m.score.ballsLeft} balls`;
  return (
    <Link to={to} className="fixture">
      {m.status !== 'completed' && <Ground />}
      {STATUS[m.status] && <span className="state">{STATUS[m.status]}{m.status === 'live' && m.viewers > 0 && ` · ${m.viewers.toLocaleString('en-IN')} watching`}</span>}
      {m.teams.map((t) => {
        const s = scoreFor(t.id);
        return (
          <span key={t.id} className="team">
            <Crest teams={m.teams} id={t.id} size={38} />
            <span className="name">{t.name}</span>
            {s ? <b>{s.runs}/{s.wickets} <small>({s.overs})</small></b> : <small>{m.innings.length ? 'Yet to bat' : ''}</small>}
          </span>
        );
      })}
      <span className="line">{line}</span>
    </Link>
  );
}
