import { createGame, currentInnings } from '@krikbuzz/shared';
import { describe, expect, it } from 'vitest';
import { builtInLine, CommentaryQueue, withMoments } from '../../src/ai/commentary.js';
import { buildFacts } from '../../src/ai/facts.js';
import { builtInSummary, summariseInnings } from '../../src/ai/summary.js';
import { completeBall } from '../../src/engine/completeBall.js';
import { scoreBall } from '../../src/engine/scoreBall.js';

const squad = (id, names) => ({ id, name: id === 'A' ? 'Agra Aces' : 'Bhopal Bulls', short: id, players: names.map((name, i) => ({ id: `${id}${i}`, name })) });
const teams = [
  squad('A', ['Asha Patil', 'Bina Rao', 'Chitra Sen', 'Divya Nair', 'Ekta Jain', 'Falak Shah']),
  squad('B', ['Gita Desai', 'Hema Lobo', 'Isha Naik', 'Jaya Pillai', 'Kavya Iyer', 'Leela Menon']),
];
const SIX = { runs: 6 };
const bowled = (out, extra) => ({ runs: 0, wicket: { kind: 'bowled', playerOutId: out }, ...extra });

/** Plays the balls in order; each may override who bats and bowls. The strike is always given. */
function play(inputs, { oversPerInnings = 20, state = createGame({ teams, oversPerInnings, manual: true }) } = {}) {
  const balls = [];
  for (const input of inputs) {
    const second = state.innings.length === 2 || currentInnings(state)?.complete;
    const [bat, bowl] = second ? ['B', 'A'] : ['A', 'B'];
    const over = Math.floor((second && state.innings.length === 1 ? 0 : currentInnings(state)?.legalBalls ?? 0) / 6);
    const next = completeBall(state, scoreBall(state, {
      battingFirst: 'A', strikerId: `${bat}0`, nonStrikerId: `${bat}1`, bowlerId: `${bowl}${over % 2}`, ...input,
    }));
    state = next.state;
    balls.push({ ...next.ball, matchId: 'm' });
  }
  return { state, balls, last: balls.at(-1) };
}
const kinds = (ball) => ball.moments.filter((m) => m.big).map((m) => m.kind);
const textOf = (ball, kind) => ball.moments.find((m) => m.kind === kind)?.text;

describe('milestones', () => {
  it('notices 50, 100, 150 and 200 once each', () => {
    const { balls } = play(Array(34).fill(SIX));
    const reached = balls.filter((b) => kinds(b).includes('bat')).map((b) => [b.seq, textOf(b, 'bat').match(/(?:past|reaches) (\d+)/)[1]]);
    expect(reached).toEqual([[9, '50'], [17, '100'], [25, '150'], [34, '200']]);
    expect(textOf(balls[8], 'bat')).toBe('Asha Patil goes past 50, to 54 off 9 balls, with 9 sixes!');
  });

  it('notices every wicket from the third, and hat-tricks', () => {
    const { balls } = play([
      bowled('A0'), bowled('A2', { strikerId: 'A2' }), bowled('A3', { strikerId: 'A3' }), SIX_BY('A4'), bowled('A4', { strikerId: 'A4' }),
    ]);
    expect(kinds(balls[0])).toEqual(['duck']);
    expect(kinds(balls[1])).toContain('onhat');
    expect(kinds(balls[2]).slice(0, 2)).toEqual(['hat', 'haul']);
    expect(textOf(balls[2], 'haul')).toBe('Gita Desai now has 3 wickets for 0 runs!');
    expect(kinds(balls[4])).toContain('haul');
    expect(kinds(balls[4])).not.toContain('hat');
  });

  it('does not give a run out to the bowler', () => {
    const runOut = { runs: 0, wicket: { kind: 'run out', playerOutId: 'A3', fielderId: 'B2' }, strikerId: 'A3' };
    const { last } = play([bowled('A0'), bowled('A2', { strikerId: 'A2' }), runOut]);
    expect(kinds(last)).not.toContain('hat');
    expect(kinds(last)).not.toContain('haul');
  });

  it('notices the end of an innings, a close chase and the winner', () => {
    const { balls } = play([SIX, ...Array(5).fill({ runs: 0 }), ...Array(4).fill({ runs: 1 }), { runs: 2 }, SIX], { oversPerInnings: 1 });
    expect(textOf(balls[5], 'innings')).toBe('Agra Aces finish on 6/0. Bhopal Bulls need 7 to win.');
    expect(textOf(balls[10], 'chase')).toBe('The scores are level: Bhopal Bulls need 1 run to win.');
    expect(kinds(balls[11])[0]).toBe('result');
  });
});

function SIX_BY(id) { return { runs: 6, strikerId: id }; }

describe('milestones in the commentary', () => {
  const fifty = play(Array(9).fill(SIX)).last;
  const ask = async (ball, text) => {
    const queue = new CommentaryQueue({ llm: { available: true, json: async () => ({ lines: [{ seq: ball.seq, text }] }) }, save: async () => {} });
    return (await queue.ask([ball])).get(ball.seq);
  };

  it('are always in the built-in line', () => {
    expect(builtInLine(fifty)).toMatch(/Asha Patil goes past 50, to 54/);
  });

  it('are added when the AI leaves them out, and not repeated when it does not', async () => {
    const plain = 'Asha Patil sends it miles!';
    expect(await ask(fifty, plain)).toBe(withMoments(plain, fifty));
    expect(await ask(fifty, plain)).toMatch(/goes past 50/);
    const good = 'What a fifty from Asha Patil! The bowlers have no answer.';
    expect(await ask(fifty, good)).toBe(good);
  });

  it('cannot be made up by the AI', async () => {
    const { balls } = play([bowled('A0'), bowled('A2', { strikerId: 'A2' }), { runs: 4, strikerId: 'A3' }]);
    expect(await ask(balls[1], 'Hat-trick for Gita Desai!')).toBeUndefined();
    expect(await ask(balls[1], 'Gita Desai is on a hat-trick! Chitra Sen gone for a duck.')).toBeTruthy();
    expect(await ask(balls[2], 'A century for Divya Nair!')).toBeUndefined();
    expect(await ask(balls[2], 'A maiden from Gita Desai!')).toBeUndefined();
    expect(await ask(balls[2], 'Divya Nair finds the rope and she is away!')).toBeUndefined(); // not in the data
  });
});

describe('milestones in the summary', () => {
  const { state } = play([...Array(17).fill(SIX), bowled('A0', { bowlerId: 'B0' }), ...Array(102).fill({ runs: 0, strikerId: 'A2' })]);
  const inn = state.innings[0];

  it('are facts for the summary and Ask', () => {
    const facts = buildFacts(state).map((f) => f.text);
    expect(facts).toContain('Asha Patil went past 100, making 102 off 18 balls.');
    expect(facts).toContain('The biggest partnership for Agra Aces was 102 runs off 18 balls between Asha Patil and Bina Rao.');
  });

  it('lead the built-in highlights, and are put back if the AI forgets them', async () => {
    expect(builtInSummary(state, inn).highlights[0]).toMatch(/Asha Patil went past 100, making 102/);
    const id = buildFacts({ ...state, innings: [inn], complete: false, lastBall: null }, { overs: false })
      .filter((f) => !f.text.startsWith('The match is in progress')).find((f) => f.text.startsWith('Best bowler')).id;
    const name = [...inn.bowling].sort((a, b) => b.wickets - a.wickets)[0].name;
    const summary = await summariseInnings(state, inn, { available: true, json: async () => ({ highlights: [{ text: `${name} got the wicket.`, factIds: [id] }] }) });
    expect(summary.highlights).toHaveLength(3);
    expect(summary.highlights[0]).toMatch(/Asha Patil went past 100/);
    expect(new Set(summary.highlights).size).toBe(3);
    const pasted = buildFacts({ ...state, innings: [inn], complete: false, lastBall: null }, { overs: false }).filter((f) => !f.text.startsWith('The match is in progress'));
    const lazy = await summariseInnings(state, inn, { available: true, json: async () => ({ highlights: pasted.slice(0, 3).map((f) => ({ text: f.text, factIds: [f.id] })) }) });
    expect(lazy.source).toBe('built-in');
  });
});
