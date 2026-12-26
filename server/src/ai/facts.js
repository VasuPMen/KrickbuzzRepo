import { currentInnings, economy, formatOvers, runRate, scoreOf, strikeRate } from '@krikbuzz/shared';

/**
 * The scorecard as numbered English sentences, computed from stored balls. These sentences are
 * all an LLM ever sees, and what a fan is shown when the LLM's own wording fails the guard.
 */
export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

export function teamName(state, id) {
  return state.teams.find((t) => t.id === id).name;
}

/** Every batter who has been in, across innings, best first. */
export function battersOf(state) {
  return state.innings
    .flatMap((inn) => inn.batting
      .filter((b) => b.status !== 'yet')
      .map((b) => ({ ...b, innings: inn.number, team: teamName(state, inn.battingTeam) })))
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls);
}

export function bowlersOf(state) {
  return state.innings
    .flatMap((inn) => inn.bowling.map((b) => ({ ...b, innings: inn.number, team: teamName(state, inn.bowlingTeam) })))
    .sort((a, b) => b.wickets - a.wickets || economy(a.runs, a.balls) - economy(b.runs, b.balls));
}

export const describe = {
  batter: (b) => `${b.name} (${b.team}) ${{ out: 'made', retired: 'retired hurt on' }[b.status] || 'is not out on'} ${plural(b.runs, 'run')} off ${plural(b.balls, 'ball')}, with ${plural(b.fours, 'four')} and ${plural(b.sixes, 'six', 'sixes')}, strike rate ${strikeRate(b.runs, b.balls)}${b.status === 'out' ? `, dismissed ${b.dismissal}` : ''}.`,
  bowler: (b) => `${b.name} (${b.team}) has bowled ${formatOvers(b.balls)} overs: ${plural(b.wickets, 'wicket')} for ${plural(b.runs, 'run')}, economy ${economy(b.runs, b.balls)}, ${plural(b.dots, 'dot ball')}, ${plural(b.maidens, 'maiden')}.`,
  innings: (state, inn) => `${teamName(state, inn.battingTeam)} ${inn.complete ? 'finished on' : 'are'} ${inn.runs}/${inn.wickets} ${inn.complete ? 'in' : 'after'} ${formatOvers(inn.legalBalls)} overs, a run rate of ${runRate(inn.runs, inn.legalBalls)}.`,
  over: (state, inn, o) => `Over ${o.over + 1} of the ${teamName(state, inn.battingTeam)} innings, bowled by ${o.bowlerName}: ${plural(o.runs, 'run')} and ${plural(o.wickets, 'wicket')} (${o.balls.join(' ').replaceAll('•', '0')}).`,
  extras: (state, inn) => `${teamName(state, inn.battingTeam)} have received ${plural(inn.extras.total, 'extra')}: ${plural(inn.extras.wide, 'wide')}, ${plural(inn.extras.noball, 'no-ball')}, ${plural(inn.extras.bye, 'bye')}, ${plural(inn.extras.legbye, 'leg-bye')}.`,
  chase: (state, inn) => {
    const s = scoreOf(inn, state.oversPerInnings);
    const team = teamName(state, inn.battingTeam);
    if (inn.complete) return `The target was ${s.target}.`;
    return `${team} are chasing ${s.target} and need ${plural(s.runsNeeded, 'more run')} from ${plural(s.ballsLeft, 'ball')}, a required rate of ${s.requiredRate}.`;
  },
  partnership: (inn) => {
    const pair = inn.batting.filter((b) => b.status === 'batting').map((b) => b.name);
    return `The current partnership is ${plural(inn.partnership.runs, 'run')} off ${plural(inn.partnership.balls, 'ball')} between ${pair.join(' and ')}.`;
  },
  ball: (b) => {
    const what = b.wicket
      ? `${b.wicket.playerOut.name} was out, ${b.wicket.kind}${b.wicket.fielder ? ` (${b.wicket.fielder})` : ''}`
      : `${plural(b.runs, 'run')}${b.extraType ? ` (${{ wide: 'wide', noball: 'no-ball', bye: 'bye', legbye: 'leg-bye' }[b.extraType]})` : ''}`;
    return `The latest ball, ${b.label}, was bowled by ${b.bowler.name} to ${b.striker.name}: ${what}.`;
  },
};

/** The partnerships of an innings, biggest first. */
export function standsOf(inn) {
  const now = { ...inn.partnership, pair: inn.batting.filter((b) => b.status === 'batting').map((b) => b.name), unbroken: true };
  return [...inn.stands, ...(now.pair.length === 2 ? [now] : [])].sort((a, b) => b.runs - a.runs);
}

/** The milestones of one innings, as sentences. */
export function milestones(state, inn) {
  const said = [];
  for (const b of inn.batting) {
    if (b.runs >= 50) said.push(`${b.name} went past ${Math.floor(b.runs / 50) * 50}, making ${b.runs} off ${plural(b.balls, 'ball')}.`);
  }
  for (const b of inn.bowling) {
    if (b.wickets >= 3) said.push(`${b.name} took ${b.wickets} wickets for ${plural(b.runs, 'run')}${b.wickets >= 5 ? ', a haul of 5 or more' : ''}.`);
    if (b.hatTricks) said.push(`${b.name} took a hat-trick: 3 wickets in 3 balls.`);
  }
  const [best] = standsOf(inn);
  if (best?.runs) said.push(`The biggest partnership for ${teamName(state, inn.battingTeam)} was ${plural(best.runs, 'run')} off ${plural(best.balls, 'ball')} between ${best.pair.join(' and ')}${best.unbroken ? ', unbroken' : ''}.`);
  const ducks = inn.batting.filter((b) => b.status === 'out' && b.runs === 0).map((b) => b.name);
  if (ducks.length) said.push(`Out for 0 (a duck) for ${teamName(state, inn.battingTeam)}: ${ducks.join(', ')}.`);
  const closing = inn.overs.slice(-5);
  if (inn.complete && inn.overs.length >= 10) {
    said.push(`The last 5 overs of the ${teamName(state, inn.battingTeam)} innings brought ${plural(closing.reduce((t, o) => t + o.runs, 0), 'run')} and ${plural(closing.reduce((t, o) => t + o.wickets, 0), 'wicket')}.`);
  }
  return said;
}

export function boundaryCounts(state) {
  const batters = battersOf(state);
  return {
    fours: batters.reduce((t, b) => t + b.fours, 0),
    sixes: batters.reduce((t, b) => t + b.sixes, 0),
  };
}

/** Bowlers and batters who have done enough for a rate to mean something. */
export const byEconomy = (bowlers) => bowlers.filter((b) => b.balls >= 6).sort((a, b) => economy(a.runs, a.balls) - economy(b.runs, b.balls));
export const byStrikeRate = (batters) => batters.filter((b) => b.balls >= 10).sort((a, b) => strikeRate(b.runs, b.balls) - strikeRate(a.runs, a.balls));

/** `overs: false` leaves out the ball-by-ball overs, which are half of the text. */
export function buildFacts(state, { overs = true } = {}) {
  const facts = [];
  const add = (text) => facts.push({ id: `F${facts.length + 1}`, text });

  add(`${state.teams[0].name} v ${state.teams[1].name}, ${state.oversPerInnings} overs a side.`);
  if (!state.innings.length) {
    add('The match has not started.');
    return facts;
  }
  if (state.abandoned) add('The match was abandoned with no result.');
  else add(state.complete ? `The match is over: ${state.result.text}.` : `The match is in progress, in innings ${state.innings.length}.`);

  const inn = currentInnings(state);
  for (const i of state.innings) add(describe.innings(state, i));
  if (inn.target !== null) add(describe.chase(state, inn));

  const batters = battersOf(state);
  const bowlers = bowlersOf(state);
  const top = batters[0];
  add(`Top scorer of the match: ${describe.batter(top)}`);
  for (const i of state.innings) {
    const best = batters.find((b) => b.innings === i.number);
    add(`Top scorer for ${best.team}: ${best.name}, ${plural(best.runs, 'run')} off ${plural(best.balls, 'ball')}.`);
  }
  if (bowlers[0]) add(`Best bowler of the match: ${describe.bowler(bowlers[0])}`);

  const economical = byEconomy(bowlers);
  if (economical.length) {
    add(`Best economy (at least 6 balls): ${describe.bowler(economical[0])}`);
    add(`Most expensive bowler, by runs per over (at least 6 balls): ${describe.bowler(economical.at(-1))}`);
  }
  const [quickest] = byStrikeRate(batters);
  if (quickest) add(`Best strike rate (at least 10 balls): ${describe.batter(quickest)}`);

  if (!inn.complete) {
    const at = inn.batting.filter((b) => b.status === 'batting').map((b) => `${b.name} (${b.runs} off ${b.balls})`);
    add(`At the crease now: ${at.join(' and ')}.`);
    add(describe.partnership(inn));
    const over = inn.overs[inn.overs.length - 1];
    if (over) add(`The most recent over was bowled by ${over.bowlerName}.`);
  }
  if (state.lastBall) add(describe.ball(state.lastBall));

  const { fours, sixes } = boundaryCounts(state);
  add(`Boundaries in the match so far: ${plural(fours, 'four')} and ${plural(sixes, 'six', 'sixes')}.`);

  for (const i of state.innings) {
    const batTeam = teamName(state, i.battingTeam);
    add(describe.extras(state, i));
    const powerplay = i.overs.filter((o) => o.over < 6);
    if (powerplay.length === 6) {
      add(`${batTeam} scored ${plural(powerplay.reduce((t, o) => t + o.runs, 0), 'run')} in the first 6 overs.`);
    }
    const best = [...i.overs].sort((a, b) => b.runs - a.runs)[0];
    if (best) add(`Most expensive over of the ${batTeam} innings: over ${best.over + 1}, ${plural(best.runs, 'run')}, bowled by ${best.bowlerName}.`);
    if (i.fallOfWickets.length) {
      add(`Fall of ${batTeam} wickets: ${i.fallOfWickets.map((w) => `${w.wicket}-${w.runs} (${w.player}, ${w.overs} overs)`).join('; ')}.`);
    } else add(`${batTeam} have not lost a wicket.`);
    const yet = i.batting.filter((b) => b.status === 'yet').map((b) => b.name);
    if (yet.length) add(`${i.complete ? 'Did not bat' : 'Yet to bat'} for ${batTeam}: ${yet.join(', ')}.`);
  }
  for (const i of state.innings) for (const text of milestones(state, i)) add(text);
  for (const b of batters) add(describe.batter(b));
  for (const b of bowlers) add(describe.bowler(b));
  if (overs) for (const i of state.innings) for (const o of i.overs) add(describe.over(state, i, o));
  return facts;
}
