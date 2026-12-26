import { useEffect, useRef, useState } from 'react';
import { ballLabel, currentInnings, formatOvers, whoCanBowl } from '@krikbuzz/shared';
import { api } from '../lib/api.js';

const EXTRAS = [[null, 'Off the bat'], ['wide', 'Wide'], ['noball', 'No-ball'], ['bye', 'Bye'], ['legbye', 'Leg-bye']];
const HELP = {
  wide: 'Tap the runs they ran as well. 0 is a plain wide, worth 1.',
  noball: 'Tap the runs hit off the bat. 0 is a plain no-ball, worth 1.',
  bye: 'Tap how many byes they ran.',
  legbye: 'Tap how many leg-byes they ran.',
};
const DISMISSALS = [['bowled', 'Bowled'], ['caught', 'Caught'], ['lbw', 'LBW'], ['run out', 'Run out'], ['stumped', 'Stumped'], ['hit wicket', 'Hit wicket']];
const FIELDED = { caught: 'Caught by', 'run out': 'Run out by', stumped: 'Stumped by' };

/** Who can come in, and who can bowl, for the ball about to be entered. */
function lineUp(match, game) {
  const last = currentInnings(game);
  const inn = last && !last.complete ? last : null;
  const battingId = inn?.battingTeam ?? (last ? last.bowlingTeam : match.battingFirst);
  const batting = game.teams.find((t) => t.id === battingId);
  const bowling = game.teams.find((t) => t.id !== battingId);
  return {
    inn,
    batting,
    bowling,
    waiting: inn ? inn.batting.filter((b) => b.status === 'yet' || b.status === 'retired') : batting.players,
    bowlers: whoCanBowl(inn, bowling.players),
    standIns: inn?.overInProgress ? whoCanBowl(inn, bowling.players, true) : [],
  };
}

export function ScoringPad({ match, game, online, notify }) {
  const { inn, batting, bowling, waiting, bowlers, standIns } = lineUp(match, game);
  const [ends, setEnds] = useState({ striker: '', nonStriker: '' });
  const [bowlerId, setBowlerId] = useState('');
  const [retired, setRetired] = useState([]); // gone off hurt since the last ball
  const [changeBowler, setChangeBowler] = useState(false);
  const [extra, setExtra] = useState(null);
  const [wicket, setWicket] = useState(null); // null: closed
  const [sending, setSending] = useState(null); // the seq we expect to see next

  // After every ball or undo, start from what the scorecard now says.
  useEffect(() => {
    // Choices already made for this ball survive a page reload.
    const chosen = match.lineup?.after === game.lastSeq ? match.lineup : null;
    const still = (id) => (id && !chosen?.retired?.includes(id) ? id : '');
    setEnds({ striker: chosen?.strikerId || still(inn?.striker), nonStriker: chosen?.nonStrikerId || still(inn?.nonStriker) });
    setRetired(chosen?.retired || []);
    setChangeBowler(Boolean(chosen?.changeBowler));
    if (chosen?.changeBowler) setBowlerId(chosen.bowlerId || '');
    else setBowlerId(inn?.overInProgress ? inn.overs[inn.overs.length - 1].bowler : chosen?.bowlerId || '');
    setExtra(null);
    setWicket(null);
    setSending(null);
  }, [game]);

  /** Fans see each choice at once. Sent one after another, so the last choice is the one that stays. */
  const queue = useRef(Promise.resolve());
  const choose = (change) => {
    const next = { ...ends, bowlerId, retired, changeBowler, ...change };
    setEnds({ striker: next.striker, nonStriker: next.nonStriker });
    setBowlerId(next.bowlerId);
    setRetired(next.retired);
    setChangeBowler(next.changeBowler);
    const body = { after: game.lastSeq, strikerId: next.striker, nonStrikerId: next.nonStriker, bowlerId: next.bowlerId, retired: next.retired, changeBowler: next.changeBowler };
    queue.current = queue.current.then(() => api(`/matches/${match.id}/lineup`, { method: 'POST', body })).catch((err) => {
      // Overtaken by the ball itself: nothing is wrong, fans already have it.
      if (err.code !== 'OUT_OF_DATE') notify(err.message, 'bad');
    });
  };

  const nameOf = (id) => [...batting.players, ...bowling.players].find((p) => p.id === id)?.name;
  const ready = ends.striker && ends.nonStriker && ends.striker !== ends.nonStriker && bowlerId;
  const busy = sending !== null;
  const locked = !online || busy;

  const send = async (path, body) => {
    setSending(game.lastSeq);
    try {
      await api(`/matches/${match.id}/${path}`, { method: 'POST', body });
      // The live feed brings the new score back, which clears `sending`. If it is slow, do not stay stuck.
      setTimeout(() => setSending((s) => (s === game.lastSeq ? null : s)), 4000);
    } catch (err) {
      notify(err.message, 'bad');
      setSending(null);
    }
  };
  const score = (runs, out = null) => send('score', {
    after: game.lastSeq, strikerId: ends.striker, nonStrikerId: ends.nonStriker, bowlerId, runs, extra, wicket: out, retired, changeBowler,
  });

  const last = game.lastBall;
  const freeHit = Boolean(inn?.freeHit);
  const kinds = DISMISSALS.filter(([k]) => {
    if (k === 'run out') return true;
    if (freeHit || (extra && extra !== 'wide')) return false;
    return extra !== 'wide' || k === 'stumped' || k === 'hit wicket';
  });

  const staying = inn ? [inn.striker, inn.nonStriker].filter((id) => id && !retired.includes(id)) : [];
  const overBowler = inn?.overInProgress ? inn.overs.at(-1).bowler : null;
  const comeBack = (id) => {
    const free = ['striker', 'nonStriker'].filter((end) => !staying.includes(ends[end]));
    const own = inn.striker === id ? 'striker' : 'nonStriker';
    choose({ retired: retired.filter((r) => r !== id), [free.includes(own) ? own : free[0]]: id });
  };

  // Went off hurt earlier, and not chosen to come back in yet.
  const offHurt = inn ? inn.batting.filter((b) => b.status === 'retired' && !Object.values(ends).includes(b.id)) : [];
  const places = ['striker', 'nonStriker'].filter((end) => !staying.includes(ends[end]));
  const place = places.find((end) => !ends[end]) || places[0];

  const chooser = (end, label) => (
    <div>
      <div className="seat">
        <label htmlFor={end}>{label}</label>
        {staying.includes(ends[end]) && waiting.length > retired.length && (
          <button type="button" className="link" disabled={locked} aria-label={`${nameOf(ends[end])} retired hurt`} onClick={() => choose({ retired: [...retired, ends[end]], [end]: '' })}>Retired hurt</button>
        )}
      </div>
      {staying.includes(ends[end])
        ? <p className="fixed" id={end}>{nameOf(ends[end])}</p>
        : (
          <select id={end} value={ends[end]} disabled={locked} onChange={(e) => choose({ [end]: e.target.value })}>
            <option value="">Choose batter</option>
            {waiting.map((p) => <option key={p.id} value={p.id} disabled={Object.values(ends).includes(p.id) && ends[end] !== p.id}>{p.name}{p.status === 'retired' ? ' (retired hurt)' : ''}</option>)}
          </select>
        )}
    </div>
  );

  return (
    <section className="pad" aria-label="Scoring">
      {!inn && <p className="banner">{game.innings.length ? `Innings over. ${batting.name} to bat: choose the openers and the bowler.` : `${batting.name} bat first. Choose the openers and the bowler.`}</p>}
      <div className="who-plays">
        {chooser('striker', 'On strike')}
        {chooser('nonStriker', 'Other end')}
        <div className="bowling">
          <div className="seat">
            <label htmlFor="bowler">Bowler</label>
            {overBowler && !changeBowler && standIns.length > 0 && <button type="button" className="link" disabled={locked} onClick={() => choose({ changeBowler: true, bowlerId: '' })}>Change bowler</button>}
            {changeBowler && <button type="button" className="link" disabled={locked} onClick={() => choose({ changeBowler: false, bowlerId: overBowler })}>Keep {nameOf(overBowler)}</button>}
          </div>
          {overBowler && !changeBowler
            ? <p className="fixed" id="bowler">{nameOf(bowlerId)}</p>
            : (
              <select id="bowler" value={bowlerId} disabled={locked} onChange={(e) => choose({ bowlerId: e.target.value })}>
                <option value="">Choose bowler</option>
                {(changeBowler ? standIns : bowlers).map((p) => {
                  const spell = inn?.bowling.find((b) => b.id === p.id);
                  return <option key={p.id} value={p.id}>{p.name}{spell ? ` (${formatOvers(spell.balls)} overs)` : ''}</option>;
                })}
              </select>
            )}
        </div>
        <button type="button" className="button ghost" disabled={locked || !ends.striker || !ends.nonStriker} onClick={() => choose({ striker: ends.nonStriker, nonStriker: ends.striker })}>Swap ends</button>
      </div>
      {offHurt.map((b) => (
        <div key={b.id} className="off-hurt">
          <span><b>{b.name}</b> is off hurt on {b.runs} ({b.balls}).{!place && ' You can bring them back when a batter is out or retires hurt.'}</span>
          {place && <button type="button" className="button ghost" disabled={locked} aria-label={`Bring back ${b.name}`} onClick={() => choose({ [place]: b.id })}>Bring back</button>}
        </div>
      ))}
      {retired.map((id) => (
        <p key={id} className="hint">{nameOf(id)} retired hurt. <button type="button" className="link" disabled={locked} onClick={() => comeBack(id)}>Cancel</button></p>
      ))}

      <div className="extras" role="group" aria-label="Kind of ball">
        {EXTRAS.map(([value, label]) => (
          <button key={label} type="button" aria-pressed={extra === value} disabled={locked} onClick={() => { setExtra(value); setWicket(null); }}>{label}</button>
        ))}
      </div>
      <p className="hint" role="status">
        {!online ? 'Reconnecting. Scoring opens again when you are back online.'
          : !ready ? 'Choose both batters and the bowler to start scoring.'
            : HELP[extra] || (freeHit ? 'Free hit: only a run out counts.' : 'Tap the runs to score the ball.')}
      </p>

      {!wicket && (
        <div className="runs" role="group" aria-label="Runs">
          {[0, 1, 2, 3, 4, 5, 6].map((n) => (
            <button
              key={n}
              type="button"
              className={!extra || extra === 'noball' ? { 4: 'four', 6: 'six' }[n] : undefined}
              disabled={locked || !ready || (n === 0 && (extra === 'bye' || extra === 'legbye'))}
              onClick={() => score(n)}
            >
              {n}
            </button>
          ))}
          <button type="button" className="wicket" disabled={locked || !ready} onClick={() => setWicket({ kind: kinds[0][0], playerOutId: ends.striker, fielderId: '', runs: 0 })}>Wicket</button>
        </div>
      )}
      {wicket && (
        <form className="wicket-form" onSubmit={(e) => { e.preventDefault(); score(wicket.runs, { kind: wicket.kind, playerOutId: wicket.playerOutId, fielderId: wicket.fielderId }); }}>
          <h2>Wicket</h2>
          <div className="pair">
            <div>
              <label htmlFor="kind">How out</label>
              <select id="kind" value={wicket.kind} onChange={(e) => setWicket({ ...wicket, kind: e.target.value, playerOutId: ends.striker, runs: 0 })}>
                {kinds.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
            </div>
            {FIELDED[wicket.kind] && (
              <div>
                <label htmlFor="fielder">{FIELDED[wicket.kind]}</label>
                <select id="fielder" required value={wicket.fielderId} onChange={(e) => setWicket({ ...wicket, fielderId: e.target.value })}>
                  <option value="">Choose fielder</option>
                  {bowling.players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            )}
            {wicket.kind === 'run out' && (
              <>
                <div>
                  <label htmlFor="who-out">Who is out</label>
                  <select id="who-out" value={wicket.playerOutId} onChange={(e) => setWicket({ ...wicket, playerOutId: e.target.value })}>
                    {[ends.striker, ends.nonStriker].map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="completed">Runs completed</label>
                  <select id="completed" value={wicket.runs} onChange={(e) => setWicket({ ...wicket, runs: Number(e.target.value) })}>
                    {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              </>
            )}
          </div>
          <div className="actions">
            <button type="submit" className="button danger" disabled={locked}>{nameOf(wicket.kind === 'run out' ? wicket.playerOutId : ends.striker)} is out</button>
            <button type="button" className="button ghost" onClick={() => setWicket(null)}>Cancel</button>
          </div>
        </form>
      )}
      <UndoLast last={last} disabled={locked} onUndo={() => send('undo', { seq: game.lastSeq })} />
    </section>
  );
}

export function UndoLast({ last, disabled, onUndo }) {
  if (!last) return null;
  if (last.closes) {
    return (
      <div className="undo">
        <span>You ended this innings after ball {last.label}.</span>
        <button type="button" className="button ghost" disabled={disabled} onClick={onUndo}>Reopen innings</button>
      </div>
    );
  }
  return (
    <div className="undo">
      <span>Last ball {last.label}: <b>{ballLabel(last)}</b>, {last.bowler.name} to {last.striker.name}</span>
      <button type="button" className="button ghost" disabled={disabled} onClick={onUndo}>Undo last ball</button>
    </div>
  );
}
