/**
 * The cricket rulebook: a pure reducer from deliveries to a scorecard.
 *
 * Server, simulator and browser all fold the same balls through this file,
 * so the scoreboard, "Ask the match" and the offline scorecard cannot disagree.
 */

export const BALLS_PER_OVER = 6;

/** Prediction buckets, in order. "Next one" for scoring means adjacent in this list. */
export const BUCKETS = ['0-5', '6-10', '11+'];
export const EXACT_POINTS = 10;
export const NEAR_POINTS = 3;

export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function pointsFor(predicted, actual) {
  const distance = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  if (distance === 0) return EXACT_POINTS;
  return distance === 1 ? NEAR_POINTS : 0;
}

/** 75 legal balls -> "12.3". Wides and no-balls never reach this number. */
export function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

export function runRate(runs, legalBalls) {
  if (!legalBalls) return 0;
  return round2((runs * BALLS_PER_OVER) / legalBalls);
}

export function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const otherTeam = (state, teamId) => state.teams.find((t) => t.id !== teamId);

/** `manual`: a person scores this match, so batters come in when chosen, not in squad order. */
export function createGame({ teams, oversPerInnings = 20, game = 1, manual = false }) {
  return {
    manual,
    game,
    teams,
    oversPerInnings,
    innings: [],
    complete: false,
    result: null,
    lastSeq: 0,
    lastBall: null,
  };
}

export function createInnings(number, battingTeam, bowlingTeam, target = null, manual = false) {
  return {
    number,
    battingTeam: battingTeam.id,
    bowlingTeam: bowlingTeam.id,
    target,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wide: 0, noball: 0, bye: 0, legbye: 0, total: 0 },
    batting: battingTeam.players.map((p, i) => ({
      id: p.id,
      name: p.name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      status: i < 2 && !manual ? 'batting' : 'yet',
      dismissal: null,
    })),
    bowling: [],
    striker: manual ? null : battingTeam.players[0].id,
    nonStriker: manual ? null : battingTeam.players[1].id,
    nextIn: manual ? 0 : 2,
    freeHit: false,
    overInProgress: false,
    lastBowler: null,
    overs: [],
    fallOfWickets: [],
    partnership: { runs: 0, balls: 0 },
    stands: [], // partnerships that have ended
    boundaryRun: 0, // boundaries off consecutive deliveries
    complete: false,
  };
}

export function currentInnings(state) {
  return state.innings[state.innings.length - 1] || null;
}

/** Index (0-based) of the over the next delivery belongs to. */
export function overIndex(inn) {
  return Math.floor(inn.legalBalls / BALLS_PER_OVER);
}

/**
 * Fold one delivery into the state. Returns a new state; never mutates the input,
 * so React can use it directly and the simulator can try a ball before committing it.
 */
export function applyBall(prev, ball) {
  const state = { ...prev, innings: prev.innings.slice() };
  let inn;

  if (ball.innings > state.innings.length) {
    const batting = state.teams.find((t) => t.id === ball.battingTeam);
    const target = ball.innings === 2 && state.innings[0] ? state.innings[0].runs + 1 : null;
    inn = createInnings(ball.innings, batting, otherTeam(state, batting.id), target, state.manual);
    state.innings.push(inn);
  } else {
    inn = cloneInnings(currentInnings(state));
    state.innings[state.innings.length - 1] = inn;
  }

  if (state.manual) retireBatters(inn, (ball.retired || []).map((p) => p.id));
  if (state.manual) seatBatters(inn, ball.striker.id, ball.nonStriker.id);

  const overNo = overIndex(inn);
  if (!inn.overInProgress) {
    inn.overInProgress = true;
    inn.overs.push({ over: overNo, bowler: ball.bowler.id, bowlerName: ball.bowler.name, bowlers: [ball.bowler.id], runs: 0, wickets: 0, conceded: 0, balls: [] });
  }
  const over = inn.overs[inn.overs.length - 1];
  if (over.bowler !== ball.bowler.id) { // someone else had to finish the over
    over.bowler = ball.bowler.id;
    over.bowlers.push(ball.bowler.id);
    over.bowlerName += ` and ${ball.bowler.name}`;
  }

  // --- runs ---
  inn.runs += ball.runs;
  over.runs += ball.runs;
  inn.partnership.runs += ball.runs;
  if (ball.extraType) {
    inn.extras[ball.extraType] += ball.extras;
    inn.extras.total += ball.extras;
  }

  // --- batter: a wide is not a ball faced, a no-ball is ---
  const striker = inn.batting.find((b) => b.id === inn.striker);
  if (ball.extraType !== 'wide') {
    striker.balls += 1;
    striker.runs += ball.batRuns;
    if (ball.boundary === 4) striker.fours += 1;
    if (ball.boundary === 6) striker.sixes += 1;
    inn.partnership.balls += 1;
  }

  // --- bowler: byes and leg-byes are not the bowler's fault ---
  let bowler = inn.bowling.find((b) => b.id === ball.bowler.id);
  if (!bowler) {
    bowler = newBowler(ball.bowler);
    inn.bowling.push(bowler);
  }
  const conceded = ball.batRuns + (ball.extraType === 'wide' || ball.extraType === 'noball' ? ball.extras : 0);
  bowler.runs += conceded;
  over.conceded += conceded;
  if (ball.legal) {
    bowler.balls += 1;
    if (conceded === 0) bowler.dots += 1;
  }
  if (ball.extraType === 'wide') bowler.wides += ball.extras;
  if (ball.extraType === 'noball') bowler.noballs += 1;

  if (ball.legal) {
    inn.legalBalls += 1;
    inn.freeHit = false;
  } else if (ball.extraType === 'noball') {
    inn.freeHit = true;
  }

  inn.boundaryRun = ball.boundary ? inn.boundaryRun + 1 : 0;

  // --- strike rotation on runs actually run ---
  const penalty = ball.extraType === 'wide' || ball.extraType === 'noball' ? 1 : 0;
  const ran = ball.boundary ? 0 : ball.batRuns + (ball.extras - (ball.extraType ? penalty : 0));
  if (ran % 2 === 1) swapStrike(inn);

  // --- wicket ---
  if (ball.wicket) {
    inn.wickets += 1;
    over.wickets += 1;
    if (ball.wicket.kind !== 'run out') {
      bowler.wickets += 1;
      bowler.streak += 1;
      if (bowler.streak === 3) bowler.hatTricks += 1;
    } else bowler.streak = 0;
    const out = inn.batting.find((b) => b.id === ball.wicket.playerOut.id);
    out.status = 'out';
    out.dismissal = describeDismissal(ball.wicket, ball.bowler.name);
    inn.fallOfWickets.push({
      wicket: inn.wickets,
      runs: inn.runs,
      overs: formatOvers(inn.legalBalls),
      player: out.name,
    });
    const pair = inn.batting.filter((b) => b.id === inn.striker || b.id === inn.nonStriker).map((b) => b.name);
    inn.stands.push({ ...inn.partnership, pair });
    inn.partnership = { runs: 0, balls: 0 };
    const incoming = state.manual ? null : inn.batting[inn.nextIn];
    if (incoming) {
      incoming.status = 'batting';
      inn.nextIn += 1;
    }
    const incomingId = incoming ? incoming.id : null;
    if (inn.striker === out.id) inn.striker = incomingId;
    else inn.nonStriker = incomingId;
  } else bowler.streak = 0;

  over.balls.push(ballLabel(ball));

  // --- end of innings is checked before end of over: a chase can finish mid-over ---
  const allOut = inn.wickets >= wicketsAvailable(inn);
  const oversDone = inn.legalBalls >= state.oversPerInnings * BALLS_PER_OVER;
  const chased = inn.target !== null && inn.runs >= inn.target;
  const overDone = ball.legal && inn.legalBalls % BALLS_PER_OVER === 0;

  if (overDone) {
    inn.overInProgress = false;
    inn.lastBowler = ball.bowler.id;
    if (over.conceded === 0 && over.bowlers.length === 1) bowler.maidens += 1;
    swapStrike(inn);
  }
  // `closes`: the operator ended the innings after this ball.
  if (allOut || oversDone || chased || ball.closes) finishInnings(state, inn);

  state.lastSeq = ball.seq ?? state.lastSeq;
  state.lastBall = ball;
  return state;
}

function finishInnings(state, inn) {
  inn.complete = true;
  inn.overInProgress = false;
  if (inn.number === 2) {
    state.complete = true;
    state.result = resultOf(state);
  }
}

/** The match as it would stand if the innings in progress ended now. */
export function closeInnings(prev) {
  const state = { ...prev, innings: prev.innings.slice() };
  const inn = cloneInnings(currentInnings(state));
  state.innings[state.innings.length - 1] = inn;
  finishInnings(state, inn);
  return state;
}

function cloneInnings(inn) {
  return {
    ...inn,
    extras: { ...inn.extras },
    batting: inn.batting.map((b) => ({ ...b })),
    bowling: inn.bowling.map((b) => ({ ...b })),
    overs: inn.overs.map((o, i) => (i === inn.overs.length - 1 ? { ...o, balls: o.balls.slice(), bowlers: o.bowlers.slice() } : o)),
    fallOfWickets: inn.fallOfWickets.slice(),
    stands: inn.stands.slice(),
    partnership: { ...inn.partnership },
  };
}

/** One batter is always left without a partner: 10 wickets for eleven players, fewer for a short side. */
export const wicketsAvailable = (inn) => inn.batting.length - 1;

/** Batters who went off hurt. They are not out, and may come back once there is a place. */
function retireBatters(inn, ids) {
  if (!ids.length) return;
  const pair = inn.batting.filter((b) => b.id === inn.striker || b.id === inn.nonStriker).map((b) => b.name);
  if (inn.partnership.balls || inn.partnership.runs) inn.stands.push({ ...inn.partnership, pair });
  inn.partnership = { runs: 0, balls: 0 };
  for (const id of ids) {
    inn.batting.find((b) => b.id === id).status = 'retired';
    if (inn.striker === id) inn.striker = null;
    if (inn.nonStriker === id) inn.nonStriker = null;
  }
}

/**
 * Who may bowl the next ball. Nobody bowls in two overs running, even part of one.
 * `change`: the bowler cannot finish the over, so someone who has not bowled in it takes over.
 */
export function whoCanBowl(inn, players, change = false) {
  const last = inn?.overs.at(-1);
  if (!last) return players;
  if (!inn.overInProgress) return players.filter((p) => !last.bowlers.includes(p.id));
  if (!change) return players.filter((p) => p.id === last.bowler);
  if (players.length <= last.bowlers.length + 1) return []; // nobody would be left for the next over
  const before = inn.overs.at(-2)?.bowlers || [];
  return players.filter((p) => !last.bowlers.includes(p.id) && !before.includes(p.id));
}

/** The ball says who faced it. Anyone new comes in now, and the list stays in order of arrival. */
function seatBatters(inn, strikerId, nonStrikerId) {
  for (const id of [strikerId, nonStrikerId].filter(Boolean)) {
    const from = inn.batting.findIndex((b) => b.id === id);
    if (inn.batting[from].status === 'retired') inn.batting[from].status = 'batting'; // back, in the same place
    if (inn.batting[from].status !== 'yet') continue;
    const [batter] = inn.batting.splice(from, 1);
    batter.status = 'batting';
    inn.batting.splice(inn.nextIn, 0, batter);
    inn.nextIn += 1;
  }
  inn.striker = strikerId;
  inn.nonStriker = nonStrikerId;
}

/**
 * The scorecard with the players the operator has just chosen already in place, on nought, before
 * the next ball. For display only: the choice counts for nothing once another ball is stored.
 *
 * lineup: { after, battingTeam, strikerId, nonStrikerId, bowlerId, retired }; any of the players may be null.
 */
export function previewLineUp(state, lineup) {
  if (!state.manual || state.complete || !lineup || lineup.after !== state.lastSeq) return state;
  const innings = state.innings.slice();
  let inn = currentInnings(state);
  if (inn && !inn.complete) {
    inn = cloneInnings(inn);
    innings[innings.length - 1] = inn;
  } else {
    const batting = state.teams.find((t) => t.id === lineup.battingTeam);
    inn = createInnings(innings.length + 1, batting, otherTeam(state, batting.id), inn ? inn.runs + 1 : null, true);
    innings.push(inn);
  }
  retireBatters(inn, lineup.retired || []);
  seatBatters(inn, lineup.strikerId, lineup.nonStrikerId);
  if (lineup.bowlerId) {
    inn.nextBowler = lineup.bowlerId;
    if (!inn.bowling.some((b) => b.id === lineup.bowlerId)) {
      inn.bowling.push(newBowler(otherTeam(state, inn.battingTeam).players.find((p) => p.id === lineup.bowlerId)));
    }
  }
  return { ...state, innings };
}

const newBowler = ({ id, name }) => ({ id, name, balls: 0, runs: 0, wickets: 0, maidens: 0, dots: 0, wides: 0, noballs: 0, streak: 0, hatTricks: 0 });

function swapStrike(inn) {
  [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
}

function describeDismissal(wicket, bowlerName) {
  switch (wicket.kind) {
    case 'caught': return `c ${wicket.fielder} b ${bowlerName}`;
    case 'stumped': return `st ${wicket.fielder} b ${bowlerName}`;
    case 'run out': return `run out (${wicket.fielder})`;
    case 'hit wicket': return `hit wicket b ${bowlerName}`;
    case 'lbw': return `lbw b ${bowlerName}`;
    default: return `b ${bowlerName}`;
  }
}

function resultOf(state) {
  const [first, second] = state.innings;
  const chasing = state.teams.find((t) => t.id === second.battingTeam);
  const defending = state.teams.find((t) => t.id === first.battingTeam);
  if (second.runs >= second.target) {
    const wkts = wicketsAvailable(second) - second.wickets;
    return { winner: chasing.id, text: `${chasing.name} won by ${wkts} wicket${wkts === 1 ? '' : 's'}` };
  }
  const margin = first.runs - second.runs;
  if (margin === 0) return { winner: null, text: 'Match tied' };
  return { winner: defending.id, text: `${defending.name} won by ${margin} run${margin === 1 ? '' : 's'}` };
}

/** Short symbol for the over strip: "W", "4", "1wd", "2nb", "1lb", "•". */
export function ballLabel(ball) {
  if (ball.wicket) return ball.runs ? `W${ball.runs}` : 'W';
  if (ball.extraType === 'wide') return `${ball.runs}wd`;
  if (ball.extraType === 'noball') return `${ball.runs}nb`;
  if (ball.extraType === 'bye') return `${ball.runs}b`;
  if (ball.extraType === 'legbye') return `${ball.runs}lb`;
  return ball.runs === 0 ? '•' : String(ball.runs);
}

/**
 * The one over fans may predict right now, given the current state.
 * Once an over's first ball is bowled this moves on to the following over.
 */
export function nextOpenOver(state, { loop = true } = {}) {
  const inn = currentInnings(state);
  const nextGame = loop ? { game: state.game + 1, innings: 1, over: 0 } : null;
  if (!inn) return { game: state.game, innings: 1, over: 0 };
  if (state.complete) return nextGame;
  if (inn.complete) return { game: state.game, innings: 2, over: 0 };
  const over = overIndex(inn) + (inn.overInProgress ? 1 : 0);
  if (over < state.oversPerInnings) return { game: state.game, innings: inn.number, over };
  return inn.number === 1 ? { game: state.game, innings: 2, over: 0 } : nextGame;
}

/** Whether an over is no longer open, given the one that is. With none open, the match is over. */
export function overStarted(open, { innings, over }) {
  return !open || innings < open.innings || (innings === open.innings && over < open.over);
}

/** Compact scoreboard for match lists and ball payloads. */
export function scoreOf(inn, oversPerInnings) {
  if (!inn) return null;
  const score = {
    innings: inn.number,
    battingTeam: inn.battingTeam,
    runs: inn.runs,
    wickets: inn.wickets,
    legalBalls: inn.legalBalls,
    overs: formatOvers(inn.legalBalls),
    runRate: runRate(inn.runs, inn.legalBalls),
  };
  if (inn.target !== null) {
    const ballsLeft = oversPerInnings * BALLS_PER_OVER - inn.legalBalls;
    const needed = Math.max(0, inn.target - inn.runs);
    Object.assign(score, {
      target: inn.target,
      runsNeeded: needed,
      ballsLeft,
      requiredRate: ballsLeft > 0 ? runRate(needed, ballsLeft) : 0,
    });
  }
  return score;
}

export const strikeRate = (runs, balls) => (balls ? round2((runs * 100) / balls) : 0);
export const economy = (runs, balls) => runRate(runs, balls);
