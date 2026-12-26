import { useState } from 'react';
import { api } from '../lib/api.js';

const EVENTS = [['dot', 'Dot'], ['four', 'Four'], ['six', 'Six'], ['wicket', 'Wicket'], ['wide', 'Wide'], ['noball', 'No-ball']];

/** Shown to admins only for convenience; the server checks the role on every call. */
export function AdminPanel({ matchId, status, onChanged, notify }) {
  const [busy, setBusy] = useState(false);
  const run = async (body, done) => {
    setBusy(true);
    try {
      const { match } = await api(`/matches/${matchId}/simulate`, { method: 'POST', body });
      onChanged(match.status);
      if (done) notify(done);
    } catch (err) {
      notify(err.message, 'bad');
    } finally {
      setBusy(false);
    }
  };
  const live = status === 'live';
  return (
    <details className="admin">
      <summary>Match controls</summary>
      <div className="admin-row" role="group" aria-label="Choose the next ball">
        <span>Next ball</span>
        {EVENTS.map(([event, label]) => (
          <button key={event} type="button" disabled={busy || !live} onClick={() => run({ action: 'ball', event })}>{label}</button>
        ))}
      </div>
      <div className="admin-row">
        <label htmlFor="speed">Seconds between balls</label>
        <select id="speed" defaultValue="" disabled={busy} onChange={(e) => run({ action: 'speed', intervalMs: Number(e.target.value) }, 'Speed changed.')}>
          <option value="" disabled>Choose</option>
          <option value="1000">1</option>
          <option value="2000">2</option>
          <option value="2500">2.5</option>
          <option value="3000">3</option>
        </select>
        {matchId !== 'demo' && (live
          ? <button type="button" disabled={busy} onClick={() => run({ action: 'stop' }, 'Match paused.')}>Pause match</button>
          : <button type="button" disabled={busy} onClick={() => run({ action: 'start' }, 'Match started.')}>Start match</button>)}
      </div>
    </details>
  );
}
