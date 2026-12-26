import { useState } from 'react';

export const namesIn = (text) => text.split(/[\n,]/).map((n) => n.trim()).filter(Boolean);
export const hasLineups = (teams) => teams.every((t) => t.players.length >= 2);

/** Add or correct both teams' players. Open until the first ball, also after the match has started. */
export function Lineups({ teams, disabled, onSave, onCancel }) {
  const [text, setText] = useState(() => teams.map((t) => t.players.map((p) => p.name).join('\n')));
  return (
    <form className="pad" onSubmit={async (e) => { e.preventDefault(); if (await onSave(text.map(namesIn))) onCancel?.(); }}>
      <h2>Lineups</h2>
      <p>Fans see the players as soon as you save. You can change them until the first ball.</p>
      <div className="pair">
        {teams.map((t, side) => (
          <div key={t.id}>
            <label htmlFor={`lineup-${side}`}>{t.name} players, one on each line</label>
            <textarea id={`lineup-${side}`} required rows={11} value={text[side]} aria-describedby={`lineup-count-${side}`} onChange={(e) => setText(text.map((old, i) => (i === side ? e.target.value : old)))} />
            <small id={`lineup-count-${side}`}>{namesIn(text[side]).length} of 11 players added. At least 2 are needed.</small>
          </div>
        ))}
      </div>
      <div className="actions">
        <button type="submit" className="button" disabled={disabled}>Save lineups</button>
        {onCancel && <button type="button" className="button ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
