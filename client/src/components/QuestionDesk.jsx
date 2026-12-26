import { useState } from 'react';
import { currentInnings, nextOpenOver } from '@krikbuzz/shared';
import { api } from '../lib/api.js';
import { isTaking } from './Questions.jsx';

const SUBJECTS = [
  ['wickets', 'Wickets in an over'],
  ['runs', 'Runs in an over'],
  ['fours', 'Fours in an over'],
  ['sixes', 'Sixes in an over'],
  ['custom', 'My own question'],
];
const MIN_ANSWERS = 2;
const MAX_ANSWERS = 10;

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
  const past = (questions || []).filter((q) => q.status !== 'open');

  return (
    <>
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
        </ul>
      </section>
      <section className="desk" aria-labelledby="history-title">
        <h2 id="history-title">History</h2>
        {questions && !past.length && <p className="muted">Finished predictions appear here with their answers.</p>}
        <ul>
          {past.map((q) => (
            <li key={q.id}>
              <p><b>{q.text}</b> <span className="muted">{q.over === null ? '' : `${q.innings === 1 ? '1st' : '2nd'} innings. `}{q.status === 'void' ? 'Cancelled, no points' : q.answer === null ? `None of the answers was right (${q.result})` : `Answer: ${q.options[q.answer]}`}</span></p>
              {q.subject === 'custom' && q.status === 'settled' && (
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
    </>
  );
}

function AddQuestion({ overs, disabled, onAdd, onCancel }) {
  const [subject, setSubject] = useState(overs.length ? 'wickets' : 'custom');
  const [text, setText] = useState('');
  const [when, setWhen] = useState('');
  const [options, setOptions] = useState(['', '']);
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
          <select id="q-subject" value={subject} onChange={(e) => setSubject(e.target.value)}>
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
          <input id="q-text" value={text} required maxLength={120} autoComplete="off" onChange={(e) => setText(e.target.value)} />
        </div>
      )}
      <fieldset>
        <legend>Answers</legend>
        {!custom && <p className="muted">Type a number, a range with “-” between two numbers, or a number followed by “+” for that many or more. If no answer matches the result, nobody gets points.</p>}
        <div className="answers">
          {options.map((option, i) => (
            // The inputs hold no state of their own, so the position is a safe key.
            <div key={i} className="answer">
              <label htmlFor={`q-answer-${i}`}>Answer {i + 1}</label>
              <input id={`q-answer-${i}`} value={option} required maxLength={40} autoComplete="off" onChange={(e) => setOptions(options.map((o, n) => (n === i ? e.target.value : o)))} />
              {options.length > MIN_ANSWERS && <button type="button" className="link" aria-label={`Remove answer ${i + 1}`} onClick={() => setOptions(options.filter((o, n) => n !== i))}>Remove</button>}
            </div>
          ))}
        </div>
        <div className="actions">
          {options.length < MAX_ANSWERS && <button type="button" className="link" onClick={() => setOptions([...options, ''])}>Add an answer</button>}
        </div>
      </fieldset>
      <div className="actions">
        <button type="submit" className="button" disabled={disabled}>Ask fans</button>
        <button type="button" className="button ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
