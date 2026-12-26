import { describe, expect, it } from 'vitest';
import { createGame, currentInnings, previewLineUp } from '@krikbuzz/shared';
import { matchQuestion } from '../../src/ai/ask.js';
import { completeBall } from '../../src/engine/completeBall.js';
import { scoreBall } from '../../src/engine/scoreBall.js';
import { readDetails, shortName } from '../../src/services/operator.js';

const body = {
  venue: 'School Ground, Pune',
  oversPerInnings: 2,
  teams: [
    { name: 'Red Lions', players: ['Amit Rao', 'Bala K.', 'Chetan Joshi', "Dan O'Neil"] },
    { name: 'Blue Kites', players: ['Esha Shah', 'Farid Ali', 'Gopal Das', 'Hari Om'] },
  ],
};
const { squads } = readDetails(body);
const [A, B, C, D] = squads[0].players.map((p) => p.id);
const [E, F, G] = squads[1].players.map((p) => p.id);
const fresh = () => createGame({ teams: squads, oversPerInnings: 2, manual: true });
const play = (state, input) => completeBall(state, scoreBall(state, { battingFirst: 'RL', strikerId: A, nonStrikerId: B, bowlerId: E, ...input }));
/** Score a list of entries, keeping whoever is at the crease in unless an entry says otherwise. */
const run = (entries, state = fresh()) => entries.reduce((s, entry) => {
  const inn = currentInnings(s);
  const seats = inn && !inn.complete ? { strikerId: inn.striker, nonStrikerId: inn.nonStriker } : {};
  return play(s, { ...seats, ...entry }).state;
}, state);

describe('match details', () => {
  it('builds squads with short names', () => {
    expect(squads.map((t) => t.id)).toEqual(['RL', 'BK']);
    expect(shortName('Mumbai')).toBe('MUM');
    expect(shortName('Kolkata Knight Riders')).toBe('KKR');
  });

  it('drops the numbers of a pasted list, and nothing else', () => {
    const pasted = ['1. Rohit Sharma', '2) Virat Kohli', '(3) K. L. Rahul', '- Hardik Pandya', '5 Jasprit Bumrah', 'A. B. de Villiers', "10.Dan O'Neil"];
    const { squads: [team] } = readDetails({ ...body, teams: [{ name: 'Red Lions', players: pasted }, body.teams[1]] });
    expect(team.players.map((p) => p.name)).toEqual(['Rohit Sharma', 'Virat Kohli', 'K. L. Rahul', 'Hardik Pandya', 'Jasprit Bumrah', 'A. B. de Villiers', "Dan O'Neil"]);
  });

  it.each([
    [{ teams: [body.teams[0]] }, /two teams/],
    [{ teams: [body.teams[0], body.teams[0]] }, /different names/],
    [{ teams: [body.teams[0], { name: 'Royal Lads', players: ['X Y', 'Z W'] }] }, /different short/],
    [{ teams: [body.teams[0], { name: 'Solo', players: ['Only One'] }] }, /2 to 11/],
    [{ teams: [body.teams[0], { name: 'Twins', players: ['Ram', 'ram'] }] }, /twice/],
    [{ teams: [body.teams[0], { name: '<b>Bold</b>', players: ['Ram', 'Sam'] }] }, /cannot be used/],
    [{ oversPerInnings: 0 }, /Overs/],
    [{ venue: '' }, /venue/],
  ])('refuses %j', (change, message) => {
    expect(() => readDetails({ ...body, ...change })).toThrow(message);
  });
});

describe('injuries', () => {
  it('replaces a batter who retires hurt, who is not out and can come back', () => {
    let s = run([{ runs: 4 }, { strikerId: C, retired: [A], runs: 2 }]);
    let inn = currentInnings(s);
    expect(inn.batting.map((b) => [b.id, b.status, b.runs])).toEqual([[A, 'retired', 4], [B, 'batting', 0], [C, 'batting', 2], [D, 'yet', 0]]);
    expect(inn).toMatchObject({ wickets: 0, runs: 6, partnership: { runs: 2, balls: 1 }, stands: [{ runs: 4, pair: ['Amit Rao', 'Bala K.'] }] });
    expect(s.lastBall.moments).toContainEqual(expect.objectContaining({ kind: 'retired', text: 'Amit Rao has retired hurt on 4.' }));
    s = run([{ wicket: { kind: 'bowled' } }, { strikerId: A, runs: 1 }], s);
    inn = currentInnings(s);
    expect(inn.batting.map((b) => [b.id, b.status, b.runs])).toEqual([[A, 'batting', 5], [B, 'batting', 0], [C, 'out', 2], [D, 'yet', 0]]);
  });

  it('shows the change to fans before the next ball', () => {
    const s = run([{ runs: 4 }]);
    const inn = currentInnings(previewLineUp(s, { after: 1, battingTeam: 'RL', strikerId: null, nonStrikerId: B, bowlerId: E, retired: [A] }));
    expect(inn.batting[0].status).toBe('retired');
    expect(inn.striker).toBeNull();
    expect(currentInnings(s).batting[0].status).toBe('batting');
  });

  it('lets another bowler finish an over, with figures for each and no maiden', () => {
    const s = run([{ runs: 0 }, { runs: 0 }, { runs: 0, bowlerId: F, changeBowler: true }, ...Array(3).fill({ runs: 0, bowlerId: F })]);
    const inn = currentInnings(s);
    expect(inn.bowling.map((b) => [b.id, b.balls, b.maidens])).toEqual([[E, 2, 0], [F, 4, 0]]);
    expect(inn.overs[0]).toMatchObject({ bowlerName: 'Esha Shah and Farid Ali', bowlers: [E, F] });
    // Neither may bowl in the next over.
    for (const bowlerId of [E, F]) expect(() => play(s, { strikerId: B, nonStrikerId: A, bowlerId })).toThrow(/two overs in a row/);
    const next = run([{ runs: 0, bowlerId: G }], s);
    for (const bowlerId of [E, F]) expect(() => play(next, { strikerId: B, nonStrikerId: A, bowlerId, changeBowler: true })).toThrow(/this over or the one before/);
  });

  it.each([
    ['retiring someone who is not in', { retired: [C] }, /at the crease/],
    ['retiring without a replacement', { retired: [A] }, /who comes in/],
    ['a replacement without the retirement', { strikerId: C }, /must stay in/],
  ])('refuses %s', (name, input, message) => expect(() => play(run([{ runs: 4 }]), input)).toThrow(message));
});

describe('scoring by hand', () => {
  it('uses the chosen openers and lists batters in the order they came in', () => {
    const s = run([{ strikerId: C, nonStrikerId: A, runs: 1 }, { wicket: { kind: 'bowled' } }, { strikerId: D, nonStrikerId: C, runs: 4 }]);
    const inn = currentInnings(s);
    expect(inn.batting.map((b) => [b.id, b.status, b.runs])).toEqual([[C, 'batting', 1], [A, 'out', 0], [D, 'batting', 4], [B, 'yet', 0]]);
    expect(inn.runs).toBe(5);
    expect(inn.wickets).toBe(1);
  });

  it('leaves the end empty after a wicket until the next batter is chosen', () => {
    const inn = currentInnings(run([{ wicket: { kind: 'caught', fielderId: F } }]));
    expect([inn.striker, inn.nonStriker]).toEqual([null, B]);
    expect(inn.batting[0].dismissal).toBe('c Farid Ali b Esha Shah');
  });

  it('adds the penalty run and strike changes for extras', () => {
    const wide = play(fresh(), { extra: 'wide', runs: 1 });
    expect(wide.ball).toMatchObject({ runs: 2, extras: 2, batRuns: 0, legal: false, extraType: 'wide' });
    expect(currentInnings(wide.state).striker).toBe(B);
    expect(play(fresh(), { extra: 'noball', runs: 6 }).ball).toMatchObject({ runs: 7, extras: 1, batRuns: 6, boundary: 6 });
    expect(play(fresh(), { extra: 'legbye', runs: 2 }).ball).toMatchObject({ runs: 2, batRuns: 0, legal: true });
  });

  it('is all out one wicket short of the squad, and names the margin from it', () => {
    let s = run([{ wicket: { kind: 'lbw' } }, { strikerId: C, wicket: { kind: 'bowled' } }, { strikerId: D, runs: 2 }, { wicket: { kind: 'bowled' } }]);
    expect(currentInnings(s)).toMatchObject({ complete: true, wickets: 3, runs: 2 });
    s = run([{ strikerId: E, nonStrikerId: F, bowlerId: A, runs: 4 }], s);
    expect(s.result.text).toBe('Blue Kites won by 3 wickets');
    expect(() => play(s, {})).toThrow(/over/);
  });

  it('credits a run out to nobody and keeps completed runs', () => {
    const s = run([{ runs: 1, wicket: { kind: 'run out', playerOutId: B, fielderId: G } }]);
    const inn = currentInnings(s);
    expect(inn).toMatchObject({ runs: 1, wickets: 1 });
    expect(inn.bowling[0].wickets).toBe(0);
    expect(inn.batting.find((b) => b.id === B).status).toBe('out');
  });

  const over = Array(6).fill({ runs: 0 });
  it.each([
    ['same batter twice', [], { nonStrikerId: A }, /different batters/],
    ['a fielder batting', [], { strikerId: E }, /on strike/],
    ['a batter bowling', [], { bowlerId: B }, /bowler/],
    ['swapping out a batter who is in', [{ runs: 0 }], { strikerId: C }, /must stay in/],
    ['a dismissed batter returning', [{ wicket: { kind: 'bowled' } }], { strikerId: A }, /already out/],
    ['changing bowler mid-over', [{ runs: 0 }], { bowlerId: F }, /finish the over/],
    ['two overs in a row', over, {}, /two overs in a row/],
    ['bowled off a no-ball', [], { extra: 'noball', wicket: { kind: 'bowled' } }, /run out/],
    ['bowled off a wide', [], { extra: 'wide', wicket: { kind: 'bowled' } }, /off a wide/],
    ['caught on a free hit', [{ extra: 'noball' }], { wicket: { kind: 'caught', fielderId: F } }, /free hit/],
    ['caught with no fielder', [], { wicket: { kind: 'caught' } }, /fielder/],
    ['runs with a catch', [], { runs: 2, wicket: { kind: 'caught', fielderId: F } }, /run out/],
    ['seven runs', [], { runs: 7 }, /0 to 6/],
    ['a bye of nothing', [], { extra: 'bye' }, /at least 1/],
  ])('refuses %s', (_, before, input, message) => {
    const s = run(before);
    const inn = currentInnings(s);
    const seats = inn ? { strikerId: inn.striker ?? C, nonStrikerId: inn.nonStriker } : {};
    expect(() => play(s, { ...seats, ...input })).toThrow(message);
  });
});

describe('players chosen before the next ball', () => {
  const chosen = (s, players) => previewLineUp(s, { after: s.lastSeq, battingTeam: 'RL', strikerId: null, nonStrikerId: null, bowlerId: null, ...players });

  it('puts a new batter in on nought, without touching the real scorecard', () => {
    const s = run([{ runs: 4 }, { wicket: { kind: 'bowled' } }]);
    const inn = currentInnings(chosen(s, { strikerId: C, nonStrikerId: B }));
    expect(inn.batting.find((b) => b.id === C)).toMatchObject({ status: 'batting', runs: 0, balls: 0 });
    expect([inn.striker, inn.nonStriker, inn.runs, inn.wickets]).toEqual([C, B, 4, 1]);
    expect(currentInnings(s).batting.find((b) => b.id === C).status).toBe('yet');
  });

  it('shows a new bowler on 0/0, and keeps the figures of one who has bowled', () => {
    const s = run(Array(6).fill({ runs: 1 }));
    const inn = currentInnings(chosen(s, { strikerId: A, nonStrikerId: B, bowlerId: F }));
    expect(inn.nextBowler).toBe(F);
    expect(inn.bowling.map((b) => [b.id, b.runs, b.balls])).toEqual([[E, 6, 6], [F, 0, 0]]);
  });

  it('opens the innings with the openers, first or second', () => {
    expect(currentInnings(chosen(fresh(), { strikerId: B }))).toMatchObject({ number: 1, runs: 0, striker: B, nonStriker: null });
    const s = run([{ runs: 2 }, { wicket: { kind: 'lbw' } }, { strikerId: C, wicket: { kind: 'lbw' } }, { strikerId: D, wicket: { kind: 'lbw' } }]);
    expect(currentInnings(chosen(s, { battingTeam: 'BK', strikerId: E }))).toMatchObject({ number: 2, target: 3, striker: E });
  });

  it('is dropped once another ball is stored', () => {
    const s = run([{ runs: 0 }]);
    expect(previewLineUp(s, { after: 0, strikerId: C })).toBe(s);
    expect(previewLineUp(s, null)).toBe(s);
  });
});

describe('questions about hand-entered names', () => {
  it('finds players and copes with punctuation', () => {
    const s = run([{ runs: 4 }, { runs: 1 }]);
    expect(matchQuestion('how many runs did Amit make?', s)).toMatch(/Amit Rao .* 5 runs/);
    expect(matchQuestion("How many runs has Dan O'Neil scored", s)).toMatch(/has not batted/);
    expect(matchQuestion('what is the score of red lions', s)).toMatch(/5\/0/);
    const odd = createGame({ teams: [{ ...squads[0], players: [{ id: A, name: 'A. (c' }, { id: B, name: 'S K' }] }, squads[1]], oversPerInnings: 2, manual: true });
    expect(matchQuestion('who is a top scorer', odd)).toMatch(/not started/);
  });
});
