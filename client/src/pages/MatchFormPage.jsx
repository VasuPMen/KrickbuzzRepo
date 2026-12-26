import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AdminOnly } from '../components/AdminOnly.jsx';
import { namesIn } from '../components/Lineups.jsx';
import { api } from '../lib/api.js';
import { useTitle } from '../lib/hooks.js';
import { fromInput, toInput } from '../lib/when.js';

const EMPTY = { venue: '', overs: '20', starts: '', upcoming: false, teams: [{ name: '', short: '', players: '' }, { name: '', short: '', players: '' }] };

/** Create a match, or correct its details before it starts. */
export function MatchFormPage() {
  return <AdminOnly><MatchForm /></AdminOnly>;
}

function MatchForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useState(id ? null : EMPTY);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useTitle(`${id ? 'Edit match' : 'Create match'} | Krikbuzz Live`);

  useEffect(() => {
    if (!id) return;
    api(`/matches/${id}`).then(({ match }) => setForm({
      venue: match.venue,
      overs: String(match.oversPerInnings),
      starts: toInput(match.startsAt),
      upcoming: true, // only a match that has not started can be edited
      teams: match.teams.map((t) => ({ name: t.name, short: t.short, players: t.players.map((p) => p.name).join('\n'), saved: t.players.map((p) => p.name) })),
    })).catch((err) => setError(err.message));
  }, [id]);

  const setTeam = (side, change) => setForm((f) => ({ ...f, teams: f.teams.map((t, i) => (i === side ? { ...t, ...change } : t)) }));
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { match } = await api(id ? `/matches/${id}` : '/matches', {
        method: id ? 'PUT' : 'POST',
        body: {
          venue: form.venue,
          oversPerInnings: Number(form.overs),
          upcoming: form.upcoming,
          startsAt: form.upcoming ? fromInput(form.starts) : null,
          // Players are hidden for an upcoming match, so a lineup already saved stays as it is.
          teams: form.teams.map((t) => ({ name: t.name, short: t.short, players: form.upcoming ? t.saved || [] : namesIn(t.players) })),
        },
      });
      navigate(`/operate/${match.id}`, { replace: true });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <main id="main" className="page operate">
      <h1>{id ? 'Edit match' : 'Create match'}</h1>
      {!form && !error && <div className="skeleton lines" role="status" aria-label="Loading match" />}
      {form && (
        <form className="match-form" onSubmit={submit}>
          <label className="check">
            <input type="checkbox" checked={form.upcoming} onChange={(e) => setForm({ ...form, upcoming: e.target.checked })} />
            <span>Upcoming match<small>Add the players later on the Scoring page, before or after the match starts.</small></span>
          </label>
          <div className="pair">
            {form.teams.map((team, side) => (
              <fieldset key={side}>
                <legend>{side ? 'Second team' : 'First team'}</legend>
                <div className="name-row">
                  <div>
                    <label htmlFor={`name-${side}`}>Team name</label>
                    <input id={`name-${side}`} value={team.name} required maxLength={40} autoComplete="off" onChange={(e) => setTeam(side, { name: e.target.value })} />
                  </div>
                  <div>
                    <label htmlFor={`short-${side}`}>Short name</label>
                    <input id={`short-${side}`} value={team.short} maxLength={5} autoComplete="off" placeholder="Auto" onChange={(e) => setTeam(side, { short: e.target.value.toUpperCase() })} />
                  </div>
                </div>
                {!form.upcoming && (
                  <>
                    <label htmlFor={`players-${side}`}>Players, one on each line</label>
                    <textarea id={`players-${side}`} value={team.players} required rows={11} aria-describedby={`count-${side}`} onChange={(e) => setTeam(side, { players: e.target.value })} />
                    <small id={`count-${side}`}>{namesIn(team.players).length} of 11 players added. At least 2 are needed. No lineup yet? Tick "Upcoming match" above.</small>
                  </>
                )}
              </fieldset>
            ))}
          </div>
          <div className="pair">
            <div>
              <label htmlFor="venue">Venue</label>
              <input id="venue" value={form.venue} required maxLength={80} autoComplete="off" onChange={(e) => setForm({ ...form, venue: e.target.value })} />
            </div>
            <div>
              <label htmlFor="overs">Overs for each team</label>
              <input id="overs" type="number" inputMode="numeric" min={1} max={50} required value={form.overs} onChange={(e) => setForm({ ...form, overs: e.target.value })} />
            </div>
            {form.upcoming && <div>
              <label htmlFor="starts">Start date and time</label>
              <input id="starts" type="datetime-local" value={form.starts} min={id ? undefined : toInput(new Date())} aria-describedby="starts-help" onChange={(e) => setForm({ ...form, starts: e.target.value })} />
              <small id="starts-help">The match goes live by itself at this time. You can also start it earlier. Leave it empty if the time is not decided yet.</small>
            </div>}
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions">
            <button type="submit" className="button" disabled={busy}>{id ? 'Save changes' : 'Create match'}</button>
            <Link className="button ghost" to={id ? `/operate/${id}` : '/'}>Cancel</Link>
          </div>
        </form>
      )}
      {!form && error && <p className="error" role="alert">{error}</p>}
    </main>
  );
}
