import {
  applyBall, createInnings, currentInnings, overIndex, scoreOf, BALLS_PER_OVER,
} from '@krikbuzz/shared';

const MAX_OVERS_PER_BOWLER = 4;

/** Events an admin may force, to show a wicket or a six on demand. */
export const FORCED_EVENTS = ['dot', 'single', 'four', 'six', 'wicket', 'wide', 'noball'];

function weighted(rng, table) {
  const total = table.reduce((sum, [, w]) => sum + w, 0);
  let roll = rng() * total;
  for (const [value, w] of table) {
    roll -= w;
    if (roll < 0) return value;
  }
  return table[table.length - 1][0];
}

const pick = (rng, list) => list[Math.floor(rng() * list.length)];

function chooseBowler(inn, team, oversPerInnings, rng) {
  if (inn.overInProgress) {
    const id = inn.overs[inn.overs.length - 1].bowler;
    return team.players.find((p) => p.id === id);
  }
  const quota = Math.min(MAX_OVERS_PER_BOWLER, Math.ceil(oversPerInnings / 5));
  const used = (id) => (inn.bowling.find((b) => b.id === id)?.balls ?? 0) / BALLS_PER_OVER;
  const options = team.players
    .filter((p) => p.bowl > 0 && p.id !== inn.lastBowler && used(p.id) < quota)
    .map((p) => ({ p, left: quota - used(p.id) }));
  // Always choosing among those with most overs left guarantees nobody has to break the
  // quota or bowl two in a row at the death.
  const most = Math.max(...options.map((o) => o.left));
  return weighted(rng, options.filter((o) => o.left === most).map((o) => [o.p, o.p.bowl ** 2]));
}

function outcomeTable({ bat, bowl, phase, freeHit }) {
  const edge = bat - bowl * 0.8;
  const attack = phase === 'death' ? 1.35 : phase === 'powerplay' ? 1.12 : 1;
  return [
    ['dot', 34 - edge * 14],
    ['single', 37],
    ['two', 6.5],
    ['three', 0.4],
    ['four', (10.5 + edge * 5) * attack],
    ['six', (5 + edge * 4) * attack],
    ['wicket', freeHit ? 0.4 : Math.max(2, 4.8 - edge * 4) * attack],
    ['wide', 3.4],
    ['noball', 0.6],
    ['bye', 0.6],
    ['legbye', 1.4],
  ];
}

const pub = (p) => ({ id: p.id, name: p.name });

/**
 * Bowl one delivery: decide what happens, then let the shared reducer work out the score.
 * Pure apart from `rng` and `now`, so tests can replay thousands of matches.
 */
export function bowlBall(state, { seq, rng = Math.random, now = () => new Date(), force = null, firstBat = null }) {
  if (state.complete) throw new Error('Match is complete');

  let inn = currentInnings(state);
  if (!inn || inn.complete) {
    const batting = inn
      ? state.teams.find((t) => t.id === inn.bowlingTeam)
      : state.teams.find((t) => t.id === firstBat) || pick(rng, state.teams);
    const bowling = state.teams.find((t) => t.id !== batting.id);
    inn = createInnings(state.innings.length + 1, batting, bowling, state.innings[0] ? state.innings[0].runs + 1 : null);
  }

  const batTeam = state.teams.find((t) => t.id === inn.battingTeam);
  const bowlTeam = state.teams.find((t) => t.id === inn.bowlingTeam);
  const over = overIndex(inn);
  const striker = batTeam.players.find((p) => p.id === inn.striker);
  const nonStriker = batTeam.players.find((p) => p.id === inn.nonStriker);
  const bowler = chooseBowler(inn, bowlTeam, state.oversPerInnings, rng);
  const progress = over / state.oversPerInnings;
  const phase = progress < 0.3 ? 'powerplay' : progress >= 0.8 ? 'death' : 'middle';

  const outcome = force || weighted(rng, outcomeTable({ bat: striker.bat, bowl: bowler.bowl, phase, freeHit: inn.freeHit }));

  const ball = {
    type: 'ball',
    seq,
    game: state.game,
    innings: inn.number,
    over,
    ball: (inn.legalBalls % BALLS_PER_OVER) + 1,
    legal: true,
    battingTeam: batTeam.id,
    bowlingTeam: bowlTeam.id,
    striker: pub(striker),
    nonStriker: pub(nonStriker),
    bowler: pub(bowler),
    runs: 0,
    batRuns: 0,
    extras: 0,
    extraType: null,
    boundary: null,
    freeHit: inn.freeHit,
    wicket: null,
  };

  switch (outcome) {
    case 'single': ball.batRuns = 1; break;
    case 'two': ball.batRuns = 2; break;
    case 'three': ball.batRuns = 3; break;
    case 'four': ball.batRuns = 4; ball.boundary = 4; break;
    case 'six': ball.batRuns = 6; ball.boundary = 6; break;
    case 'wide':
      Object.assign(ball, { legal: false, extraType: 'wide', extras: weighted(rng, [[1, 90], [2, 10]]) });
      break;
    case 'noball': {
      const bat = weighted(rng, [[0, 45], [1, 30], [4, 15], [6, 10]]);
      Object.assign(ball, { legal: false, extraType: 'noball', extras: 1, batRuns: bat, boundary: bat >= 4 ? bat : null });
      break;
    }
    case 'bye': Object.assign(ball, { extraType: 'bye', extras: 1 }); break;
    case 'legbye': Object.assign(ball, { extraType: 'legbye', extras: weighted(rng, [[1, 90], [2, 10]]) }); break;
    case 'wicket': ball.wicket = chooseWicket({ rng, inn, striker, nonStriker, bowlTeam, bowler }); break;
    default: break;
  }
  ball.runs = ball.batRuns + ball.extras;
  ball.label = `${over}.${ball.ball}`;

  const next = applyBall(state, ball);
  const after = currentInnings(next);
  ball.score = scoreOf(after, state.oversPerInnings);
  ball.overComplete = !after.overInProgress;
  ball.inningsComplete = after.complete;
  ball.matchComplete = next.complete;
  ball.result = next.result ? next.result.text : null;
  ball.ts = now().toISOString();

  return { ball, state: next };
}

function chooseWicket({ rng, inn, striker, nonStriker, bowlTeam, bowler }) {
  // A free hit can only end in a run out.
  const kind = inn.freeHit
    ? 'run out'
    : weighted(rng, [['caught', 58], ['bowled', 20], ['lbw', 12], ['run out', 6], ['stumped', 4]]);
  const keeper = bowlTeam.players.find((p) => p.keeper);
  const fielders = bowlTeam.players.filter((p) => p.id !== bowler.id);
  const out = kind === 'run out' && rng() < 0.5 ? nonStriker : striker;
  let fielder = null;
  if (kind === 'stumped') fielder = keeper.name;
  else if (kind === 'caught' || kind === 'run out') fielder = pick(rng, fielders).name;
  return { kind, playerOut: pub(out), fielder };
}

