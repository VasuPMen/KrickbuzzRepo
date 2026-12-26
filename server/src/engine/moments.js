import { currentInnings, formatOvers, scoreOf } from '@krikbuzz/shared';

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
/** The multiple of 50 that was reached going from `from` to `to`, or 0. */
const passed = (from, to) => (Math.floor(to / 50) > Math.floor(from / 50) ? Math.floor(to / 50) * 50 : 0);

/**
 * What a commentator would pick up on in this ball, worked out from the scorecard before and after it.
 * Most important first. `big` ones must reach the fans; the rest is background.
 * `who` and `nums` are what a line has to contain to count as having said it.
 */
export function momentsOf(before, after, ball) {
  const inn = currentInnings(after);
  const last = currentInnings(before);
  const old = last?.number === inn.number ? last : null;
  const team = (id) => after.teams.find((t) => t.id === id).name;
  const batting = team(inn.battingTeam);
  const score = `${inn.runs}/${inn.wickets}`;
  const over = inn.overs.at(-1);
  const batter = inn.batting.find((b) => b.id === ball.striker.id);
  const bowler = inn.bowling.find((b) => b.id === ball.bowler.id);
  const found = [];
  const add = (kind, text, { big = true, who = null, nums = [] } = {}) => found.push({ kind, text, big, who, nums });

  if (after.complete) add('result', `${after.result.text}!`);

  const bowlersWicket = ball.wicket && ball.wicket.kind !== 'run out';
  if (bowlersWicket && bowler.streak >= 3) add('hat', `HAT-TRICK! That is ${bowler.streak} wickets in ${bowler.streak} balls for ${bowler.name}!`, { who: bowler.name });
  if (bowlersWicket && bowler.streak === 2 && !inn.complete) add('onhat', `${bowler.name} has 2 wickets in 2 balls and is on a hat-trick!`, { who: bowler.name });
  if (bowlersWicket && bowler.wickets >= 3) {
    add('haul', bowler.wickets === 5
      ? `A 5-wicket haul for ${bowler.name}, at a cost of ${plural(bowler.runs, 'run')}!`
      : `${bowler.name} now has ${bowler.wickets} wickets for ${plural(bowler.runs, 'run')}!`, { who: bowler.name, nums: [bowler.wickets] });
  }

  const mark = passed(old?.batting.find((b) => b.id === batter.id)?.runs ?? 0, batter.runs);
  if (mark) {
    const hits = [batter.fours && plural(batter.fours, 'four'), batter.sixes && plural(batter.sixes, 'six', 'sixes')].filter(Boolean);
    add('bat', `${batter.name} ${batter.runs === mark ? `reaches ${mark}` : `goes past ${mark}, to ${batter.runs}`} off ${plural(batter.balls, 'ball')}${hits.length ? `, with ${hits.join(' and ')}` : ''}!`, { who: batter.name, nums: [mark, batter.runs] });
  }

  if (inn.complete && !after.complete) {
    const allOut = inn.wickets >= inn.batting.length - 1;
    add('innings', `${batting} ${allOut ? `are all out for ${inn.runs}` : `finish on ${score}`}. ${team(inn.bowlingTeam)} need ${inn.runs + 1} to win.`, { nums: [inn.runs, inn.runs + 1] });
  }

  if (ball.wicket) {
    const out = inn.batting.find((b) => b.id === ball.wicket.playerOut.id);
    const short = out.runs % 100 >= 90 ? 100 - (out.runs % 100) : out.runs >= 45 && out.runs < 50 ? 50 - out.runs : 0;
    if (short) add('near', `${out.name} falls for ${out.runs}, just ${plural(short, 'run')} short of ${out.runs + short}.`, { who: out.name, nums: [out.runs, short] });
    else if (out.runs === 0) add('duck', `${out.name} is out for a ${out.balls === 1 ? 'golden duck, first ball' : 'duck'}.`, { who: out.name });
    else add('out', `${out.name} made ${out.runs} off ${plural(out.balls, 'ball')}.`, { big: out.runs >= 25, who: out.name, nums: [out.runs] });
  }

  for (const p of ball.retired || []) {
    const hurt = inn.batting.find((b) => b.id === p.id);
    add('retired', `${p.name} has retired hurt on ${hurt.runs}.`, { who: p.name });
  }
  const changed = old?.overInProgress && old.overs.at(-1).bowler !== ball.bowler.id && old.bowling.find((b) => b.id === old.overs.at(-1).bowler);
  if (changed) add('change', `${bowler.name} takes over from ${changed.name} in the middle of the over.`, { who: changed.name });

  if (ball.boundary && (inn.boundaryRun === 3 || inn.boundaryRun === 6)) add('streak', `That is ${inn.boundaryRun} boundaries in a row for ${batting}!`, { nums: [inn.boundaryRun] });

  const stand = ball.wicket ? inn.stands.at(-1) : inn.partnership;
  const standMark = passed(old?.partnership.runs ?? 0, stand.runs);
  if (standMark && !ball.wicket) {
    const pair = inn.batting.filter((b) => b.status === 'batting').map((b) => b.name);
    add('stand', `The partnership between ${pair.join(' and ')} is worth ${stand.runs} off ${plural(stand.balls, 'ball')}.`, { nums: [standMark, stand.runs] });
  }

  const total = passed(old?.runs ?? 0, inn.runs);
  if (total && !inn.complete && !(standMark && stand.runs === inn.runs)) add('team', `${batting} ${inn.runs === total ? 'reach' : 'are past'} ${total}, at ${score} after ${formatOvers(inn.legalBalls)} overs.`, { nums: [total, inn.runs] });

  const overDone = ball.legal && inn.legalBalls % 6 === 0;
  if (overDone && over.conceded === 0 && over.bowlers.length === 1) add('maiden', `A ${over.wickets ? 'wicket ' : ''}maiden over from ${bowler.name}!`, { who: bowler.name });
  else if (overDone && over.runs >= 15) add('over', `${over.runs} runs came from that over by ${over.bowlerName}.`, { nums: [over.runs] });
  else if (overDone) add('over', `End of the over: ${plural(over.runs, 'run')} from it.`, { big: false });

  if (inn.target !== null && !inn.complete) {
    const s = scoreOf(inn, after.oversPerInnings);
    const tense = ball.legal && (s.ballsLeft === 6 || s.ballsLeft === 1);
    if (s.runsNeeded === 1) add('chase', `The scores are level: ${batting} need 1 run to win.`, { nums: [1] });
    else if (overDone || s.ballsLeft <= 12 || s.runsNeeded <= 12) {
      add('chase', `${batting} need ${s.runsNeeded} runs from ${plural(s.ballsLeft, 'ball')}.`, { big: tense, nums: [s.runsNeeded] });
    }
  }

  if (!mark && !ball.wicket && ball.batRuns > 0) add('now', `${batter.name} is on ${batter.runs} off ${plural(batter.balls, 'ball')}.`, { big: false });
  return found;
}
