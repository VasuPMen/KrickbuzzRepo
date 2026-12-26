import { useState } from 'react';
import { api } from '../lib/api.js';

const EVENTS = [['dot', 'Dot'], ['four', 'Four'], ['six', 'Six'], ['wicket', 'Wicket'], ['wide', 'Wide'], ['noball', 'No-ball']];

/** For the simulated demo only. Shown to admins only for convenience; the server checks the role on every call. */
export function AdminPanel({ matchId, status, onChanged, notify }) {
  const [busy, setBusy] = useState(false);
  const run = async (body) => {
    setBusy(true);
    try {
      const { match } = await api(`/matches/${matchId}/simulate`, { method: 'POST', body });
      onChanged(match.status);
    } catch (err) {
      notify(err.message, 'bad');
    } finally {
      setBusy(false);
    }
  };
  const live = status === 'live';
  return (
    <details className="admin">
      <summary>Demo controls</summary>
      <div className="admin-row" role="group" aria-label="Choose the next ball">
        <span>Next ball</span>
        {EVENTS.map(([event, label]) => (
          <button key={event} type="button" disabled={busy || !live} onClick={() => run({ action: 'ball', event })}>{label}</button>
        ))}
      </div>
    </details>
  );
}
