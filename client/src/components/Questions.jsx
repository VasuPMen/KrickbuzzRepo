import { useState } from 'react';
import { Link } from 'react-router-dom';
import { nextOpenOver, overStarted } from '@krikbuzz/shared';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';

/** Can fans still answer? The server decides; this only keeps the buttons honest. */
export function isTaking(q, match, game) {
  if (q.status !== 'open' || q.closed || match.status === 'completed') return false;
  const open = nextOpenOver(game, { loop: match.loop });
  return Boolean(open) && (q.subject === 'custom' || !overStarted(open, q));
}

const ordinal = (n) => (n === 1 ? '1st' : '2nd');

export function Question({ q, matchId, setMine, online }) {
  const { user } = useAuth();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  const choose = async (option) => {
    setSending(true);
    setError(null);
    try {
      const { mine } = await api(`/matches/${matchId}/questions/${q.id}/answer`, { method: 'POST', body: { option } });
      setMine(q.id, mine);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="question" aria-labelledby={`q-${q.id}`}>
      <h2 id={`q-${q.id}`}>{q.text}</h2>
      <p className="muted">
        {q.over === null ? '' : `${ordinal(q.innings)} innings. Locks when over ${q.over + 1} starts. `}{q.points} {q.points === 1 ? 'point' : 'points'} for the right answer.
      </p>
      <div className={`buckets ${q.subject === 'custom' ? 'words' : ''}`} role="group" aria-labelledby={`q-${q.id}`}>
        {q.options.map((text, i) => (
          <button
            key={text}
            type="button"
            className={q.mine?.option === i ? 'chosen' : ''}
            aria-pressed={q.mine?.option === i}
            disabled={!user || Boolean(q.mine) || sending || !online}
            onClick={() => choose(i)}
          >
            <b>{text}</b>{q.subject !== 'custom' && <span>{q.subject}</span>}
          </button>
        ))}
      </div>
      {!user && <p><Link to="/login" state={{ from: `/match/${matchId}` }}>Log in</Link> to predict.</p>}
      {q.mine && <p className="ok" role="status">You said {q.options[q.mine.option]}. Your prediction is in.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

/** One line in "Your predictions" for a question that no longer takes answers. */
export function AnsweredQuestion({ q }) {
  const outcome = q.status === 'settled' && (q.result === null ? `, answer: ${q.options[q.answer]}` : `, there ${q.result === 1 ? 'was' : 'were'} ${q.result}`);
  return (
    <li>
      <span>{q.text}</span>
      <span>You said {q.options[q.mine.option]}{outcome}</span>
      <b className={q.mine.points ? 'won' : ''}>{{ pending: 'In play', void: 'Cancelled', scored: `+${q.mine.points}` }[q.mine.status]}</b>
    </li>
  );
}
