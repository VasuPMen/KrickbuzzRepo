import { Crest } from './Crest.jsx';
import { Squads } from './Squads.jsx';
import { kitOf } from '../lib/kit.js';
import { economy, formatOvers, runRate, strikeRate } from '@krikbuzz/shared';

export function Scorecard({ game }) {
  if (!game.innings.length) {
    return (
      <>
        <div className="empty"><h2>No scorecard yet</h2><p>It fills in from the first ball.</p></div>
        <Squads teams={game.teams} />
      </>
    );
  }
  const team = (id) => game.teams.find((t) => t.id === id);
  return (
    <div className="scorecard">
      {game.result && <p className="result">{game.result.text}</p>}
      {[...game.innings].reverse().map((inn) => (
        <InningsCard key={inn.number} inn={inn} teams={game.teams} batting={team(inn.battingTeam)} bowling={team(inn.bowlingTeam)} />
      ))}
    </div>
  );
}

function InningsCard({ inn, teams, batting, bowling }) {
  const batted = inn.batting.filter((b) => b.status !== 'yet');
  const yet = inn.batting.filter((b) => b.status === 'yet');
  const { extras: x } = inn;
  return (
    <section style={kitOf(teams, batting.id)}>
      <h2 className="innings-head">
        <span><Crest teams={teams} id={batting.id} size={28} /> {batting.name}</span>
        <span>{inn.runs}/{inn.wickets} <small>({formatOvers(inn.legalBalls)} ov, {runRate(inn.runs, inn.legalBalls).toFixed(2)})</small></span>
      </h2>
      <table>
        <caption className="sr-only">{batting.name} batting</caption>
        <thead>
          <tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col"><abbr title="Fours">4s</abbr></th><th scope="col"><abbr title="Sixes">6s</abbr></th><th scope="col"><abbr title="Strike rate">SR</abbr></th></tr>
        </thead>
        <tbody>
          {batted.map((b) => (
            <tr key={b.id} className={b.status === 'batting' ? 'in' : ''}>
              <th scope="row">{b.name}<small>{{ out: b.dismissal, retired: 'retired hurt' }[b.status] || 'not out'}</small></th>
              <td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{strikeRate(b.runs, b.balls).toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note"><b>Extras {x.total}</b> (w {x.wide}, nb {x.noball}, b {x.bye}, lb {x.legbye})</p>
      {yet.length > 0 && <p className="note"><b>{inn.complete ? 'Did not bat' : 'Yet to bat'}</b> {yet.map((b) => b.name).join(', ')}</p>}
      {inn.fallOfWickets.length > 0 && (
        <p className="note"><b>Fall of wickets</b> {inn.fallOfWickets.map((w) => `${w.runs}/${w.wicket} (${w.player}, ${w.overs})`).join(', ')}</p>
      )}
      <table>
        <caption className="sr-only">{bowling.name} bowling</caption>
        <thead>
          <tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">M</th><th scope="col">R</th><th scope="col">W</th><th scope="col"><abbr title="Economy">Econ</abbr></th></tr>
        </thead>
        <tbody>
          {inn.bowling.map((b) => (
            <tr key={b.id}>
              <th scope="row">{b.name}</th>
              <td>{formatOvers(b.balls)}</td><td>{b.maidens}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td><td>{economy(b.runs, b.balls).toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
