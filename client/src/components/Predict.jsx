import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BUCKETS, BALLS_PER_OVER, currentInnings, nextOpenOver } from '@krikbuzz/shared';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { AnsweredQuestion, isTaking, Question } from './Questions.jsx';

const sameOver = (a, b) => a.game === b.game && a.innings === b.innings && a.over === b.over;

export function Predict({ matchId, match, game, settled, resync, notify, online, questions, setMyAnswer }) {
  const { user } = useAuth();
  const [mine, setMine] = useState(null);
  const [error, setError] = useState(null);
  const [sending, setSending] = useState(null);

  const load = useCallback(async () => {
    if (!user) { setMine(null); return null; }
    try {
      const res = await api(`/matches/${matchId}/predictions/me`);
      setMine(res);
      return res;
    } catch {
      return null; // the open over can still be predicted; history returns with the next refresh
    }
  }, [user, matchId]);

  // Points also change when one of this fan's answers is scored.
  const answered = questions?.filter((q) => q.mine) || [];
  const answerPoints = answered.map((q) => `${q.id}${q.mine.status}${q.mine.points}`).join();
  useEffect(() => { load(); }, [load, resync, answerPoints]);

  // An over has just been scored: if this fan predicted it, tell them how they did.
  useEffect(() => {
    if (!settled || !user) return;
    const had = mine?.predictions.some((p) => p.status === 'pending' && p.innings === settled.innings && p.game === settled.game);
    if (!had) return;
    load().then((res) => {
      const p = res?.predictions.find((x) => sameOver(x, settled));
      if (p?.status !== 'scored') return;
      const went = `Over ${p.over + 1} went for ${p.overRuns}.`;
      if (p.points === 10) notify(`${went} Spot on, 10 points!`, 'good');
      else if (p.points === 3) notify(`${went} Close, 3 points.`, 'good');
      else notify(`${went} No points this time.`);
    });
    // Runs once per scored over, with whatever predictions are held at that moment.
  }, [settled]);

  const finished = match.status === 'completed' || !match.askRuns;
  const open = finished ? null : nextOpenOver(game, { loop: match.loop });
  const inn = currentInnings(game);
  const existing = open && mine?.predictions.find((p) => sameOver(p, open));

  const choose = async (bucket) => {
    setError(null);
    setSending(bucket);
    try {
      const { prediction } = await api(`/matches/${matchId}/predictions`, {
        method: 'POST', body: { innings: open.innings, over: open.over, bucket },
      });
      setMine((m) => ({ points: 0, settled: 0, ...m, predictions: [prediction, ...(m?.predictions || [])] }));
    } catch (err) {
      setError(err.message);
      if (err.code === 'ALREADY_PREDICTED') load();
    } finally {
      setSending(null);
    }
  };

  let heading = 'Predictions are closed';
  let lock = 'This match has finished.';
  if (open) {
    const sameInnings = inn && open.game === game.game && open.innings === inn.number;
    const team = sameInnings ? game.teams.find((t) => t.id === inn.battingTeam).name : null;
    heading = `Runs in over ${open.over + 1}?`;
    if (open.game !== game.game) heading = 'Runs in the first over of the next match?';
    else if (!sameInnings && inn) heading = 'Runs in the first over of the chase?';
    const left = inn?.overInProgress ? BALLS_PER_OVER - (inn.legalBalls % BALLS_PER_OVER) : 0;
    lock = left ? `${team ? `${team} batting. ` : ''}Locks in ${left} ${left === 1 ? 'ball' : 'balls'}.` : 'Locks with the next ball.';
    if (match.status === 'upcoming') lock = 'Locks with the first ball.';
  }

  const history = mine?.predictions.filter((p) => !open || !sameOver(p, open)) || [];
  const taking = questions?.filter((q) => isTaking(q, match, game)) || [];
  const past = answered.filter((q) => !taking.includes(q));
  const nothing = match.manual && !open && !taking.length;
  if (nothing && match.status !== 'completed') {
    heading = 'No predictions right now';
    lock = 'New ones appear here as the match goes on.';
  }
  return (
    <div className="predict">
      {taking.map((q) => <Question key={q.id} q={q} matchId={matchId} setMine={setMyAnswer} online={online} />)}
      {(open || !taking.length) && (
        <>
          <h2>{heading}</h2>
          <p className="muted">{lock}</p>
        </>
      )}
      {open && (
        <>
          <div className="buckets" role="group" aria-label={heading}>
            {BUCKETS.map((b) => (
              <button
                key={b}
                type="button"
                className={existing?.bucket === b ? 'chosen' : ''}
                aria-pressed={existing?.bucket === b}
                disabled={!user || Boolean(existing) || sending !== null || !online}
                onClick={() => choose(b)}
              >
                <b>{b}</b><span>runs</span>
              </button>
            ))}
          </div>
          {!user && <p><Link to="/login" state={{ from: `/match/${matchId}` }}>Log in</Link> to predict. 10 points for the right range, 3 for the one next to it.</p>}
          {existing && <p className="ok" role="status">You said {existing.bucket}. Your prediction is in.</p>}
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}
      {user && mine && (mine.settled > 0 || history.length > 0 || past.length > 0) && (
        <section>
          <h3>Your predictions <span className="points">{mine.points} points</span></h3>
          <ul className="history">
            {past.slice(0, 6).map((q) => <AnsweredQuestion key={q.id} q={q} />)}
            {history.slice(0, 6).map((p) => (
              <li key={p.id}>
                <span>Over {p.over + 1}, {p.innings === 1 ? '1st' : '2nd'} innings</span>
                <span>You said {p.bucket}{p.overRuns !== null && `, went for ${p.overRuns}`}</span>
                <b className={p.points ? 'won' : ''}>{{ pending: 'In play', void: 'Not bowled', scored: `+${p.points}` }[p.status]}</b>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const TOP = 50; // also how many rows a live update carries

export function Leaderboard({ matchId, live, resync, game, loop, empty = 'Nobody has scored yet. Get a prediction right to go on the board.' }) {
  const { user } = useAuth();
  const [scope, setScope] = useState('all');
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    api(`/matches/${matchId}/leaderboard${scope === 'game' ? '?scope=game' : ''}`)
      .then((res) => { setRows(res.leaderboard); setFailed(false); })
      .catch(() => setFailed(true));
  }, [matchId, scope]);

  useEffect(() => { load(); }, [load, resync, game]);
  useEffect(() => {
    if (!live) return;
    // A full live update may leave this fan out, so fetch the board that has their row.
    const complete = live.length < TOP || !user || live.some((r) => r.userId === user.id);
    if (scope === 'all' && complete) setRows(live);
    else load();
  }, [live]);

  return (
    <section className="leaderboard">
      <div className="row">
        <h2>Leaderboard</h2>
        {loop && (
          <div className="switch" role="group" aria-label="Leaderboard period">
            <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>All time</button>
            <button type="button" aria-pressed={scope === 'game'} onClick={() => setScope('game')}>This match</button>
          </div>
        )}
      </div>
      {!rows && !failed && <div className="skeleton lines" aria-label="Loading leaderboard" role="status" />}
      {failed && !rows && <p className="error">The leaderboard did not load. <button type="button" className="link" onClick={load}>Try again</button></p>}
      {rows?.length === 0 && <p className="muted">{empty}</p>}
      {rows?.length > 0 && (
        <ol>
          {rows.filter((r, i) => i < TOP || r.userId === user?.id).map((r) => (
            <li key={r.userId} className={r.userId === user?.id ? 'me' : ''}>
              <span className={`rank ${r.points ? { 1: 'gold', 2: 'silver', 3: 'bronze' }[r.rank] || '' : ''}`}>{r.rank}</span>
              <span>{r.name}{r.userId === user?.id && ' (you)'}<small>{r.correct} of {r.predictions} spot on</small></span>
              <b>{r.points}</b>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
