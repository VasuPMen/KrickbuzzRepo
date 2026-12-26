import { BALLS_PER_OVER, currentInnings, overIndex, whoCanBowl } from '@krikbuzz/shared';
import { HttpError } from '../errors.js';

export const EXTRAS = ['wide', 'noball', 'bye', 'legbye'];
export const DISMISSALS = ['bowled', 'caught', 'lbw', 'run out', 'stumped', 'hit wicket'];
const NEEDS_FIELDER = ['caught', 'run out', 'stumped'];
const bad = (code, message) => { throw new HttpError(400, code, message); };
const pub = (p) => ({ id: p.id, name: p.name });

/**
 * Check the players chosen for the next ball against the state of the match.
 * With `partial`, the operator is still choosing, so anyone may be missing.
 * `retired`: batters going off hurt. `changeBowler`: the bowler cannot finish the over.
 */
export function readLineUp(state, { battingFirst, strikerId, nonStrikerId, bowlerId, retired = [], changeBowler = false }, { partial = false } = {}) {
  if (state.complete) throw new HttpError(409, 'MATCH_OVER', 'This match is over.');
  let inn = currentInnings(state);
  if (inn?.complete) inn = null;
  const number = inn ? inn.number : state.innings.length + 1;
  const battingId = inn?.battingTeam ?? (number === 1 ? battingFirst : state.innings[0].bowlingTeam);
  const batting = state.teams.find((t) => t.id === battingId);
  const bowling = state.teams.find((t) => t.id !== battingId);
  const choose = (team, id, code, message) => {
    if (partial && !id) return null;
    return team.players.find((p) => p.id === id) || bad(code, message);
  };

  const striker = choose(batting, strikerId, 'BAD_BATTER', 'Choose the batter on strike.');
  const nonStriker = choose(batting, nonStrikerId, 'BAD_BATTER', 'Choose the batter at the other end.');
  if (striker && striker === nonStriker) bad('BAD_BATTER', 'Choose two different batters.');
  const wasIn = inn ? [inn.striker, inn.nonStriker].filter(Boolean) : [];
  if (!Array.isArray(retired) || new Set(retired).size !== retired.length || !retired.every((id) => wasIn.includes(id))) bad('BAD_RETIRED', 'Only a batter at the crease can retire hurt.');
  if (inn) {
    const pair = [striker, nonStriker].filter(Boolean).map((p) => p.id);
    const atCrease = wasIn.filter((id) => !retired.includes(id));
    if (pair.some((id) => retired.includes(id))) bad('BAD_BATTER', 'Choose who comes in for the batter who retired hurt.');
    if (!atCrease.every((id) => pair.includes(id))) bad('BAD_BATTER', 'A batter who is not out must stay in.');
    for (const id of pair) {
      if (!atCrease.includes(id) && !['yet', 'retired'].includes(inn.batting.find((b) => b.id === id).status)) bad('BAD_BATTER', 'That batter is already out.');
    }
  }
  const bowler = choose(bowling, bowlerId, 'BAD_BOWLER', 'Choose the bowler.');
  const change = Boolean(inn?.overInProgress && changeBowler === true && bowler?.id !== inn.overs.at(-1).bowler);
  if (bowler && !whoCanBowl(inn, bowling.players, change).some((p) => p.id === bowler.id)) {
    if (change) bad('BAD_BOWLER', 'Choose a bowler who has not bowled in this over or the one before.');
    bad('BAD_BOWLER', inn.overInProgress ? 'The same bowler has to finish the over.' : 'A bowler cannot bowl two overs in a row.');
  }
  return { inn, number, batting, bowling, striker, nonStriker, bowler, retired: retired.map((id) => batting.players.find((p) => p.id === id)) };
}

/**
 * Turn what the operator entered into a delivery, or refuse it if cricket does not allow it.
 *
 * input: { strikerId, nonStrikerId, bowlerId, runs, extra, wicket: { kind, playerOutId, fielderId }, retired, changeBowler }
 * `runs` is what the batters ran or hit. The one-run penalty for a wide or no-ball is added here.
 */
export function scoreBall(state, input) {
  const { inn, number, batting, bowling, striker, nonStriker, bowler, retired } = readLineUp(state, input);

  // --- runs ---
  const { runs = 0, extra = null, wicket = null } = input;
  if (!Number.isInteger(runs) || runs < 0 || runs > 6) bad('BAD_RUNS', 'Runs must be from 0 to 6.');
  if (extra !== null && !EXTRAS.includes(extra)) bad('BAD_EXTRA', `extra must be one of ${EXTRAS.join(', ')}.`);
  if ((extra === 'bye' || extra === 'legbye') && runs === 0 && !wicket) bad('BAD_RUNS', 'Byes and leg-byes need at least 1 run.');
  const offBat = extra === null || extra === 'noball';
  const penalty = extra === 'wide' || extra === 'noball' ? 1 : 0;
  const freeHit = Boolean(inn?.freeHit);
  const over = inn ? overIndex(inn) : 0;
  const ballNo = (inn ? inn.legalBalls % BALLS_PER_OVER : 0) + 1;

  return {
    type: 'ball',
    seq: state.lastSeq + 1,
    game: state.game,
    innings: number,
    over,
    ball: ballNo,
    label: `${over}.${ballNo}`,
    legal: penalty === 0,
    battingTeam: batting.id,
    bowlingTeam: bowling.id,
    striker: pub(striker),
    nonStriker: pub(nonStriker),
    bowler: pub(bowler),
    retired: retired.length ? retired.map(pub) : undefined,
    runs: runs + penalty,
    batRuns: offBat ? runs : 0,
    extras: (offBat ? 0 : runs) + penalty,
    // Byes with no run (a run out attempting one) are simply a ball with no extra.
    extraType: extra && runs + penalty > 0 ? extra : null,
    boundary: offBat && !wicket && (runs === 4 || runs === 6) ? runs : null,
    freeHit,
    wicket: wicket && readWicket(wicket, { runs, extra, freeHit, striker, nonStriker, bowling }),
  };
}

function readWicket(wicket, { runs, extra, freeHit, striker, nonStriker, bowling }) {
  const { kind, playerOutId, fielderId } = wicket;
  if (!DISMISSALS.includes(kind)) bad('BAD_WICKET', 'Choose how the batter got out.');
  if (kind !== 'run out') {
    if (runs) bad('BAD_WICKET', 'Runs can only be added to a run out.');
    if (freeHit || extra === 'noball') bad('BAD_WICKET', 'Only a run out is possible off a no-ball or a free hit.');
    if (extra === 'wide' && kind !== 'stumped' && kind !== 'hit wicket') bad('BAD_WICKET', `Nobody can be out ${kind} off a wide.`);
    if (extra === 'bye' || extra === 'legbye') bad('BAD_WICKET', 'Only a run out can happen with byes or leg-byes.');
  }
  const out = kind === 'run out' ? [striker, nonStriker].find((p) => p.id === playerOutId) : striker;
  if (!out) bad('BAD_WICKET', 'Choose which batter was run out.');
  let fielder = null;
  if (NEEDS_FIELDER.includes(kind)) {
    fielder = bowling.players.find((p) => p.id === fielderId)?.name || bad('BAD_FIELDER', 'Choose the fielder.');
  }
  return { kind, playerOut: pub(out), fielder };
}
