import { useState } from 'react';
import { currentInnings, nextOpenOver } from '@krikbuzz/shared';
import { api } from '../lib/api.js';
import { isTaking } from './Questions.jsx';

const SUBJECTS = [
  ['wickets', 'Wickets in an over', ['0', '1', '2+']],
  ['runs', 'Runs in an over', ['0-5', '6-10', '11+']],
  ['fours', 'Fours in an over', ['0', '1', '2+']],
  ['sixes', 'Sixes in an over', ['0', '1', '2+']],
  ['custom', 'My own question', ['Yes', 'No']],
];
const defaults = (subject) => SUBJECTS.find(([s]) => s === subject)[2];

/** Every over that has not started: the rest of this innings, then the next one. */
function oversLeft(game) {
  const open = nextOpenOver(game, { loop: false });
  if (!open) return [];
  const list = [];
  for (let innings = open.innings; innings <= 2; innings += 1) {
    for (let over = innings === open.innings ? open.over : 0; over < game.oversPerInnings; over += 1) list.push({ innings, over });
  }
  return list;
}

/** Where the operator adds predictions, and gives the answer to their own questions. */
export function QuestionDesk({ match, game, questions, online, notify }) {
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const overs = match.status === 'completed' ? [] : oversLeft(game);
  const canAsk = overs.length > 0 || Boolean(currentInnings(game) && !game.complete && match.status !== 'completed');

  const call = async (path, options, done) => {
    setBusy(true);
    try {
      await api(`/matches/${match.id}/${path}`, { method: 'POST', ...options });
      if (done) notify(done, 'good');
      return true;
    } catch (err) {
      notify(err.message, 'bad');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const disabled = busy || !online;
  const active = (questions || []).filter((q) => q.status === 'open');
  const settled = (questions || []).filter((q) => q.status === 'settled').slice(0, 5);

  return (
    <section className="desk" aria-labelledby="desk-title">
      <div className="row">
        <h2 id="desk-title">Predictions for fans</h2>
        {canAsk && !adding && <button type="button" className="button" disabled={disabled} onClick={() => setAdding(true)}>Add prediction</button>}
      </div>
      {adding && canAsk && (
        <AddQuestion
          overs={overs}
          disabled={disabled}
          onCancel={() => setAdding(false)}
          onAdd={async (body) => { if (await call('questions', { body }, 'Fans can answer it now.')) setAdding(false); }}
        />
      )}
      {match.status !== 'completed' && (
        <label className="check">
          <input type="checkbox" checked={match.askRuns} disabled={disabled} onChange={(e) => call('ask-runs', { body: { on: e.target.checked } })} />
          Also ask “Runs in the over?” before every over
        </label>
      )}
      {questions && !active.length && !adding && <p className="muted">No predictions are waiting. Add one and fans see it straight away.</p>}
      <ul>
        {active.map((q) => (
          <li key={q.id}>
            <p><b>{q.text}</b> <span className="muted">{q.over === null ? '' : `${q.innings === 1 ? '1st' : '2nd'} innings. `}{q.points} points. {isTaking(q, match, game) ? 'Taking answers' : 'Closed to fans'}</span></p>
            {q.subject === 'custom' ? (
              <div className="actions" role="group" aria-label={`Right answer to ${q.text}`}>
                <span className="muted">Right answer:</span>
                {q.options.map((text, i) => (
                  <button key={text} type="button" className="button ghost" disabled={disabled} onClick={() => call(`questions/${q.id}/settle`, { body: { option: i } }, `Points given for “${text}”.`)}>{text}</button>
                ))}
              </div>
            ) : <p className="muted">Answers: {q.options.join(', ')}. Scored from your balls when the over ends.</p>}
            <div className="actions">
              {q.subject === 'custom' && isTaking(q, match, game) && <button type="button" className="link" disabled={disabled} onClick={() => call(`questions/${q.id}/close`, {})}>Stop taking answers</button>}
              <button type="button" className="link" disabled={disabled} onClick={() => call(`questions/${q.id}`, { method: 'DELETE' }, 'Prediction removed.')}>Remove</button>
            </div>
          </li>
        ))}
        {settled.map((q) => (
          <li key={q.id}>
            <p><b>{q.text}</b> <span className="muted">Answer: {q.options[q.answer]}</span></p>
            {q.subject === 'custom' && (
              <div className="actions" role="group" aria-label={`Change the answer to ${q.text}`}>
                <span className="muted">Change to:</span>
                {q.options.map((text, i) => i !== q.answer && (
                  <button key={text} type="button" className="link" disabled={disabled} onClick={() => call(`questions/${q.id}/settle`, { body: { option: i } }, `Points now go to “${text}”.`)}>{text}</button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function AddQuestion({ overs, disabled, onAdd, onCancel }) {
  const [subject, setSubject] = useState(overs.length ? 'wickets' : 'custom');
  const [text, setText] = useState('');
  const [when, setWhen] = useState('');
  const [options, setOptions] = useState(defaults(overs.length ? 'wickets' : 'custom'));
  const [points, setPoints] = useState('10');
  const custom = subject === 'custom';
  // The chosen over may have started while the form was open: fall back to the next one.
  const chosen = overs.find((o) => `${o.innings}:${o.over}` === when) || overs[0];

  const submit = (event) => {
    event.preventDefault();
    onAdd({ subject, options, points: Number(points), ...(custom ? { text } : chosen) });
  };
  return (
    <form className="ask-form" onSubmit={submit}>
      <div className="pair">
        <div>
          <label htmlFor="q-subject">Ask about</label>
          <select id="q-subject" value={subject} onChange={(e) => { setSubject(e.target.value); setOptions(defaults(e.target.value)); }}>
            {SUBJECTS.filter(([s]) => s === 'custom' || overs.length).map(([s, label]) => <option key={s} value={s}>{label}</option>)}
          </select>
        </div>
        {!custom && (
          <div>
            <label htmlFor="q-over">Which over</label>
            <select id="q-over" value={`${chosen.innings}:${chosen.over}`} onChange={(e) => setWhen(e.target.value)}>
              {overs.map((o, i) => <option key={`${o.innings}:${o.over}`} value={`${o.innings}:${o.over}`}>{`Over ${o.over + 1}, ${o.innings === 1 ? '1st' : '2nd'} innings${i ? '' : ' (next)'}`}</option>)}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="q-points">Points</label>
          <select id="q-points" value={points} onChange={(e) => setPoints(e.target.value)}>
            {['5', '10', '20', '50'].map((n) => <option key={n}>{n}</option>)}
          </select>
        </div>
      </div>
      {custom && (
        <div>
          <label htmlFor="q-text">Question</label>
          <input id="q-text" value={text} required maxLength={120} autoComplete="off" placeholder="Who will win the match?" onChange={(e) => setText(e.target.value)} />
        </div>
      )}
      <fieldset>
        <legend>Answers</legend>
        {!custom && <p className="muted">Use a number (1), a range (0-5), and end with a number and up (11+).</p>}
        <div className="answers">
          {options.map((option, i) => (
            // Answers are only ever added or removed at the end, so the position identifies them.
            <input key={i} aria-label={`Answer ${i + 1}`} value={option} required maxLength={40} autoComplete="off" onChange={(e) => setOptions(options.map((o, n) => (n === i ? e.target.value : o)))} />
          ))}
        </div>
        <div className="actions">
          {options.length < 6 && <button type="button" className="link" onClick={() => setOptions([...options, ''])}>Add an answer</button>}
          {options.length > 2 && <button type="button" className="link" onClick={() => setOptions(options.slice(0, -1))}>Remove the last</button>}
        </div>
      </fieldset>
      <div className="actions">
        <button type="submit" className="button" disabled={disabled}>Ask fans</button>
        <button type="button" className="button ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
