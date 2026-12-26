import { forwardRef } from 'react';
import { currentInnings, formatOvers, scoreOf } from '@krikbuzz/shared';
import { startTime } from '../lib/when.js';
import { BallMark } from './BallMark.jsx';

/** Digits on hanging plates. A changed digit gets a new key, so only that plate turns over. */
function Plates({ value, label, size = '' }) {
  return (
    <span className={`plates ${size}`}>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true">
        {String(value).split('').map((ch, i, all) => (
          /\d/.test(ch)
            ? <b key={`${all.length - i}-${ch}`} className="plate">{ch}</b>
            : <i key={`${all.length - i}-${ch}`}>{ch}</i>
        ))}
      </span>
    </span>
  );
}

export const Scoreboard = forwardRef(function Scoreboard({ match, game, connection, viewers, compact, children }, ref) {
  const inn = currentInnings(game);
  const live = match.status === 'live';
  return (
    <section className={`board ${compact ? 'compact' : ''}`} ref={ref} aria-label="Scoreboard">
      <div className="board-top">
        <p>{match.venue}</p>
        <p className={`state ${connection === 'live' && live ? 'on' : ''}`}>
          {connection === 'live' ? (live ? 'Live' : match.status) : connection === 'offline' ? 'Offline' : 'Connecting'}
          {connection === 'live' && viewers > 0 && <span> · {viewers.toLocaleString('en-IN')} watching</span>}
        </p>
      </div>
      {inn ? <Innings game={game} inn={inn} abandoned={match.abandoned} /> : (
        <div className="board-empty">
          <h1>{match.title}</h1>
          <p>{match.toss ? `${match.toss}. ` : ''}{live ? 'The first ball is on its way.' : match.abandoned ? 'Match abandoned, no result.' : match.startsAt ? `Starts ${startTime(match.startsAt)}.` : 'This match has not started yet.'}</p>
        </div>
      )}
      {children}
    </section>
  );
});

function Innings({ game, inn, abandoned }) {
  const score = scoreOf(inn, game.oversPerInnings);
  const team = game.teams.find((t) => t.id === inn.battingTeam);
  const other = game.teams.find((t) => t.id === inn.bowlingTeam);
  const first = inn.number === 2 ? game.innings[0] : null;
  const over = inn.overs[inn.overs.length - 1];
  const atCrease = [inn.striker, inn.nonStriker].map((id) => inn.batting.find((b) => b.id === id)).filter(Boolean)
    .sort((a, b) => inn.batting.indexOf(a) - inn.batting.indexOf(b));
  const bowler = inn.bowling.find((b) => b.id === (inn.nextBowler ?? over?.bowler));

  let line;
  if (abandoned) line = 'Match abandoned, no result';
  else if (game.result) line = game.result.text;
  else if (inn.complete) line = `Innings over. ${other.name} need ${inn.runs + 1} to win.`;
  else if (score.target) line = `Need ${score.runsNeeded} from ${score.ballsLeft} balls`;
  else line = `v ${other.name}, first innings`;

  return (
    <>
      <h1 className="batting-team">{team.name}</h1>
      <div className="figures">
        <Plates value={`${inn.runs}/${inn.wickets}`} label={`${inn.runs} for ${inn.wickets}`} />
        <div className="overs">
          <Plates size="mini" value={formatOvers(inn.legalBalls)} label={`after ${formatOvers(inn.legalBalls)} overs`} />
          <span aria-hidden="true">overs</span>
        </div>
      </div>
      <p className="equation">{line}</p>
      <dl className="rates">
        <div><dt>Run rate</dt><dd>{score.runRate.toFixed(2)}</dd></div>
        {score.target && !inn.complete && <div><dt>Required</dt><dd>{score.requiredRate.toFixed(2)}</dd></div>}
        {first && <div><dt>{other.short}</dt><dd>{first.runs}/{first.wickets}</dd></div>}
        {inn.freeHit && !inn.complete && <div className="free-hit"><dt>Next ball</dt><dd>Free hit</dd></div>}
      </dl>
      {!inn.complete && (
        <div className="middle">
          <ul aria-label="At the crease">
            {atCrease.map((b) => (
              <li key={b.id} className={b.id === inn.striker ? 'on-strike' : ''}>
                <span>{b.name}{b.id === inn.striker && <span className="sr-only"> (on strike)</span>}</span>
                <b>{b.runs}</b> <small>({b.balls})</small>
              </li>
            ))}
          </ul>
          {bowler && !(inn.nextBowler === undefined && !inn.overInProgress && game.manual) && (
            <p className="bowler">
              <span>{bowler.name}</span>
              <b>{bowler.wickets}/{bowler.runs}</b> <small>({formatOvers(bowler.balls)})</small>
            </p>
          )}
        </div>
      )}
      {over && <ThisOver over={over} complete={!inn.overInProgress} />}
    </>
  );
}

function ThisOver({ over, complete }) {
  return (
    <div className="this-over">
      <span>{complete ? `Over ${over.over + 1}` : 'This over'}</span>
      <ol aria-label={`Over ${over.over + 1}, ${over.runs} runs`}>
        {over.balls.map((label, i) => <li key={i}><BallMark label={label} /></li>)}
      </ol>
      <b>{over.runs}</b>
    </div>
  );
}

