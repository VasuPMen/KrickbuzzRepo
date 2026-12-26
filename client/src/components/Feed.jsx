import { memo, useMemo, useState } from 'react';
import { ballLabel } from '@krikbuzz/shared';
import { Squads } from './Squads.jsx';
import { BallMark } from './BallMark.jsx';

const OVERS = 3; // shown at first, and added by each press of Show more

const BallRow = memo(function BallRow({ ball }) {
  return (
    <li className={`ball-row ${ball.wicket ? 'is-wicket' : ball.boundary === 6 ? 'is-six' : ball.boundary === 4 ? 'is-four' : ''}`}>
      <span className="ball-no">{ball.label}</span>
      <BallMark label={ballLabel(ball)} large />
      <div>
        <p className="who-to-whom">{ball.bowler.name} to {ball.striker.name}</p>
        {ball.commentary
          ? <p className="line">{ball.commentary.text}{ball.commentary.source === 'ai' && <abbr className="ai" title="Written by AI from this ball's data">AI</abbr>}</p>
          : <p className="line waiting"><span className="sr-only">Commentary on its way</span></p>}
      </div>
    </li>
  );
});

function SummaryCard({ summary, team }) {
  return (
    <article className="summary">
      <h3>{team} innings in brief</h3>
      <p>{summary.headline}</p>
      <ul>{summary.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
      {summary.source === 'ai' && <small>Written by AI from the scorecard</small>}
    </article>
  );
}

export function Feed({ balls, game, summaries, status }) {
  const [shown, setShown] = useState(OVERS);
  const overs = useMemo(() => {
    const groups = [];
    for (let i = balls.length - 1; i >= 0; i -= 1) {
      const ball = balls[i];
      const key = `${ball.innings}.${ball.over}`;
      if (groups[groups.length - 1]?.key !== key) {
        if (groups.length === shown) break;
        groups.push({ key, last: ball, balls: [] });
      }
      groups[groups.length - 1].balls.push(ball);
    }
    return groups;
  }, [balls, shown]);
  const name = (id) => game.teams.find((t) => t.id === id)?.name;
  const more = balls[0] !== overs.at(-1)?.balls.at(-1);
  const previous = summaries.find((s) => s.game === game.game - 1 && s.innings === 2);

  if (!balls.length) {
    return (
      <>
        <div className="empty">
          <h2>No balls yet</h2>
          <p>{status === 'live' ? 'Commentary starts with the first ball.' : 'Ball-by-ball commentary will appear here when play starts.'}</p>
        </div>
        <Squads teams={game.teams} />
      </>
    );
  }
  return (
    <div className="feed">
      <h2 className="sr-only">Ball by ball</h2>
      {overs.map(({ key, last, balls: rows }) => {
        const inn = game.innings[last.innings - 1];
        const over = inn?.overs[last.over];
        const summary = last.inningsComplete && summaries.find((s) => s.game === last.game && s.innings === last.innings);
        return (
          <section key={key} className="over">
            {summary && <SummaryCard summary={summary} team={name(last.battingTeam)} />}
            <h3 className="over-head">
              <span>Over {last.over + 1}</span>
              <span>{over?.runs} {over?.runs === 1 ? 'run' : 'runs'}</span>
              <span>{last.battingTeam} {last.score.runs}/{last.score.wickets}</span>
            </h3>
            <ol>{rows.map((b) => <BallRow key={b.seq} ball={b} />)}</ol>
          </section>
        );
      })}
      {more
        ? <button type="button" className="button ghost wide" onClick={() => setShown((n) => n + OVERS)}>Show more</button>
        : previous && <SummaryCard summary={previous} team={`Last match: ${name(previous.battingTeam)}`} />}
    </div>
  );
}
